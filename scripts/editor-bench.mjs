import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { newScore } from '../dist/score.js';
const base=process.env.TEMP ?? process.env.TMPDIR ?? '/tmp';
const work=await mkdtemp(join(base,'run-'));
const input=resolve('数谱-简谱工作台-1.2.0.html');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const hash=s=>"'sha256-"+createHash('sha256').update(s).digest('base64')+"'";
const source=await readFile(input,'utf8');
const marker="const nativeTextTarget =";
const instrument=`
const slowTasks=[];
for(const type of ['longtask','long-animation-frame']) if(PerformanceObserver.supportedEntryTypes.includes(type)){
  new PerformanceObserver(list=>{
    for(const entry of list.getEntries()) if(entry.duration>=350){
      const {name,startTime,duration,blockingDuration,renderStart,styleAndLayoutStart}=entry;
      const scripts=entry.scripts?.map(({duration,forcedStyleAndLayoutDuration,sourceFunctionName})=>({duration,forcedStyleAndLayoutDuration,sourceFunctionName}));
      slowTasks.push({type,name,startTime,duration,blockingDuration,renderStart,styleAndLayoutStart,scripts});
    }
  }).observe({type});
}
globalThis.__probe = {
  slowTasks,
  timings: {}, count: false, add(name,ms){if(this.count){const s=this.timings[name]??=[0,0,0];s[0]++;s[1]+=ms;s[2]=Math.max(s[2],ms)}},
  configure(recover){preferences.click=preferences.navigate=preferences.entry=preferences.pitch=false;preferences.recover=recover;preferences.recoveryDelay=0;},
  snapshot(){return {undo:undo.length,redo:redo.length,notes:score.notes.length,docs:documents.length,docBytes:documents.map(doc=>JSON.stringify(doc.master).length),undoBytes:undo.reduce((sum,entry)=>sum+JSON.stringify(entry.score).length,0),dom:document.getElementById('score').querySelectorAll('*').length,localChars:Object.keys(localStorage).filter(k=>k.startsWith('shupu-recovery-score-v2:')||k==='shupu-documents-v2').reduce((n,k)=>n+localStorage.getItem(k).length,0)}},
  flush(){return require('./workspace-store.js').flushRecovery()},
  async stress(){
    const check=(ok,what)=>{if(!ok)throw Error(what+' '+message)};
    const before=JSON.stringify(score), first=score.lanes[0].id;
    const count=Math.min(128,Math.floor(score.measures.length/2));
    const timing={};
    const timed=(name,fn)=>{const start=performance.now();const result=fn();timing[name]=Math.round(performance.now()-start);return result};
    const sameLayout=where=>{
      const fresh=engraveModule.engrave(score,{lane:'',at:-1},null,null,true,notationModule.notation(score),
        undefined,undefined,undefined,undefined,undefined,preferences.markLayers,true);
      check(JSON.stringify(fresh.pageMarkup)===JSON.stringify(scorePageMarkup),where);
    };
    select({lane:first,at:0});
    range=passagePoint({lane:first,at:0});
    rangeTip=passagePoint({lane:score.lanes.at(-1).id,at:count*384-96});
    selectedItems=rangeElements(range,rangeTip);
    render(false);
    const clip=timed('copy',()=>copySelection(false));
    check(clip?.notes.length===count*4*score.lanes.length,'copy voices '+clip?.notes.length);
    select({lane:first,at:384*count});
    check(timed('paste',()=>pasteSelection(clip)),'paste');
    const pasted=JSON.stringify(score);
    check(pasted!==before,'paste no change');
    sameLayout('paste layout');
    timed('undo',()=>history(undo,redo));check(JSON.stringify(score)===before,'paste undo');
    timed('redo',()=>history(redo,undo));check(JSON.stringify(score)===pasted,'paste redo');
    history(undo,redo);
    const initial=activeDocument;
    const other=replace(scoreModule.newScore());
    check(!undo.length && dirtyDocument(other),'new document');
    closeDocument(other);
    check(document.getElementById('close-score').open,'unsaved close warning');
    document.getElementById('close-score').close('cancel');
    await new Promise(r=>setTimeout(r,50));
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=1200;
    const ctx=canvas.getContext('2d');
    const data=ctx.createImageData(canvas.width,canvas.height);
    let seed=4321;
    for(let i=0;i<data.data.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data.data[i]=seed>>>24;}
    ctx.putImageData(data,0,0);
    const image=canvas.toDataURL();
    check(image.length>5500000,'image too small');
    check(commit(()=>{
      const lane=scoreModule.addSideLane(score,'S',0,768);
      const symbol={...structuredClone(require('./custom-symbols.js').traditionalSymbols[0]),name:'Bench',id:'custom1',source:'custom'};
      score.notes.push({id:'side1',lane:lane.id,at:0,length:96,value:96,dots:0,pitches:[{degree:1,octave:4,alter:0}],customMarks:[symbol]});
      score.pageObjects=[{id:'img',kind:'image',mode:'page',page:1,at:0,x:25,y:10,width:64,height:64,layer:1,layout:false,opacity:100,image}];
    }),'image commit');
    sameLayout('image layout');
    scoreModule.openScore(JSON.stringify(score));
    activateDocument(initial);
    check(JSON.stringify(score)===before,'tab switching');
    activateDocument(other);
    check(undo.length===1,'tab history');
    await require('./workspace-store.js').flushRecovery();
    check(!localStorage.getItem('shupu-documents-v2'),'unexpected legacy recovery');
    return {count,notes:clip.notes.length,timing,chars:image.length,docs:documents.length};
  },
  recoveredLarge(){
    const img=score.pageObjects?.[0]?.image;
    const ok=img && dirtyDocument(activeDocument) && score.lanes.some(l=>l.parent) && score.notes.some(n=>n.customMarks?.[0]?.name==='Bench');
    return {chars:ok && !undo.length ? img.length:0,docs:documents.length};
  },
  async verify(){
    const key=(key,code)=>desk.dispatchEvent(new KeyboardEvent('keydown',{key,code,bubbles:true,cancelable:true}));
    const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const check=(value,where)=>{if(!value)throw Error(where)};
    const digit=()=>score.notes.find(n=>n.id==='n0-0')?.pitches[0]?.degree;
    const before=digit();
    check(!document.getElementById('undo').disabled && undo.length,'undo available');
    document.getElementById('undo').click();
    check(digit()!==before && !document.getElementById('redo').disabled,'undo edit');
    document.getElementById('redo').click();
    check(digit()===before && document.getElementById('redo').disabled,'redo edit');
    const verifyLayout=where=>{
      const full=engraveModule.engrave(score,{lane:'',at:-1},null,null,true,notationModule.notation(score),
        undefined,undefined,undefined,undefined,undefined,preferences.markLayers,true);
      check(JSON.stringify(full.pageMarkup)===JSON.stringify(scorePageMarkup),where);
    };
    verifyLayout('redo layout');
    const state=()=>JSON.stringify(score);
    const original=state();
    select({lane:score.lanes[0].id,at:0});
    desk.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',shiftKey:true,bubbles:true,cancelable:true}));
    const focusBefore=JSON.stringify(captureEditorFocus());
    const counts=[undo.length,redo.length,activeDocument.revision].join();
    check(selectedItems?.length>=2,'selection for failed edit');
    check(!commit(()=>{
      score.title='discarded edit';score.notes.length=0;
      input=true;repitch=true;chord=true;cursor.at=384;
      range=null;rangeTip=null;selectedItems=null;selection=null;
      throw Error('expected aborted edit');
    }),'rejected edit');
    check(JSON.stringify(captureEditorFocus())===focusBefore,'rollback focus');
    check(counts===[undo.length,redo.length,activeDocument.revision].join() && state()===original,'rollback history');
    select({lane:score.lanes[0].id,at:0});
    key('ArrowUp','ArrowUp');
    const raised=state();
    check(raised!==original,'pitch key');
    key('0','Digit0');
    const removed=state();
    check(removed!==raised,'structural edit');
    history(undo,redo); check(state()===raised,'undo structural');
    history(undo,redo); check(state()===original,'undo pitch');
    verifyLayout('mixed history layout');
    history(redo,undo); check(state()===raised,'redo pitch');
    history(redo,undo); check(state()===removed,'redo structural');
    history(undo,redo); history(undo,redo);
    await require('./workspace-store.js').flushRecovery();
    await require('./workspace-store.js').preloadRecovery();
    const restored=restoreDocuments();
    check(restored.items.length===documents.length && JSON.stringify(restored.active.master)===original,'recovery');
    selectAllElements();
    const query=document.getElementById('command-query');
    query.focus();
    query.value='锚点';
    query.dispatchEvent(new Event('input',{bubbles:true}));
    const row=document.querySelector('#command-results [data-command-id="anchor-guides"]');
    check(row && row.getAttribute('aria-disabled')==='false','G search');
    row.click();
    await frame();
    check(showAnchorGuides && document.querySelector('.anchor-guides path'),'G search activation');
    setDeskZoom(90);
    await frame();
    const paths=[...document.querySelectorAll('.anchor-guides path')];
    check(paths.length && paths.every(p=>!/(NaN|Infinity)/.test(p.getAttribute('d'))),'G zoom');
    const view=pageViewControl.value;
    pageViewControl.value='horizontal';
    pageViewControl.dispatchEvent(new Event('change'));
    desk.scrollTop=0;
    desk.scrollLeft=desk.scrollWidth;
    await frame();
    const sheets=[...document.querySelectorAll('#score svg.sheet')];
    check(sheets.at(-1).querySelector('.anchor-guides path'),'G horizontal last page');
    if(sheets.length>4)check(!sheets[0].querySelector('.anchor-guides path'),'G first page released');
    pageViewControl.value=view;
    pageViewControl.dispatchEvent(new Event('change'));
    await frame();
    key('g','KeyG');
    check(!showAnchorGuides && !document.querySelector('.anchor-guides'),'G shortcut');
    return {rollback:true,history:true,layout:true,recovery:true,search:true,zoomPaths:paths.length,horizontal:true};
  },
  async batch(n, action, frames=true){
    const desk=document.getElementById('desk');
    const key=(key,code)=>desk.dispatchEvent(new KeyboardEvent('keydown',{key,code,bubbles:true,cancelable:true}));
    if(action==='edit') select({lane:score.lanes[0].id,at:0});
    const rows=[];
    for(let i=0;i<n;i++){
      this.timings={}; this.count=true;
      const start=performance.now();
      if(action==='edit') key(String(2+i%2),'Digit'+(2+i%2));
      else if(action==='mark') {const nodes=document.querySelectorAll('#score [data-element*="accent"]');nodes[i%2]?.dispatchEvent(new MouseEvent('click',{bubbles:true}));}
      else if(action==='full-select') selectAllElements();
      else if(action==='guides') commands['anchor-guides'].run();
      else key(i%2?'ArrowLeft':'ArrowRight',i%2?'ArrowLeft':'ArrowRight');
      const sync=performance.now()-start; this.count=false;
      if(frames) await new Promise(r=>requestAnimationFrame(r)); else await new Promise(r=>setTimeout(r,0));
      const frame=performance.now()-start;
      rows.push({sync,frame, ...this.timings,...(frame>=350?{slow:[i,start,document.visibilityState]}:{})});
    }
    return rows;
  }
};
function timedProbe(name,fn){return function(...args){if(!__probe.count)return fn.apply(this,args);const t=performance.now();try{return fn.apply(this,args)}finally{__probe.add(name,performance.now()-t)}}}
render=timedProbe('render',render);
commit=timedProbe('commit',commit);
saveRecovery=timedProbe('saveRecovery',saveRecovery);

renderDocumentTabs=timedProbe('docTabs',renderDocumentTabs);
updateScorePages=timedProbe('updateDOM',updateScorePages);
clearFocusPaint=timedProbe('clearFocus',clearFocusPaint);
renderSystemPanel=timedProbe('systemPanel',renderSystemPanel);
refreshTypeScope=timedProbe('selectionScope',refreshTypeScope);
displayedObjects=timedProbe('displayedObjects',displayedObjects);
drawNotices=timedProbe('drawNotices',drawNotices);
paintAnchorGuides=timedProbe('guides',paintAnchorGuides);
workbench.sync=timedProbe('workbenchSync',workbench.sync);
const cloneOriginal=globalThis.structuredClone;
globalThis.structuredClone=timedProbe('cloning',cloneOriginal);
const storeOriginal=Storage.prototype.setItem;
Storage.prototype.setItem=timedProbe('storage',storeOriginal);
const engraveModule=require('./engrave.js'), notationModule=require('./notation.js');
const scoreModule=require('./score.js');
engraveModule.engrave=timedProbe('engrave',engraveModule.engrave);
notationModule.notation=timedProbe('notation',notationModule.notation);
`;
let found=false;
let html=source.replace(/<script>([\s\S]*?)<\/script>/g,(all,s)=>{
 if(!s.includes(marker)) return all;
 const changed=s.replace(marker,instrument+'\n'+marker);
 found=[hash(s),hash(changed)];
 return '<script>'+changed+'</script>';
});
if(!found)throw Error('could not instrument');
html=html.replace(...found);

