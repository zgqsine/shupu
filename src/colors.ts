// All persisted colors are opaque sRGB. Absence means inherited ink or no fill.
export function validInk(value:unknown):value is string {
  return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
}
export function cssInk(css:string){
  const rgb=css.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  return rgb?'#'+rgb.slice(1).map(n=>Number(n).toString(16).padStart(2,'0')).join(''):undefined;
}
const scale=['#171a19','#536276','#8896a7','#bbc5cd','#dee5ec','#ffffff',
  '#961d32','#a34b0a','#846400','#147046','#155ba2','#6a2a99',
  '#e43732','#fc870c','#ffcf23','#29ab68','#2586db','#975cd8',
  '#ffd6da','#ffe0bf','#fff3a6','#c4f6d6','#c8e4ff','#e9d3ff'];
import { onSettingsReload } from './settings-registry.js';
const storage='shupu-recent-colors';
onSettingsReload(ids=>{if(ids.has('colors'))recent=JSON.parse(localStorage.getItem(storage)??'[]').filter(validInk).slice(0,6);});
let recent:string[]=[];
try{const list:unknown=JSON.parse(localStorage.getItem(storage)??'[]');if(Array.isArray(list))recent=list.filter(validInk).slice(0,6);}catch{}
export function inkControl(name:string,change:(ink?:string)=>void,icon='',background=false){
  const button=document.createElement('button');
  button.type='button';button.className='ink-control';button.setAttribute('aria-label',name);
  button.setAttribute('aria-haspopup','dialog');
  const clear=name==='填充颜色'?'无填充':background?'无底色':'自动';
  const update=(color?:string,mixed=false)=>{
    const value=mixed?'混合':color??clear;
    button.title=name+' · '+value;
    button.style.setProperty('--ink-sample',color??(background?'transparent':'#171a19'));
    button.dataset.mixed=String(mixed);
    button.textContent=icon||value;
  };
  update();
  button.onpointerdown=e=>e.preventDefault();
  button.onclick=()=>{
    const pop=document.createElement('div');pop.className='ink-pop';pop.popover='auto';
    pop.setAttribute('role','dialog');pop.setAttribute('aria-label',name);
    button.after(pop);
    const choose=(ink?:string)=>{
      if(ink){
        recent=[ink,...recent.filter(x=>x!==ink)].slice(0,6);
        try{localStorage.setItem(storage,JSON.stringify(recent));}catch{}
      }
      pop.hidePopover();update(ink);change(ink);
    };
    const entry=(title:string,ink?:string)=>{
      const chip=document.createElement('button');chip.type='button';
      chip.title=title;chip.setAttribute('aria-label',title);
      if(ink){chip.style.backgroundColor=ink;chip.dataset.ink=ink;}else chip.textContent=title;
      chip.onclick=()=>choose(ink);pop.append(chip);
    };
    entry(clear);
    for(const ink of scale)entry(ink,ink);
    if(recent.length){
      const caption=document.createElement('small');caption.textContent='最近使用';pop.append(caption);
      for(const ink of recent)entry(ink,ink);
    }
    const custom=document.createElement('div'),picker=document.createElement('input'),hex=document.createElement('input'),ok=document.createElement('button');
    picker.type='color';picker.title='更多颜色';const sample=button.style.getPropertyValue('--ink-sample');picker.value=validInk(sample)?sample:'#ffffff';
    hex.value=picker.value;hex.maxLength=7;hex.setAttribute('aria-label','十六进制颜色');hex.spellcheck=false;
    ok.type='button';ok.textContent='应用';
    const parse=()=>hex.value.replace(/^#?/,'#');
    picker.oninput=()=>{hex.value=picker.value;ok.disabled=false;};
    hex.oninput=()=>{ok.disabled=!validInk(parse());if(!ok.disabled)picker.value=parse();};
    ok.onclick=()=>{if(validInk(parse()))choose(parse().toLowerCase());};
    custom.append(picker,hex,ok);pop.append(custom);
    pop.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'&&e.target===hex){e.preventDefault();ok.click();}};
    pop.onpointerdown=e=>{if((e.target as Element).closest('button'))e.preventDefault();};
    pop.addEventListener('toggle',()=>{if(!pop.matches(':popover-open'))pop.remove();});
    pop.showPopover();
    const r=button.getBoundingClientRect();
    pop.style.left=Math.max(3,Math.min(innerWidth-pop.offsetWidth-5,r.left))+'px';
    pop.style.top=Math.max(3,r.bottom+pop.offsetHeight+5<innerHeight?r.bottom+3:r.top-pop.offsetHeight-3)+'px';
  };
  return {button,update};
}
export function sizeChoices(size:HTMLInputElement){
  const id='common-sizes-'+size.max;
  if(!document.getElementById(id)){
    const list=document.createElement('datalist');list.id=id;
    for(const s of [8,9,10,11,12,13,14,15,16,18,20,22,24,26,28,32,36,40,48,56,64,72,96,120,144])
      if(s>=Number(size.min)&&s<=Number(size.max))list.append(new Option(String(s),String(s)));
    document.body.append(list);
  }
  size.setAttribute('list',id);
}

// Measure in the rendered SVG so that mixed fonts, text-anchor and transforms all agree.
export function drawHighlights(host:HTMLElement){
  const jobs=[...host.querySelectorAll<SVGTSpanElement>('tspan[data-highlight]')].flatMap(span=>{
    if(span.hasAttribute('data-painted')||!span.getNumberOfChars())return [];
    const text=span.parentElement!;
    const box=span.getExtentOfChar(0),end=span.getExtentOfChar(span.getNumberOfChars()-1);
    if(!box.height)return [];
    return [{text,span,x:box.x,y:box.y,width:end.x+end.width-box.x,height:box.height}];
  });
  for(const {text,span,x,y,width,height} of jobs){
    const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');
    for(const [name,v] of Object.entries({x,y,width,height,fill:span.dataset.highlight!,class:'text-paper','pointer-events':'none'}))
      rect.setAttribute(name,String(v));
    text.before(rect);
    span.setAttribute('data-painted','');
  }
}
let filterSerial=0;
export function printInk(page:SVGSVGElement,mode:string){
  if(mode!=='mono'&&mode!=='gray')return;
  const mono=mode==='mono';
  if(mono)for(const node of page.querySelectorAll('.text-paper'))node.remove();
  // Keep the score vector-based. Only raster images need an SVG color transform.
  const jobs=[...page.querySelectorAll<SVGElement>('text,tspan,path,line,circle,rect,ellipse,polygon,polyline')].flatMap(node=>{
    const css=getComputedStyle(node);
    return (['fill','stroke'] as const).flatMap(key=>{
      const value=css[key].match(/^rgba?\((\d+), (\d+), (\d+)(?:, (.+))?\)$/);
      if(!value||value[4]==='0')return [];
      const light=Math.round(.2126*Number(value[1])+.7152*Number(value[2])+.0722*Number(value[3]));
      const shade=mono?(light>235&&node.localName!=='text'&&node.localName!=='tspan'?255:0):light;
      return [{node,key,color:'rgba('+[shade,shade,shade,value[4]??1].join(',')+')'}];
    });
  });
  for(const {node,key,color} of jobs)node.style[key]=color;
  const images=page.querySelectorAll('image');
  if(!images.length)return;
  const filter=document.createElementNS('http://www.w3.org/2000/svg','filter');
  filter.id='print-ink-'+(++filterSerial);
  filter.setAttribute('color-interpolation-filters','sRGB');
  filter.innerHTML='<feColorMatrix type="saturate" values="0"/>'+(mono?
    '<feComponentTransfer><feFuncR type="discrete" tableValues="0 1"/><feFuncG type="discrete" tableValues="0 1"/><feFuncB type="discrete" tableValues="0 1"/></feComponentTransfer>':'');
  page.prepend(filter);
  for(const node of images)node.setAttribute('filter','url(#'+filter.id+')');
}
