import test from 'node:test';
import assert from 'node:assert/strict';
import { newScore } from '../dist/score.js';
import { capturePartPresentation, partScore } from '../dist/linked-parts.js';
import { openProjectFile, writeProjectFile } from '../dist/project-file.js';
import { readProjectZip, writeProjectZip } from '../dist/project-zip.js';

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a71sAAAAASUVORK5CYII=', 'base64');
const imageURL = bytes => 'data:image/png;base64,' + bytes.toString('base64');
const image = (data, id) => ({ id, kind: 'image', mode: 'page', page: 1, at: 0, x: 20, y: 30,
  width: 100, height: 100, layer: 1, layout: false, opacity: 100, image: data });
const entries = Object.keys({ 'manifest.json': 1, 'score.json': 1 });
const limit = 256_000_000;

test('ordinary and legacy JSON projects remain readable, including legacy images', async () => {
  const score = newScore();
  score.title = '纯 JSON 工程';
  const saved = await writeProjectFile(score);
  assert.equal(typeof saved, 'string');
  assert.equal(JSON.parse(saved).title, score.title);
  assert.equal((await openProjectFile(new Blob([saved]))).title, score.title);
  score.pageObjects = [image(imageURL(pixel), 'legacy')];
  assert.deepEqual((await openProjectFile(new Blob([JSON.stringify(score)]))).pageObjects, score.pageObjects);
});

test('ZIP restores images over the old size cap and shares a single original between master and part', async () => {
  const score = newScore();
  const png = Buffer.concat([pixel, Buffer.alloc(6_050_000, 65)]);
  const data = imageURL(png);
  score.pageObjects = [image(data, 'master')];
  const part = {id: 'part', name: '分谱', lanes: [score.lanes[0].id]};
  const view = partScore(score, part);
  view.pageObjects = [image(data, 'part')];
  part.presentation = capturePartPresentation(view);
  score.linkedParts = [part];
  const saved = await writeProjectFile(score);
  assert.equal(saved.type, 'application/zip');
  const extract = await readProjectZip(saved, limit);
  const [manifest, body] = await Promise.all(entries.map(name => extract(name).then(bytes => JSON.parse(new TextDecoder().decode(bytes)))));
  assert.equal(manifest.format, 'shupu-project');
  assert.equal(body.pageObjects[0].image, 'assets/image-1.png');
  assert.equal(body.linkedParts[0].presentation.style.pageObjects[0].image, body.pageObjects[0].image);
  assert.deepEqual(Buffer.from(await extract(body.pageObjects[0].image)), png);
  assert.ok(saved.size < png.length + 8000);
  const restored = await openProjectFile(saved);
  assert.deepEqual(restored.pageObjects, score.pageObjects);
  assert.deepEqual(restored.linkedParts[0].presentation.style.pageObjects, view.pageObjects);
  assert.equal(score.pageObjects[0].image, data);
});

test('projects with images only in a part still use ZIP and reject a missing or corrupt asset', async () => {
  const score = newScore();
  const part = {id: 'part', name: '分谱', lanes: [score.lanes[0].id]};
  const view = partScore(score, part);
  view.pageObjects = [image(imageURL(pixel), 'part')];
  part.presentation = capturePartPresentation(view);
  score.linkedParts = [part];
  const saved = await writeProjectFile(score);
  assert.deepEqual((await openProjectFile(saved)).linkedParts[0].presentation.style.pageObjects, view.pageObjects);
  const extract = await readProjectZip(saved, limit);
  const missing = await writeProjectZip(await Promise.all(entries.map(async name => ({ name, bytes: await extract(name) }))));
  await assert.rejects(openProjectFile(missing), /工程缺少文件/);
  const bytes = new Uint8Array(await saved.arrayBuffer());
  const at = Buffer.from(bytes).indexOf(pixel);
  assert.ok(at > 0);
  bytes[at + 10] ^= 1;
  await assert.rejects(openProjectFile(new Blob([bytes])), /压缩包已损坏/);
});
