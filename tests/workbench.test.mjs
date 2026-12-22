import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSymbols, noteLineIcon } from '../dist/workbench.js';
import { featurePattern } from '../dist/search-terms.js';
import { shortcutMatches } from '../dist/shortcuts.js';
import { arcGeometry } from '../dist/notation.js';

test('chord queries discover stacked notes while retaining chord symbols and literal punctuation', () => {
  const commands = q => searchSymbols(q).flatMap(group => group.entries.map(entry => entry.command));
  assert.ok(commands('和弦').includes('chord-symbol'));
  for (const q of ['和弦', '和弦输入', '输入和弦', '叠音']) {
    assert.ok(commands(q).includes('chord-mode'));
    assert.ok(shortcutMatches('切换叠音输入', ['C'], q));
  }
  assert.deepEqual(commands('和弦代号'), ['chord-symbol']);
  assert.ok(!commands('').includes('chord-mode'));
  assert.deepEqual('和弦+ 叠音+ 叠音'.match(featurePattern('和弦+')), ['和弦+', '叠音+']);
});

test('the slur tool uses the same flat-topped arc as the score', () => {
  const path = arcGeometry([7, 9], [29, 9], false, 4).path;
  assert.ok(noteLineIcon('slur').includes(path));
  assert.ok(!noteLineIcon('syllable').includes(path));
});

test('palette matches Chinese aliases and English search keywords', () => {
  assert.deepEqual(searchSymbols('渐弱').flatMap(group => group.entries.map(entry => entry.command)), ['diminuendo-text', 'diminuendo']);
  assert.deepEqual(searchSymbols('  crescendo  楔形 ').flatMap(group => group.entries.map(entry => entry.command)), ['crescendo']);
  assert.deepEqual(searchSymbols('跳音').flatMap(group => group.entries.map(entry => entry.command)), ['staccato']);
});

test('exact dynamics do not find unrelated items and empty searches show all groups', () => {
  assert.deepEqual(searchSymbols('P').flatMap(group => group.entries.map(entry => entry.command)), ['dynamic:p']);
  assert.deepEqual(searchSymbols('不存在的符号'), []);
  assert.ok(searchSymbols(' ').some(group => group.title === '调号与拍号'));
});
