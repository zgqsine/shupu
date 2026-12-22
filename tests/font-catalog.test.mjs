import test from 'node:test';
import assert from 'node:assert/strict';
import {fontCatalog, fontKey, validFont} from '../dist/font-catalog.js';

test('portable suggestions do not claim local installation',()=>{
  const candidates=fontCatalog([],[],[]);
  assert.ok(candidates.every(f=>!f.local));
  assert.deepEqual(candidates.map(f=>f.group),[
    ...Array(8).fill('常用中文字体'),...Array(7).fill('常用西文字体'),...Array(3).fill('音乐及特殊字体')
  ]);
  for(const name of ['宋体','仿宋','楷体','思源黑体','Arial','Monotype Corsiva','Apple Chancery','Bravura Text'])
    assert.ok(candidates.some(f=>f.title===name));
});

test('less common fonts remain searchable and installed families stay visible',()=>{
  for(const [title,alias] of [['苹方-简','PingFang SC'],['文泉驿微米黑','WenQuanYi Micro Hei']]){
    assert.ok(!fontCatalog([],[],[]).some(f=>f.title===title));
    assert.equal(fontCatalog([],[],[],alias)[0].title,title);
    assert.equal(fontCatalog([],[],[],title)[0].name,alias);
    const local=fontCatalog([alias],[],[]).filter(f=>f.title===title);
    assert.equal(local.length,1);
    assert.equal(local[0].local,true);
  }
});

test('localized and Latin aliases merge and keep an enumerated family name',()=>{
  for(const local of [['楷体'],['KaiTi'],['楷体','KaiTi','KAITI']]){
    const fonts=fontCatalog(local,[],[]);
    const matches=fonts.filter(f=>fontKey(f.name)===fontKey('楷体'));
    assert.equal(matches.length,1);
    assert.equal(matches[0].local,true);
    assert.ok(local.includes(matches[0].name));
    for(const query of ['楷体','kai ti','ＫａｉＴｉ'])
      assert.ok(fontCatalog(local,[],[],query).some(f=>f.title==='楷体'));
  }
  assert.notEqual(fontKey('Kaiti SC'),fontKey('KaiTi'));
  assert.notEqual(fontKey('Source Han Sans CN'),fontKey('Source Han Sans SC'));
});

test('favorites, recents and arbitrary local families are deduplicated across environments',()=>{
  const fonts=fontCatalog(['Foo Italic','新字体','新字体','SimSun'],['宋体','New Font'],['SimSun','Foo Italic']);
  assert.deepEqual(fonts.slice(0,3).map(f=>[f.title,f.group,f.local]),
    [['宋体','收藏',true],['New Font','收藏',false],['Foo Italic','最近使用',true]]);
  assert.equal(fonts.filter(f=>f.name==='新字体').length,1);
  assert.equal(fontCatalog([],['New Font'],[])[0].local,false);
  for(const invalid of [null,'','   ','a'.repeat(81),'bad"style'])assert.ok(!validFont(invalid));
});
