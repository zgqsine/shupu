import { applyLocal, localChanges, restoreLocal, type Changes } from './settings-registry.js';
import { historyOnly, recoveryDatabase, recoveryPrefix } from './workspace-store.js';
import { soundFontStore } from './instruments.js';
import { personalPartition, type SymbolPartition } from './symbol-library.js';

export type Bank = { name:string; data:ArrayBuffer };
type Rows = Map<string, any>;
type Tables = Map<string,Rows>;
type Patch = {db:IDBDatabase; rows:Tables};
type PatchSet = {local:Changes; patches:Patch[]};

export function readTables(db:IDBDatabase, names:string[]) {
  return new Promise<Tables>((resolve,reject)=>{
    const tx=db.transaction(names);
    const jobs=names.map(name=>{
      const table=tx.objectStore(name);
      return {name,keys:table.getAllKeys(),values:table.getAll()};
    });
    tx.onabort=()=>reject(tx.error);
    tx.oncomplete=()=>resolve(new Map(jobs.map(({name,keys,values})=>
      [name,new Map(keys.result.map((key,i)=>[String(key),values.result[i]]))])));
  });
}

// One atomic transaction per database. Only write changed keys. Keep the
// inverse until the other databases and local preferences have all committed.
function writeTables({db,rows}:Patch) {
  return new Promise<void>((resolve,reject)=>{
    const tx=db.transaction([...rows.keys()],'readwrite');
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error??Error('无法写入本地数据。'));
    try{
      for(const [name,values] of rows){
        const store=tx.objectStore(name);
        for(const [key,value] of values){
          if(value===undefined)store.delete(key);
          else if(store.keyPath)store.put(value);
          else store.put(value,key);
        }
      }
    }catch(e){tx.abort();reject(e);}
  });
}

export async function applyPatches({local,patches}:PatchSet):Promise<PatchSet>{
  const inverse:Patch[]=[];
  try{
    for(const patch of patches){
      const {db,rows}=patch;
      if(!rows.size)continue;
      const old=await readTables(db,[...rows.keys()]);
      for(const [name,cells] of rows){
        const table=old.get(name)!;
        old.set(name,new Map([...cells.keys()].map(k=>[k,table.get(k)])));
      }
      await writeTables(patch);
      inverse.unshift({db,rows:old});
    }
    return {local:applyLocal(localStorage,local),patches:inverse};
  }catch(error){
    for(const patch of inverse)await writeTables(patch);
    throw error;
  }
}
function bankKeys(db:IDBDatabase){
  return new Promise<IDBValidKey[]>((resolve,reject)=>{
    const q=db.transaction('banks').objectStore('banks').getAllKeys();
    q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
  });
}
// The bank ID already includes the file length. Avoid loading all samples
// into memory just to display the number and size of installed banks.
export async function bankSummary(){
  const db=await soundFontStore();
  try{
    const keys=await bankKeys(db);
    const sizes=keys.map(id=>Number(/^sf2:[^:]+:(\d+)$/.exec(String(id))?.[1]));
    const total=sizes.reduce((a,b)=>a+b,0);
    return keys.length+' 个'+(total?' · '+(total/1048576).toFixed(1)+' MB':'');
  }finally{db.close();}
}
export async function readBanks(){
  const db=await soundFontStore();
  try{return (await readTables(db,['banks'])).get('banks') as Map<string,Bank>;}
  finally{db.close();}
}
// Apply the local preferences and sound banks before committing the library.
// If the symbol transaction fails, roll those two changes back as well.
export async function importProfile(local:Changes,banks:Map<string,Bank>,saveSymbols:()=>Promise<void>){
  const db=banks.size?await soundFontStore():undefined;
  try{
    const inverse=await applyPatches({local,patches:db?[{db,rows:new Map([['banks',banks]])}]:[]});
    try{await saveSymbols();}
    catch(error){await applyPatches(inverse);throw error;}
  }finally{db?.close();}
}

