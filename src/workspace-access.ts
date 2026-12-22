// Hold a shared lease until pagehide. A reset requires exclusive access so
// another tab cannot save stale settings or recovery rows during the change.
const name='shupu-personal-settings';
let shared:Promise<unknown>|undefined;
let release:(()=>void)|undefined;
let channel:BroadcastChannel|undefined;
export async function joinWorkspace(){
  if(!navigator.locks){
    if(typeof BroadcastChannel!=='undefined'){
      channel=new BroadcastChannel(name);
      channel.onmessage=e=>{if(e.data==='check')channel?.postMessage('open');};
    }
    return;
  }
  await new Promise<void>((ready,reject)=>{
    shared=navigator.locks.request(name,{mode:'shared'},()=>new Promise<void>(done=>{
      release=done;
      ready();
    })).catch(reject);
  });
}
window.addEventListener('pagehide',()=>{release?.();channel?.close();});
window.addEventListener('pageshow',e=>{if(e.persisted)void joinWorkspace();});
export async function exclusiveChange(task:()=>Promise<void>) {
  const busy=()=>Error('请先保存并关闭其他数谱窗口或标签页，再重试。');
  if(!navigator.locks){
    if(!channel)throw Error('浏览器不支持检查其他窗口，请使用新版浏览器。');
    let other=false;
    const listen=()=>{other=true;};
    channel.addEventListener('message',listen);
    channel.postMessage('check');
    await new Promise(resolve=>setTimeout(resolve,300));
    channel.removeEventListener('message',listen);
    if(other)throw busy();
    return task();
  }
  release?.();
  await shared;
  try {
    await navigator.locks.request(name,{ifAvailable:true},async lock=>{
      if(!lock)throw busy();
      await task();
    });
  } finally { await joinWorkspace(); }
}
