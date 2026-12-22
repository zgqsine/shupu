import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';

const read = file => readFile(new URL(file, import.meta.url), 'utf8');
const hash = contents => `'sha256-${createHash('sha256').update(contents).digest('base64')}'`;
// HTML parsing normalizes line endings before checking inline CSP hashes.
const inlineText = contents => contents.replace(/\r\n?/g, '\n');
// Follow actual runtime imports from the entry point. Type-only imports disappear during transpilation.
const modules = [];
const pending = new Set(['./start.js']);
for (const id of pending) {
  const file = 'src/' + id.slice(2, -3) + '.ts';
  const source = ts.transpileModule(await read(file), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  const tree = ts.createSourceFile(id, source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      const dep = node.arguments[0];
      if (!dep || !ts.isStringLiteral(dep) || !/^\.\/[\w-]+\.js$/.test(dep.text))
        throw Error(file + ' 中有离线版不支持的模块引用 ' + node.getText(tree));
      pending.add(dep.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  modules.push(`modules['${id}'] = (exports, require) => {\n${source.replace(/<\/script/gi, '<\\/script')}\n};`);
}
modules.reverse();
const samples = await readFile(new URL('assets/shupu-factory.sf2.gz', import.meta.url));
const factory = "globalThis.shupuFactorySoundFont = '" + samples.toString('base64') + "';";
await writeFile(new URL('dist/factory-sounds.js', import.meta.url), factory);
const script = inlineText(`(() => {
${factory}
const modules = Object.create(null), cache = Object.create(null);
${modules.join('\n')}
function load(id) {
  if (!cache[id]) modules[id](cache[id] = {}, load);
  return cache[id];
}
try { load('./start.js'); }
catch (error) {
  document.getElementById('status').textContent = '工作台启动失败：' + error.message;
  throw error;
}
})();`);
const encoder = inlineText(await (process.env.SHUPU_MP3_ENCODER
  ? readFile(process.env.SHUPU_MP3_ENCODER, 'utf8') : read('node_modules/lamejs/lame.min.js')));
if (/<\/script/i.test(encoder)) throw new Error('MP3 编码器包含 HTML 脚本结束标记。');
const styles = inlineText(await read('styles.css'));
const outlineLicense = await read('Bravura-OFL.txt');
const license = await read('LICENSE');
const notice = await read('NOTICE');
const encoderLicense = await read('LGPL-3.0.txt');
const encoderGpl = await read('GPL-3.0.txt');
const upstreamLameLicense = await read('LAME-LGPL-2.1.txt');
const soundLicenses = await Promise.all(['assets/FreePats-CC0.txt', 'assets/MS-Basic-LICENSE.txt'].map(read));
const html = (await read('index.html'))
  .replace("default-src 'self';", `default-src 'none'; script-src ${hash(encoder)} ${hash(script)}; style-src ${hash(styles)};`)
  .replace('<link rel="stylesheet" href="./styles.css">', () => `<style>${styles}</style>`)
  .replace('<script src="./node_modules/lamejs/lame.min.js"></script>', '')
  .replace('<script src="./dist/factory-sounds.js"></script>', '')
  .replace('<script type="module" src="./dist/start.js"></script>', '')
  .replace('</body>', () => `<script>${encoder}</script>\n<script>${script}</script>\n<!--\n${notice}\n${license}\n${outlineLicense}\n${encoderLicense}\n${encoderGpl}\n${upstreamLameLicense}\n${soundLicenses.join('\n')}\n-->\n</body>`);
await writeFile(new URL('数谱-简谱工作台-1.2.0.html', import.meta.url), html);