export function recoveryChanges(table:Rows, latest:boolean, history:boolean){
  const changes:Rows=new Map(), keep=new Set<string>();
  for(const [key,row] of table){
    if(!key.startsWith('index:'))continue;
    const past=history?[]:row.past??[];
    const current=latest?{...row,items:[],active:'',part:'',savedAt:0,past}:{...row,past};
    if((latest||historyOnly(row))&&!past.length)changes.set(key,undefined);
    else{
      changes.set(key,current);
      for(const version of [current,...past])for(const item of version.items)keep.add(item.key??'score:'+item.id);
    }
  }
  if(!history){
    for(const item of table.get('index')?.items??[])keep.add(item.key??'score:'+item.id);
  }else if(table.has('index'))changes.set('index',undefined);
  for(const key of table.keys()){
    if(key==='index'||key.startsWith('index:')||keep.has(key))continue;
    if(latest&&history||key.startsWith('body:')||history&&key.startsWith('score:'))changes.set(key,undefined);
  }
  return changes;
}
function removed(rows:Rows):Rows{return new Map([...rows.keys()].map(k=>[k,undefined]));}
export async function resetData(ids:Set<string>,symbols?:IDBDatabase){
  const local=localChanges(ids,localStorage,recoveryPrefix);
  const patches:Patch[]=[];
  if(ids.has('symbols')||ids.has('stars')){
    if(!symbols)throw Error('暂时无法访问自定义符号库，请重试。');
    const clear=ids.has('symbols');
    const tables=await readTables(symbols,clear?['catalog','drawings','settings']:['catalog']);
    const rows:Tables=new Map();
    if(clear){
      for(const [name,entries] of tables)rows.set(name,removed(entries));
      rows.get('settings')!.set('partitions',[personalPartition()]);
      rows.get('settings')!.set('legacy-imported',true);
    }else{
      const stars:Rows=new Map();
      for(const [id,item] of tables.get('catalog')!)if(item.favorite)stars.set(id,{...item,favorite:false});
      rows.set('catalog',stars);
    }
    patches.push({db:symbols,rows});
  }
  if(ids.has('sessions')||ids.has('history')){
    const db=recoveryDatabase();
    if(!db)throw Error('无法访问自动恢复数据库，请重新打开数谱重试。');
    const data=(await readTables(db,['workspace'])).get('workspace')!;
    patches.push({db,rows:new Map([['workspace',recoveryChanges(data,ids.has('sessions'),ids.has('history'))]])});
  }
  if(ids.has('banks')){
    const db=await soundFontStore();
    try{
      const keys=await bankKeys(db);
      patches.push({db,rows:new Map([['banks',new Map(keys.map(key=>[String(key),undefined]))]])});
    }catch(e){db.close();throw e;}
  }
  try{return await applyPatches({local,patches});}
  catch(e){for(const p of patches)if(p.rows.has('banks'))p.db.close();throw e;}
}
export function discardInverse(previous?:PatchSet){
  for(const p of previous?.patches??[])if(p.rows.has('banks'))p.db.close();
}
// Do not overwrite a newer autosave, or discard resources added after reset.
export async function undoReset(inverse:PatchSet,ids:Set<string>){
  const patches:Patch[]=[];
  for(const {db,rows} of inverse.patches){
    const copy=new Map([...rows].map(([name,v])=>[name,new Map(v)]));
    if(copy.has('catalog')){
      const current=await readTables(db,['catalog','settings']);
      const catalog=copy.get('catalog')!;
      if(ids.has('symbols')){
        const parts:SymbolPartition[]=structuredClone(copy.get('settings')!.get('partitions')??[personalPartition()]);
        for(const item of current.get('settings')!.get('partitions')??[]){
          const existing=parts.find(p=>p.id===item.id);
          if(existing)existing.symbols=[...new Set([...existing.symbols,...item.symbols])];
          else parts.push(item);
        }
        copy.get('settings')!.set('partitions',parts);
      }else for(const id of catalog.keys()){
        const row=current.get('catalog')!.get(id);
        if(row)catalog.set(id,{...row,favorite:true});else catalog.delete(id);
      }
    }
    if(copy.has('workspace')){
      const data=copy.get('workspace')!;
      const current=(await readTables(db,['workspace'])).get('workspace')!;
      for(const [k,old] of data){
        if(!k.startsWith('index:')||!old)continue;
        const newer=current.get(k);
        if(newer && newer.savedAt>old.savedAt){
          const past=[...newer.past??[]];
          for(const v of [old,...old.past??[]])if(!past.some(p=>p.savedAt===v.savedAt)){
            const {past:_,...snapshot}=v;past.push(snapshot);
          }
          data.set(k,{...newer,past});
        }
      }
    }
    patches.push({db,rows:copy});
  }
  await applyPatches({patches,local:restoreLocal(inverse.local,ids,localStorage)});
}
