import {uid,type Lane,type Score} from './score.js';

const choir=['女高音','女低音','男高音','男低音'];
const initials=['S.','A.','T.','B.'];
const hands=['右手','左手'];
const names:Record<string,string[]>={
  solo:['旋律'],duet:['声部一','声部二'],SA:choir.slice(0,2),TB:choir.slice(2),SATB:choir,
  satbPiano:[...choir,...hands],piano:hands
};
export function presetLanes(preset:string):Lane[]|undefined {
  if(!Object.hasOwn(names,preset))return;
  const piano={id:uid(),name:'钢琴',shortName:'Pno.'};
  return names[preset].map(name=>{
    const hand=hands.indexOf(name),vocal=choir.indexOf(name);
    const lane:Lane={id:uid(),name,octave:vocal>=2?3:4,shortName:initials[vocal]};
    if(hand>=0){
      lane.groupLabel=piano;
      lane.shortName=hand?'LH':'RH';
      lane.fullNoteVolume=true;
      lane.instrument='instrumental';
      lane.playbackSound='piano';
    }
    return lane;
  });
}

export function groupPresetLanes(score:Score){
  const parts=score.lanes.filter(l=>!l.parent);
  const first=parts.findIndex(l=>l.instrument==='instrumental'&&l.playbackSound==='piano');
  if(first<0||first+2!==parts.length||parts[first+1].playbackSound!=='piano')return;
  score.brackets=[{id:uid(),type:'brace',piano:true,top:parts[first].id,bottom:parts[first+1].id}];
  if(first>1)score.brackets.unshift({id:'choir',type:'bracket',top:parts[0].id,bottom:parts[first-1].id});
}
