import {readWorkspace,saveWorkspace,scoreJSON,workspaceStore,type RecoveryDocument} from './recovery.js';

type Row={id:string; title:string; fileLabel?:string; partOrder:string[]; revision:number; dirty:boolean; key:string; size:number};
type Index={session:string;active:string;part:string;savedAt:number;items:Row[]};
type RecordSet=Index & {past?:Index[]};
type Snapshot={index:Index;rows:Map<string,string>};
const store='workspace', prefix='index:', localPrefix='shupu-recovery-v4:'+(globalThis.location?.pathname??'')+':';
export const recoveryPrefix = localPrefix;
export function recoveryDatabase(){return db;}
export function clearRecoveryTab(){sessionStorage.removeItem(tabKey);}
const tabKey=localPrefix+'tab', token=()=>Date.now()+'-'+Math.random().toString(36).slice(2);
let session=token(), db:IDBDatabase|undefined, stamp=0, restored:Snapshot|undefined;
let pending=false, queued:(()=>Promise<void>)|undefined, latest=Promise.resolve();
const localKey=(id:string)=>localPrefix+'data:'+id;
export const recoveryIssues:{name:string;reason:string;raw?:string}[]=[];
export let chooseRecovery=false;
export let recoveryStatus='';
// All routes on the same origin share the database. For local HTML each file
// has its own database, so the lock must follow the file path as well.
const lockName=(id:string)=>(location.protocol==='file:'?localPrefix:'shupu-recovery-v4:')+'lock:'+id;
async function own(id:string){
  if(!navigator.locks)return false;
  return new Promise<boolean>(resolve=>{
    void navigator.locks.request(lockName(id),{ifAvailable:true},lock=>{
      resolve(!!lock);
      if(lock)return new Promise<void>(release=>window.addEventListener('pagehide',e=>{if(!e.persisted)release();}));
    }).catch(()=>resolve(false));
  });
}
function database(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('shupu-workspace-v3'+(location.protocol==='file:'?':'+location.pathname:''),1);
    req.onupgradeneeded=()=>req.result.createObjectStore(store);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
function transaction<T>(mode:IDBTransactionMode,run:(s:IDBObjectStore)=>()=>T){
  return new Promise<T>((resolve,reject)=>{
    const tx=db!.transaction(store,mode);
    const result=run(tx.objectStore(store));
    tx.oncomplete=()=>{try{resolve(result());}catch(e){reject(e);}};
    tx.onabort=()=>reject(tx.error);
  });
}
function listDB(){
  return transaction('readonly',s=>{
    const req=s.getAll(IDBKeyRange.bound(prefix,prefix+'\uffff'));
    return ()=>req.result as RecordSet[];
  });
}
function localSnapshot(id:string):Snapshot|undefined{
  try{
    const raw=localStorage.getItem(localKey(id));if(!raw)return;
    const {index,bodies}=JSON.parse(raw);
    return {index,rows:new Map(index.items.map((r:Row,i:number)=>[r.id,bodies[i]]))};
  }catch{return;}
}
async function indexes(){
  const all=new Map((db?await listDB():[]).map(i=>[i.session,i]));
  try{
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i)!;
      if(!key.startsWith(localKey('')))continue;
      const id=key.slice(localKey('').length),snapshot=localSnapshot(id);
      if(snapshot&&snapshot.index.savedAt>(all.get(id)?.savedAt??0))all.set(id,snapshot.index);
    }
  }catch{}
  let live=new Set<string>();
  try{live=new Set((await navigator.locks.query()).held?.map(l=>l.name??''));}catch{}
  return [...all.values()].sort((a,b)=>b.savedAt-a.savedAt).map(i=>({...i,live:session===i.session||live.has(lockName(i.session))}));
}
async function read(index:Index):Promise<Snapshot>{
  const fallback=localSnapshot(index.session);
  if(fallback?.index.savedAt===index.savedAt)return fallback;
  return transaction('readonly',s=>{
    const reads=index.items.map(i=>s.get(i.key??'score:'+i.id));
    return ()=>({index,rows:new Map(index.items.map((r,i)=>[r.id,reads[i].result]))});
  });
}
const refs=(i:RecordSet)=>new Set([i,...i.past??[]].flatMap(v=>v.items.map(r=>r.key)));
// Fork before writing after any partial restore, including score validation
// failures. Preserve every byte of the source even beyond history retention.
export function protectRecovery(){
  if(typeof window==='undefined')return;
  session=token();void own(session);
  try{sessionStorage.setItem(tabKey,session);}catch{}
}
export async function discardRecovery(id:string){
  if(id===session||!(await own(id)))throw Error('此工作区仍在使用中，暂不能删除。');
  if(db)await transaction('readwrite',s=>{
    const q=s.get(prefix+id);
    q.onsuccess=()=>{if(q.result){for(const k of refs(q.result))s.delete(k);s.delete(prefix+id);}};
    return ()=>undefined;
  });
  try{localStorage.removeItem(localKey(id));}catch{}
}
// Clearing only the latest session leaves an index for its retained snapshots.
// It is not an empty workspace to resume or prune as a 1970-era record.
export function historyOnly(index:RecordSet){
  return index.savedAt===0&&!index.items.length&&!!index.past?.length;
}
export async function recoveryList(){
  return (await indexes()).flatMap(({past,live,...i})=>[i,...past??[]].flatMap((v,j)=>!j&&historyOnly({...i,past})?[]:[{...v,live,previous:j>0}]));
}
export function decode(snapshot:Snapshot){
  const {index,rows}=snapshot;
  return {...index,items:index.items.flatMap(item=>{
    const raw=rows.get(item.id);
    try{if(!raw)throw Error('缺少工程数据');return [{...item,master:JSON.parse(raw)}];}
    catch(e){recoveryIssues.push({name:item.fileLabel||item.title||item.id,reason:String(e),raw});return [];}
  })};
}
export async function readRecovery(index:Index){return decode(await read(index));}