const voices=Number(process.env.VOICES||4);
if(!Number.isInteger(voices)||voices<1||voices>8)throw Error('VOICES must be between 1 and 8');
const fixture=async bars=>{
 const score=newScore(); score.title='SESSION-'+bars;score.measures=Array.from({length:bars},()=>({length:384}));score.lanes=Array.from({length:voices},(_,i)=>i<4?score.lanes[i]:{...score.lanes[i%4],id:'extra'+i,name:'Extra '+i});
 score.notes=score.lanes.flatMap((lane,row)=>Array.from({length:bars*4},(_,i)=>({id:'n'+row+'-'+i,lane:lane.id,at:i*96,length:96,value:96,dots:0,lyric:['风','云','长','歌'][i%4],accent:i%8===0,dynamic:i%16===0?'mf':undefined,pitches:[{degree:i%7+1,octave:4,alter:0}]})));
 const file=join(work,score.title+'.shupu'); await writeFile(file,JSON.stringify(score));return file;
};
const sizes=process.argv.slice(2).map(Number); if(!sizes.length)sizes.push(32,300);
const fixtures=await Promise.all(sizes.map(fixture));
const browser=spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--no-first-run','--disable-background-networking','--window-size=1536,1030','--remote-debugging-port=0','--user-data-dir='+join(work,'chrome'),'about:blank'],{windowsHide:true,stdio:'ignore'});
let socket;
async function until(fn,label){for(let i=0;i<480;i++){const r=await fn();if(r)return r;await delay(50)}throw Error(label)}
const rounded=x=>Math.round(x*10)/10;
const quantile=(x,p)=>rounded(x.slice().sort((a,b)=>a-b)[Math.ceil(x.length*p)-1]);
function summarize(rows){
 let summary={sync:[quantile(rows.map(x=>x.sync),.5),quantile(rows.map(x=>x.sync),.95),rounded(Math.max(...rows.map(x=>x.sync)))],frame:[quantile(rows.map(x=>x.frame),.5),quantile(rows.map(x=>x.frame),.95),rounded(Math.max(...rows.map(x=>x.frame)))]};
 const keys=new Set(rows.flatMap(Object.keys));
 for(const k of keys)if(!['sync','frame'].includes(k)){const vals=rows.map(x=>x[k]??[0,0,0]);summary[k]=[quantile(vals.map(x=>x[1]),.5),quantile(vals.map(x=>x[1]),.95),rounded(Math.max(...vals.map(x=>x[1]))),rounded(vals.reduce((s,x)=>s+x[0],0)/rows.length)];}
 return summary;
}
try{
 const port=(await until(()=>readFile(join(work,'chrome','DevToolsActivePort'),'utf8').catch(()=>''),'Chrome startup')).split(/\r?\n/)[0];
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 socket=new WebSocket(pages[0].webSocketDebuggerUrl);await new Promise(r=>socket.addEventListener('open',r,{once:true}));
 let serial=0; const replies=new Map();
 const exceptions=[];
 socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);if(m.id){const p=replies.get(m.id);replies.delete(m.id);m.error?p[1](Error(m.error.message)):p[0](m.result)}};
 const send=(method,params={})=>new Promise((ok,bad)=>{replies.set(++serial,[ok,bad]);socket.send(JSON.stringify({id:serial,method,params}))});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value};
 const mem=async()=>{const heap=await send('Runtime.getHeapUsage');return {heapMB:rounded(heap.usedSize/1048576),totalMB:rounded(heap.totalSize/1048576)}};
 const results=[];
 await send('Runtime.enable');
 await send("Page.enable");
 await send("Page.navigate",{url:pathToFileURL(input).href});
 await until(()=>evaluate('!!document.querySelector("#score svg.sheet")').catch(()=>false),"offline startup");
 for(const [i,bars] of sizes.entries()){
const scratch=join(work,'profile-'+i+'.html'); await writeFile(scratch,html);
  await send('Page.enable');
  await send('Page.navigate',{url:pathToFileURL(scratch).href+'?case='+bars});
  await until(()=>{if(exceptions.length)throw Error(exceptions.join('\n'));return evaluate('Boolean(window.__probe && document.querySelector("#score svg.sheet"))').catch(()=>false)},'app ready');
  const root=await send('DOM.getDocument');
  const file=await send('DOM.querySelector',{nodeId:root.root.nodeId,selector:'#file'});
  await send('DOM.setFileInputFiles',{nodeId:file.nodeId,files:[fixtures[i]]});
  await until(()=>evaluate('document.querySelector("#document-strip .active")?.textContent.includes("SESSION-'+bars+'")'),'fixture ready');
  await evaluate('__probe.configure(true)');
  await send('HeapProfiler.collectGarbage');
  const result={bars, voices, stages:[]};
  const stage=async(name,n,action)=>{
   const rows=await evaluate('__probe.batch('+n+',"'+action+'")');
   const s={name,summary:summarize(rows),heap:await mem(),state:await evaluate('__probe.snapshot()')};
   s.slowRows=rows.filter(row=>row.slow);
   if(s.slowRows.length)console.log(JSON.stringify({slow:s.slowRows.map(row=>({event:row.slow,sync:row.sync,frame:row.frame,layout:row.engrave}))}));
   result.stages.push(s); const t=s.summary; console.log(JSON.stringify({bars,name,ms:t.sync,frame:t.frame,layout:t.engrave?.[0],controls:t.workbenchSync?.[0],guides:t.guides?.[0],nodes:s.state.dom}));
  };
  console.log(JSON.stringify({bars,baseline:{heap:await mem(),state:await evaluate('__probe.snapshot()')}}));
  await stage('edits',12,'edit');
  await stage('select-mark',8,'mark');
  await stage('all',3,'full-select');
  await stage('guides',1,'guides');
  const scroll=await evaluate(`(async()=>{
    const desk=document.getElementById('desk');
    const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const inspect=()=>({picked:document.querySelectorAll('#score .picked').length,
      systems:[...document.querySelectorAll('#score .score-system')].filter(node=>node.querySelector('.anchor-guides path')).map(node=>node.dataset.systemFirst)});
    const before=inspect();
    const original=desk.scrollTop;
    desk.scrollTop=desk.scrollHeight;
    await frame();
    const end=inspect();
    desk.scrollTop=original;
    await frame();
    const back=inspect();
    return {before,end,back};
  })()`);
  console.log(JSON.stringify({bars,scroll}));
  if(!scroll.before.systems.length || !scroll.end.systems.length || scroll.end.picked!==scroll.before.picked ||
     JSON.stringify(scroll.before)!==JSON.stringify(scroll.back)) throw Error('G guide scroll mismatch');
  await stage('off',1,'guides');
  if(await evaluate('!!document.querySelector("#score .anchor-guides")'))throw Error('Guides left after toggle');
  if(process.env.LONG_RUN){
    await send('HeapProfiler.collectGarbage');
  result.heapSamples=[await mem()];
  for(let remaining=Number(process.env.LONG_RUN);remaining>0;remaining-=50){
    await stage('continuous',Math.min(remaining,50),'edit');
    await send('HeapProfiler.collectGarbage');
    result.heapSamples.push(await mem());
  }
    const flushStart=performance.now();
  await evaluate('__probe.flush()');
  result.recoveryWait=rounded(performance.now()-flushStart);
  await send('HeapProfiler.collectGarbage');
  result.afterFlush=await mem();
  console.log(JSON.stringify({heap:result.heapSamples,afterFlush:result.afterFlush,recoveryWait:result.recoveryWait}));
  await stage('after',12,'edit');
    await stage('navigate',10,'nav');
  }
  result.verify=await evaluate('__probe.verify()');
console.log(JSON.stringify({bars,verify:result.verify}));
  if(process.env.STRESS){
  result.stress=await evaluate('__probe.stress()');
  await send('Page.reload',{ignoreCache:true});
  await until(()=>evaluate('!!window.__probe && __probe.recoveredLarge().chars>0').catch(()=>false),'reload image');
  const restored=await evaluate('__probe.recoveredLarge()');
  if(restored.chars!==result.stress.chars||restored.docs!==result.stress.docs)throw Error('incomplete recovery');
  result.restored=restored;
  console.log(JSON.stringify({stress:result.stress,restored}));
}
if(exceptions.length)throw Error(exceptions.join('\\n'));
  result.slowTasks=await evaluate('__probe.slowTasks');
  if(result.slowTasks.length) console.log(JSON.stringify({slowTasks:result.slowTasks.length, longestTask:result.slowTasks.sort((a,b)=>b.duration-a.duration)[0]}));
  results.push(result);
  await writeFile(join(work,'results.json'),JSON.stringify(results,null,2));
 }
 console.log('Detailed results:',join(work,'results.json'));
}finally{socket?.close();browser.kill()}
