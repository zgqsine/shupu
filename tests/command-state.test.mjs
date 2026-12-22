import test from 'node:test';
import assert from 'node:assert/strict';
import { commandStates, commandEnabled, commandReason } from '../dist/command-state.js';

test('duplicate menu and palette items share the read but execution always checks again', () => {
  let reads = 0, pressed = 0, available = true;
  const action = { run() {}, enabled() { reads++; return available; }, pressed() { pressed++; return true; } };
  const states = commandStates({action});
  assert.deepEqual(states('action'), {disabled:false, pressed:true});
  assert.equal(states('action').disabled, false);
  assert.deepEqual([reads, pressed], [1, 1]);
  available = false;
  assert.equal(commandEnabled(action), false);
  assert.equal(commandStates({action})('action').disabled, true);
  assert.equal(states('missing').disabled, true);
});

test('command search respects beam fallback, disabled reasons and edit scopes', () => {
  const edit = { id:'paste-rhythm', scopes:['edit'], run() {} };
  assert.equal(commandReason(edit,'beam'),'');
  assert.match(commandReason(edit,'input'), /模式/);
  assert.match(commandReason({...edit, enabled:()=>false},'edit'), /复制/);
  assert.match(commandReason({...edit,id:'undo',enabled:()=>false},'beam'), /撤销/);
});

import {blockedInPitchEntry} from '../dist/command-state.js';
test('single pitch entry protects rhythm without preventing deletion of a selected mark',()=>{
  for(const id of ['duration-96','dots-toggle','tuplet:3','rhythm-note'])
    assert.ok(blockedInPitchEntry(id,false));
  for(const id of ['delete','erase-backward'])assert.equal(blockedInPitchEntry(id,false),false);
  assert.equal(blockedInPitchEntry('erase-backward',true),false);
  assert.equal(blockedInPitchEntry('delete',true),false);
  assert.equal(blockedInPitchEntry('pitch-up',false),false);
});