export async function preloadRecovery(){
  if(typeof window==='undefined')return;
  let ended=false,timer:ReturnType<typeof setTimeout>|undefined;
  async function load(){
    let tab='';
    try{tab=sessionStorage.getItem(tabKey)??'';}catch{}
    const keep=!!tab&&await own(tab);
    if(ended)return;
    if(keep)session=tab;else await own(session);
    try{sessionStorage.setItem(tabKey,session);}catch{}
    try{
      const d=await database();
      if(ended){d.close();return;}
      db=d;d.onversionchange=()=>{d.close();db=undefined;};
    }catch{recoveryStatus='使用浏览器备用存储，容量有限';}
    const records=await indexes();
    const all=records.filter(i=>!historyOnly(i));
    legacyAllowed=!records.length;
    const closed=all.filter(i=>!i.live);
    const mine=all.find(i=>i.session===session);
    const dirty=closed.filter(i=>i.items.some(r=>r.dirty));
    const candidates=dirty.length?dirty:closed;
    let snapshot:Snapshot|undefined;
    if(mine)snapshot=await read(mine);
    else if(tab&&all.some(i=>i.session===tab))snapshot=await read(all.find(i=>i.session===tab)!);
    else if(dirty.length>1)chooseRecovery=true;
    else if(candidates.length)snapshot=await read(candidates[0]);
    else if(legacyAllowed&&db){
      const legacy=await transaction('readonly',s=>{const q=s.get('index');return ()=>q.result as Index|undefined;});
      if(legacy)snapshot=await read(legacy);
    }
    if(ended)return;
    if(legacyAllowed){
      try{
        const local=JSON.parse(localStorage.getItem(workspaceStore)??'null');
        if(local&&(local.savedAt??0)>(snapshot?.index.savedAt??-1))snapshot=undefined;
      }catch{}
    }
    restored=snapshot;stamp=snapshot?.index.savedAt??0;
    if(!mine&&snapshot&&closed.includes(snapshot.index as typeof closed[number])&&await own(snapshot.index.session)){
      // Resume a closed workspace in place. Concurrent openers get independent copies.
      if(!ended){session=snapshot.index.session;try{sessionStorage.setItem(tabKey,session);}catch{}}
    }
    let bytes=0;
    for(const [n,i] of closed.entries()){
      bytes+=i.items.reduce((a,r)=>a+r.size,0);
      if(i.session!==session&&!i.items.some(r=>r.dirty)&&(n>=8||Date.now()-i.savedAt>30*86400000||bytes>96*1024*1024))
        void discardRecovery(i.session).catch(()=>{});
    }
  }
  try{await Promise.race([load(),new Promise<void>(resolve=>{timer=setTimeout(()=>{ended=true;recoveryStatus='读取较慢，请检查恢复记录';resolve();},3500);})]);}
  catch(e){recoveryStatus='自动恢复读取失败';recoveryIssues.push({name:'工作区',reason:String(e)});}
  finally{clearTimeout(timer);}
}
export function takeWorkspace(enabled=true){
  const snapshot=restored;restored=undefined;
  if(!enabled){if(snapshot)protectRecovery();return;}
  if(chooseRecovery)return;
  if(typeof window==='undefined')return readWorkspace(localStorage);
  if(snapshot)return decode(snapshot);
  if(stamp)return;
  try{
    if(!legacyAllowed)return;
    const old=readWorkspace(localStorage,(name,reason,raw)=>recoveryIssues.push({name,reason,raw}));
    if(old)return old;
  }catch(e){recoveryIssues.push({name:'旧版恢复记录',reason:String(e)});}
}
let legacyAllowed=true;
function write(index:Index,bodies:string[]){
  return transaction('readwrite',s=>{
    const request=s.get(prefix+session);
    request.onsuccess=()=>{
      const old:RecordSet|undefined=request.result;
      if(old&&old.savedAt>=index.savedAt)return;
      const versions=old?[{session:old.session,active:old.active,part:old.part,savedAt:old.savedAt,items:old.items},...old.past??[]]:[];
      const prior=new Map(old?.items.map(r=>[r.id,r]));
      index.items.forEach((r,i)=>{
        const last=prior.get(r.id);
        if(last&&last.revision===r.revision&&last.key.startsWith('body:'+writer+':'))r.key=last.key;
        else s.put(bodies[i],r.key);
      });
      const past:Index[]=[];
      let budget=32*1024*1024;
      for(const v of versions){
        if(past.length>=3||index.savedAt-v.savedAt>7*86400000)continue;
        if(v.items.every((r,j)=>index.items[j]?.key===r.key)&&v.items.length===index.items.length)continue;
        if(past.length&&past.at(-1)!.savedAt-v.savedAt<60000)continue;
        budget-=v.items.reduce((a,r)=>a+r.size,0);
        if(budget>=0&&v.items.length)past.push(v);
      }
      const next={...index,past},retained=refs(next);
      if(old)for(const k of refs(old))if(!retained.has(k))s.delete(k);
      s.put(next,prefix+session);
    };
    return ()=>undefined;
  });
}
const writer=token();
let emergency:(()=>void)|undefined;
export function saveSession(documents:RecoveryDocument[],active:string,part:string,notify:()=>void,done?:(ok:boolean)=>void){
  const savedAt=stamp=Math.max(Date.now(),stamp+1);
  if(typeof window==='undefined'){try{saveWorkspace(localStorage,documents,active,part,savedAt);}catch{notify();}return;}
  const bodies=documents.map(scoreJSON);
  const index:Index={session,savedAt,active,part,items:documents.map((d,i)=>({
    id:d.id,title:d.master.title,fileLabel:d.fileLabel,partOrder:[...d.partOrder],revision:d.revision,
    dirty:d.baseline!==bodies[i],size:bodies[i].length*2,key:'body:'+writer+':'+savedAt+':'+i
  }))};
  const fallback=()=>{
    try{localStorage.setItem(localKey(session),JSON.stringify({index,bodies}));done?.(false);}
    catch{notify();}
  };
  emergency=fallback;
  if(!db){fallback();return;}
  queued=async()=>{
    try{
      await write(index,bodies);
      if(stamp===savedAt){
        try{localStorage.removeItem(localKey(session));}catch{}
        done?.(true);
      }
    }catch{if(stamp===savedAt)fallback();}
  };
  if(!pending)latest=drain();
}
async function drain(){
  pending=true;
  try{while(queued){const job=queued;queued=undefined;await job();}}
  finally{pending=false;}
}
export function flushRecovery(){return latest;}
export function backupPending(..._args:unknown[]){if(pending)emergency?.();}
