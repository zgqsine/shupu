import { allIds, backupParts, groups, preferredIds, specs, type BackupPart } from './settings-registry.js';

type Action = 'factory' | 'selected' | 'undo';
interface Options {
  describe():Promise<Record<string,string>>;
  dirty():number;
  save():Promise<string|void>;
  backup(parts:Set<BackupPart>):Promise<void>;
  undoIds():Set<string>|undefined;
  change(ids:Set<string>,action:Action):Promise<void>;
}
const get=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const btn=(id:string)=>get<HTMLButtonElement>(id);
const field=(id:string)=>get<HTMLInputElement>(id);
const warning='⚠';
let nextCheckId=0;
function check(label:string,id:string,alert?:string){
  const row=document.createElement('label'), box=document.createElement('input');
  row.className='reset-check';
  box.type='checkbox';box.value=id;
  box.id='reset-check-'+(++nextCheckId);box.name='reset-option';
  row.append(box,label);
  if(alert){
    const icon=document.createElement('span');
    icon.className='reset-alert';icon.title=alert;icon.textContent=warning;
    row.append(icon);row.title=alert;
  }
  return row;
}
const errorText=(e:unknown)=>e instanceof Error? e.message:String(e);

export function mountReset(options:Options){
  const root=get<HTMLDialogElement>('reset-settings');
  const review=get<HTMLDialogElement>('reset-review');
  const backup=get<HTMLDialogElement>('profile-backup');
  const checks=new Map<string,HTMLInputElement>();
  const counters:(()=>void)[]=[];
  const selected=()=>new Set([...checks].filter(([,box])=>box.checked).map(([id])=>id));
  const refresh=()=>{
    for(const count of counters)count();
    get('reset-total').textContent='已选 '+selected().size+' / '+checks.size;
    btn('reset-selected').disabled=!selected().size;
    btn('reset-undo').disabled=!options.undoIds();
  };
  const choose=(ids:string[])=>{
    for(const [id,box] of checks)box.checked=ids.includes(id);
    refresh();
  };
  for(const group of groups){
    const details=document.createElement('details'), summary=document.createElement('summary');
    const head=check(group.title,'group'), master=head.querySelector('input')!, total=document.createElement('small');
    const risky=group.items.some(item=>item.warning);
    if(risky)details.className='sensitive';
    summary.append(head,total);details.append(summary);
    const children=group.items.map(item=>{
      const row=check(item.label,item.id,item.warning),box=row.querySelector('input')!;
      row.append(document.createElement('small'));
      checks.set(item.id,box);details.append(row);
      box.onchange=refresh;
      return box;
    });
    head.onclick=e=>e.stopPropagation();
    master.onchange=()=>{for(const child of children)child.checked=master.checked;refresh();};
    counters.push(()=>{
      const n=children.filter(b=>b.checked).length;
      master.checked=n===children.length;
      master.indeterminate=n>0&&!master.checked;
      total.textContent=(risky?warning+'  ':'')+n+' / '+children.length;
    });
    get('reset-groups').append(details);
  }
  btn('reset-all').onclick=()=>choose(allIds);
  btn('reset-none').onclick=()=>choose([]);
  btn('reset-recommended').onclick=()=>choose(preferredIds);
  btn('reset-dismiss').onclick=()=>root.close();
  btn('reset-cancel').onclick=()=>review.close();
  btn('backup-close').onclick=()=>backup.close();
  function busy(dialog:HTMLDialogElement,on:boolean){
    dialog.querySelector<HTMLElement>('.dialog-frame')!.inert=on;
    dialog.oncancel=on?e=>e.preventDefault():null;
  }
  function backupDialog(includeBanks=false){
    get('backup-error').textContent='';
    const download=btn('backup-download');
    const group=get('profile-parts');
    const parts=()=>new Set([...group.querySelectorAll<HTMLInputElement>('input:checked')].map(b=>b.value as BackupPart));
    group.replaceChildren(...backupParts.map(([id,title])=>{
      const label=check(title,id),box=label.querySelector('input')!;
      box.checked=id!=='banks'||includeBanks;
      return label;
    }));
    group.onchange=()=>{download.disabled=!parts().size;};
    download.textContent='下载备份';download.disabled=false;
    let downloaded=false;
    download.onclick=async()=>{
      get('backup-error').textContent='';
      busy(backup,true);
      try{
        await options.backup(parts());
        downloaded=true;backup.close();
      }catch(e){get('backup-error').textContent=errorText(e);}
      finally{busy(backup,false);}
    };
    backup.showModal();
    return new Promise<boolean>(resolve=>backup.addEventListener('close',()=>resolve(downloaded),{once:true}));
  }
  let counts:Record<string,string>={};
  async function confirmReset(action:Action){
    const factory=action==='factory', undo=action==='undo';
    const ids=factory?new Set(allIds):undo?options.undoIds():selected();
    if(!ids?.size)return;
    const items=specs.filter(s=>ids.has(s.id));
    const dangerous=!undo&&items.some(s=>s.warning);
    const saveFirst=field('reset-backup').checked&&!undo;
    if(saveFirst&&!await backupDialog(ids.has('banks')))return;
    const accept=btn('reset-confirm'),ack=get('reset-ack').querySelector('input')!;
    get('reset-heading').textContent=factory?'恢复出厂状态？':undo?'撤销上次恢复？':'恢复所选项目？';
    get('reset-summary').textContent=factory?'将清除本机当前存储范围内的全部数谱设置、资源和恢复记录，关闭所有乐谱并重新启动。磁盘上的文件不受影响。':
      undo?'下列项目将还原到上次恢复前的状态。此后对这些设置的修改将被覆盖。':'仅恢复下列项目。不会修改乐谱文件。';
    get('reset-details').replaceChildren(...items.map(s=>{
      const line=document.createElement('div');
      line.textContent=s.label+(counts[s.id]&&counts[s.id]!=='已是默认'?' · '+counts[s.id]:'');
      if(s.warning&&!undo&&!factory){
        const p=document.createElement('small');p.textContent=warning+' '+s.warning;line.append(p);
      }
      return line;
    }));
    get('reset-details').scrollTop=0;
    const updateDirty=()=>{
      const n=options.dirty();
      get('reset-unsaved').hidden=!n||undo;
      get('reset-ack').replaceChildren(ack, factory && n ? '我已保存所需乐谱，或确认放弃未保存的修改' : '我已核对以上内容，确认继续');
      get('reset-unsaved').querySelector('p')!.textContent='有 '+n+' 份乐谱尚未确认保存。'+(factory?'继续将丢失未保存的修改。':'可先单独保存工程。');
    };
    updateDirty();
    get('reset-problem').textContent='';
    get('reset-warning').textContent=[
      saveFirst?'已请求下载个人设置，请先确认备份文件已保存。':'',
      factory?'⚠ 无论勾选哪些项目，都会清除自定义符号、外部音色库、自动保存的乐谱及历史快照。不可撤销。':
      dangerous?'⚠ 仅在本次打开期间可撤销一次。'+(ids.has('sessions')?'请留意其他工作区尚未保存的乐谱。':''):''
    ].filter(Boolean).join(' ');
    get('reset-ack').hidden=!dangerous&&!saveFirst;
    ack.checked=false;accept.disabled=dangerous||saveFirst;
    ack.onchange=()=>{accept.disabled=!ack.checked;};
    accept.className=dangerous?'reset-danger':'primary';
    accept.textContent=factory?'恢复出厂状态':undo?'撤销恢复':'确认恢复';
    btn('reset-backup-now').hidden=undo;
    btn('reset-backup-now').onclick=async()=>{
      if(await backupDialog(ids.has('banks')))get('reset-problem').textContent='已请求下载，请确认备份文件已保存。';
    };
    btn('reset-save').onclick=async()=>{
      busy(review,true);
      if(dangerous||saveFirst){ack.checked=false;accept.disabled=true;}
      try{const note=await options.save();updateDirty();get('reset-problem').textContent=note||'请确认所有工程文件已保存。';}
      catch(e){get('reset-problem').textContent=errorText(e);}
      finally{busy(review,false);}
    };
    accept.onclick=async()=>{
      get('reset-problem').textContent='';
      busy(review,true);
      try{
        await options.change(ids,action);
        review.close();root.close();
      }catch(e){get('reset-problem').textContent=errorText(e);refresh();}
      finally{busy(review,false);}
    };
    review.showModal();btn('reset-cancel').focus();
  }
  btn('reset-selected').onclick=()=>void confirmReset('selected');
  btn('reset-factory').onclick=()=>void confirmReset('factory');
  btn('reset-undo').onclick=()=>void confirmReset('undo');
  return {
    backup:()=>void backupDialog(),
    open(){
      get('reset-error').textContent='';
      field('reset-backup').checked=false;
      counts={};choose(preferredIds);root.showModal();
      void options.describe().then(values=>{
        counts=values;
        for(const [id,box] of checks)box.parentElement!.querySelector('small')!.textContent=values[id]??'';
      }).catch(e=>get('reset-error').textContent=errorText(e));
    }
  };
}
