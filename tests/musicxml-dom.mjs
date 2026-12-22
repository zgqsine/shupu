// Minimal XML DOM used only to exercise MusicXML import in Node (no browser).
// Supports the subset used by src/musicxml.ts: documentElement, getElementsByTagName,
// children, localName, textContent, getAttribute, nextElementSibling, DOMParser.
const decode = (s) => s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }[e] ?? m;
});

class Elem {
  constructor(name, attrs, parent) {
    this.tagName = name; this.localName = name.includes(':') ? name.split(':').pop() : name;
    this.attrs = attrs; this.parent = parent; this.children = []; this.ownText = '';
  }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
  get nextElementSibling() {
    if (!this.parent) return null;
    const i = this.parent.children.indexOf(this);
    return this.parent.children[i + 1] ?? null;
  }
}
class Doc {
  constructor(root) { this.documentElement = root; }
  getElementsByTagName(name) {
    const out = [];
    const walk = (el) => { for (const c of el.children) { if (name === '*' || c.localName === name || c.tagName === name) out.push(c); walk(c); } };
    walk(this.documentElement); return out;
  }
}

function parse(source) {
  let i = 0; const n = source.length; let root = null; let cur = null;
  const fail = (msg) => { const e = Error('XML: ' + msg + ' at ' + i); e.name = 'ParseError'; throw e; };
  while (i < n) {
    const lt = source.indexOf('<', i);
    if (lt < 0) { if (cur) cur.ownText += decode(source.slice(i)); break; }
    if (lt > i && cur) cur.ownText += decode(source.slice(i, lt));
    i = lt;
    if (source.startsWith('<!--', i)) { const e = source.indexOf('-->', i + 4); if (e < 0) fail('comment'); i = e + 3; continue; }
    if (source.startsWith('<![CDATA[', i)) { const e = source.indexOf(']]>', i + 9); if (e < 0) fail('cdata'); if (cur) cur.ownText += source.slice(i + 9, e); i = e + 3; continue; }
    if (source.startsWith('<?', i)) { const e = source.indexOf('?>', i + 2); if (e < 0) fail('pi'); i = e + 2; continue; }
    if (source.startsWith('<!', i)) { // DOCTYPE or other declaration; skip balanced brackets
      let depth = 0, j = i + 2;
      for (; j < n; j++) { if (source[j] === '[') depth++; else if (source[j] === ']') depth--; else if (source[j] === '>' && depth <= 0) { j++; break; } }
      i = j; continue;
    }
    if (source[i + 1] === '/') {
      const e = source.indexOf('>', i + 2); if (e < 0) fail('close'); const name = source.slice(i + 2, e).trim();
      if (!cur || cur.tagName !== name) fail('mismatched </' + name + '>');
      cur = cur.parent; i = e + 1; continue;
    }
    // start tag
    let j = i + 1; while (j < n && !/[\s/>]/.test(source[j])) j++;
    const name = source.slice(i + 1, j); if (!name) fail('empty tag');
    const attrs = new Map(); let selfClose = false;
    while (j < n) {
      while (j < n && /\s/.test(source[j])) j++;
      if (source[j] === '>') { j++; break; }
      if (source[j] === '/' && source[j + 1] === '>') { selfClose = true; j += 2; break; }
      let k = j; while (k < n && !/[\s=/>]/.test(source[k])) k++;
      const an = source.slice(j, k); if (!an) fail('attribute name');
      j = k; while (j < n && /\s/.test(source[j])) j++;
      if (source[j] !== '=') fail('attribute =');
      j++; while (j < n && /\s/.test(source[j])) j++;
      const q = source[j]; if (q !== '"' && q !== "'") fail('quote');
      const e = source.indexOf(q, j + 1); if (e < 0) fail('quote end');
      attrs.set(an, decode(source.slice(j + 1, e))); j = e + 1;
    }
    const el = new Elem(name, attrs, cur);
    if (cur) cur.children.push(el); else if (!root) root = el; else fail('multiple roots');
    if (!selfClose) cur = el;
    i = j;
  }
  if (!root) throw Error('XML: no root');
  if (cur) throw Error('XML: unclosed <' + cur.tagName + '>');
  return root;
}

export function installDOMParser() {
  globalThis.DOMParser = class DOMParser {
    parseFromString(source) {
      try { return new Doc(parse(source)); }
      catch (e) {
        // Mimic a parsererror document: getElementsByTagName('parsererror') is non-empty.
        const root = new Elem('parsererror', new Map(), null);
        root.ownText = String(e.message);
        return new Doc(root);
      }
    }
  };
}
