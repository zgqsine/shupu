import type { EngravedPage } from './engrave.js';

// Preserve unchanged SVG subtrees, including their hit targets.
export function patchPages(host: Element, previousPages: EngravedPage[], next: EngravedPage[]) {
  let changed = false;
  function trim(parent: Element, length: number) {
    while (parent.children.length > length) {
      parent.lastElementChild!.remove();
      changed = true;
    }
  }
  function replace(parent: Element, index: number, markup: string) {
    const previous = parent.children[index];
    if (previous) previous.insertAdjacentHTML('afterend', markup);
    else parent.insertAdjacentHTML('beforeend', markup);
    previous?.remove();
    changed = true;
  }
  trim(host, next.length);
  next.forEach((page, index) => {
    const oldPage = previousPages[index];
    if (page === oldPage && host.children[index]) return;
    const rows = host.children[index]?.querySelector('.score-systems');
    if (!rows || page.before !== oldPage?.before || page.after !== oldPage.after) {
      replace(host, index, page.before + page.systems.join('') + page.after);
      return;
    }
    trim(rows, page.systems.length);
    page.systems.forEach((row, i) => {
      if (row !== oldPage.systems[i]) replace(rows, i, row);
    });
  });
  return changed;
}
