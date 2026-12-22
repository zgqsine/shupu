import {uid,type Lane} from './score.js';
type Label=NonNullable<Lane['groupLabel']>;
type Caption=Pick<Lane,'name'|'shortName'|'hideName'|'hideShortName'>;
function field(target:Caption,input:HTMLInputElement,short:boolean,notify:()=>void){
  const host=document.createElement('div'),caption=document.createElement('label'),button=document.createElement('button');
  const key=short?'hideShortName':'hideName',label=short?'简称':'全称';
  host.className='name-field';
  caption.append(short?'简称':'声部名',input);button.type='button';
  function paint(){
    const hidden=!!target[key];
    host.classList.toggle('no-print',hidden);
    button.title=(hidden?'显示':'隐藏')+label+(hidden?'':'，不保留排版空间');
    button.setAttribute('aria-label',button.title);button.setAttribute('aria-pressed',String(!hidden));
    button.innerHTML='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1 10Q10 -2 19 10Q10 22 1 10Z"/><circle cx="10" cy="10" r="2.6"/>'+(hidden?'<path d="M2 2L18 18" stroke-width="2"/>':'')+'</svg>';
  }
  button.onclick=()=>{target[key]=!target[key];paint();notify()};
  host.append(caption,button);paint();return host;
}
export function nameInputs(target:Caption,full:HTMLInputElement,short:HTMLInputElement,notify:()=>void){
  const hint=()=>short.placeholder=full.value.trim();
  hint();full.addEventListener('input',hint);
  return [field(target,full,false,notify),field(target,short,true,notify)];
}

// Keep names local to contiguous runs even after a deletion or reorder.
export function alignGroups(lanes:Lane[]){
  const used=new Set<string>();
  for(let i=0;i<lanes.length;){
    const label=lanes[i].groupLabel;
    if(!label){i++;continue}
    let j=i+1;while(j<lanes.length&&lanes[j].groupLabel?.id===label.id)j++;
    if(j===i+1)delete lanes[i].groupLabel;
    else{
      const shared={...label,id:used.has(label.id)?uid():label.id};
      used.add(shared.id);
      for(let k=i;k<j;k++)lanes[k].groupLabel=shared;
    }
    i=j;
  }
}
export function grouping(lanes:Lane[],index:number,redraw:()=>void,notify:()=>void){
  const lane=lanes[index],above=lanes[index-1],label=lane.groupLabel;
  const host=document.createElement('div');host.className='group-label';
  const joined=label&&above?.groupLabel===label;
  if(above){
    const check=document.createElement('input'),caption=document.createElement('label');
    check.type='checkbox';check.checked=!!joined;caption.className='check-option';
    caption.append(check,'与上方声部共用名称');
    check.onchange=()=>{
      const id=uid();
      const to:Label=check.checked?(above.groupLabel??={id,name:above.name,shortName:above.shortName}):{...label!,id};
      lane.groupLabel=to;
      if(label)for(let i=index+1;i<lanes.length&&lanes[i].groupLabel===label;i++)lanes[i].groupLabel=to;
      redraw();notify();
    };
    host.append(caption);
  }
  if(label&&!joined){
    const full=document.createElement('input'),short=document.createElement('input');
    Object.assign(full,{required:true,maxLength:80,value:label.name,oninput:()=>label.name=full.value});
    Object.assign(short,{maxLength:40,value:label.shortName??'',oninput:()=>label.shortName=short.value});
    full.dataset.sharedField='name';short.dataset.sharedField='shortName';
    const heading=document.createElement('strong');heading.textContent='共用名称';
    host.append(heading,...nameInputs(label,full,short,notify));
  }
  return host;
}
