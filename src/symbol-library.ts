import { validDefinition, type SymbolDefinition } from './custom-symbols.js';

export interface PackedSymbol {
  library: string;
  favorite: boolean;
  definition: SymbolDefinition;
  partitions?: string[];
}

export interface SymbolListing {
  id: string;
  library: string;
  favorite: boolean;
  name: string;
  search: string;
}

export interface SymbolPartition {
  id: string;
  name: string;
  symbols: string[];
}
export const PERSONAL_PARTITION = 'personal';
export const personalPartition = (): SymbolPartition => ({ id: PERSONAL_PARTITION, name: '个人符号', symbols: [] });

export function partitionNamed(partitions: SymbolPartition[], name: string) {
  const found = partitions.find(partition => partition.name === name);
  if (found) return found;
  const partition = { id: 'partition:' + name, name, symbols: [] };
  // Names can change, so a previously used ID may still be present.
  while (partitions.some(item => item.id === partition.id)) partition.id += ':';
  partitions.push(partition);
  return partition;
}

function assignPartition(partitions: SymbolPartition[], id: string, library: string, names?: string[]) {
  for (const name of names?.length ? new Set(names) : [library || personalPartition().name]) {
    const symbols = partitionNamed(partitions, name).symbols;
    if (!symbols.includes(id)) symbols.push(id);
  }
}

export function mergeSymbolPartitions(partitions: SymbolPartition[], sourceId: string, targetId: string) {
  const source = partitions.find(partition => partition.id === sourceId);
  const target = partitions.find(partition => partition.id === targetId);
  if (!source || !target || source === target || source.id === PERSONAL_PARTITION) return;
  target.symbols = [...new Set([...target.symbols, ...source.symbols])];
  partitions.splice(partitions.indexOf(source), 1);
}

export function partitionDeletion(partitions: SymbolPartition[], source: SymbolPartition) {
  const shared = new Set(partitions.filter(partition => partition !== source).flatMap(partition => partition.symbols));
  return source.symbols.filter(id => !shared.has(id));
}

export function unpackSymbols(value: unknown, legacyLibrary: string): PackedSymbol[] {
  const pack = value as { format?: unknown; version?: unknown; symbols?: unknown };
  if (pack?.format !== 'shupu-symbols' || !Array.isArray(pack.symbols) || (pack.version !== 1 && pack.version !== 2))
    throw Error('请选择数谱导出的符号包（.shupusymbols），或从 SVG 文件导入。');
  return pack.symbols.map((entry, index) => {
    const item = pack.version === 1 ? { library: legacyLibrary, favorite: false, definition: entry } : entry;
    if (!item || typeof item.library !== 'string' || item.library.length > 80 ||
        typeof item.favorite !== 'boolean' || !validDefinition(item.definition) ||
        item.partitions !== undefined && (!Array.isArray(item.partitions) ||
          !item.partitions.every((name: unknown) => typeof name === 'string' && !!name.trim() && name.length <= 80)))
      throw Error(`符号包第 ${index + 1} 项的内容无效。`);
    return { library: item.library.trim(), favorite: item.favorite, definition: item.definition,
      partitions: item.partitions?.map((name: string) => name.trim()) };
  });
}

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? Error('符号库写入已中止。'));
  });
}

function writeSymbol(transaction: IDBTransaction, id: string, entry: PackedSymbol) {
  const { library, favorite, definition } = entry;
  transaction.objectStore('catalog').put({ id, library, favorite, name: definition.name, search: definition.search });
  transaction.objectStore('drawings').put(definition, id);
}

export async function openSymbolLibrary(legacy: () => SymbolDefinition[]) {
  if (!globalThis.indexedDB) throw Error('此浏览器无法使用本地符号库。');
  const request = indexedDB.open('shupu-symbol-library', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('settings');
    request.result.createObjectStore('catalog', { keyPath: 'id' });
    request.result.createObjectStore('drawings');
  };
  const db = await resultOf(request);
  db.onversionchange = () => db.close();
  const migration = db.transaction(['settings', 'catalog', 'drawings'], 'readwrite');
  const settings = migration.objectStore('settings');
  const migrated = settings.get('legacy-imported');
  migrated.onsuccess = () => {
    if (migrated.result) return;
    legacy().forEach((definition, index) => writeSymbol(migration, 'legacy-' + index, { library: '', favorite: false, definition }));
    settings.put(true, 'legacy-imported');
  };
  await completed(migration);
  const setup = db.transaction(['settings', 'catalog'], 'readwrite');
  const setupDone = completed(setup);
  const saved = setup.objectStore('settings').get('partitions');
  saved.onsuccess = () => {
    if (saved.result) return;
    const catalog = setup.objectStore('catalog').getAll();
    catalog.onsuccess = () => {
      const partitions = [personalPartition()];
      for (const entry of catalog.result as SymbolListing[]) assignPartition(partitions, entry.id, entry.library);
      setup.objectStore('settings').put(partitions, 'partitions');
    };
  };
  await setupDone;
  function updatePartitions(transaction: IDBTransaction, edit: (partitions: SymbolPartition[]) => void) {
    const store = transaction.objectStore('settings');
    const request = store.get('partitions');
    request.onsuccess = () => {
      const partitions: SymbolPartition[] = request.result;
      try {
        edit(partitions);
        store.put(partitions, 'partitions');
      } catch { transaction.abort(); }
    };
  }
  function removeSymbols(transaction: IDBTransaction, ids: string[]) {
    for (const id of ids) {
      transaction.objectStore('catalog').delete(id);
      transaction.objectStore('drawings').delete(id);
    }
  }
  return {
    database: db,
    list: () => resultOf<SymbolListing[]>(db.transaction('catalog').objectStore('catalog').getAll()),
    partitions: () => resultOf<SymbolPartition[]>(db.transaction('settings').objectStore('settings').get('partitions')),
    get: (id: string) => resultOf<SymbolDefinition | undefined>(db.transaction('drawings').objectStore('drawings').get(id)),
    getMany(ids: string[]) {
      const drawings = db.transaction('drawings').objectStore('drawings');
      return Promise.all(ids.map(id => resultOf<SymbolDefinition | undefined>(drawings.get(id))));
    },
    save(entries: (PackedSymbol & { id: string })[], addToPartitions = false, partitionNames:string[] = [], stars:string[] = []) {
      const transaction = db.transaction(['catalog', 'drawings', 'settings'], 'readwrite');
      const done = completed(transaction);
      for (const entry of entries) writeSymbol(transaction, entry.id, entry);
      for(const id of stars){
        const catalog=transaction.objectStore('catalog'),q=catalog.get(id);
        q.onsuccess=()=>{if(q.result)catalog.put({...q.result,favorite:true});};
      }
      if (addToPartitions) updatePartitions(transaction, partitions => {
        for(const name of partitionNames)partitionNamed(partitions,name);
        for (const entry of entries) assignPartition(partitions, entry.id, entry.library, entry.partitions);
      });
      return done;
    },
    favorite(entry: SymbolListing, favorite: boolean) {
      const transaction = db.transaction('catalog', 'readwrite');
      const done = completed(transaction);
      const catalog = transaction.objectStore('catalog');
      const fresh = catalog.get(entry.id);
      fresh.onsuccess = () => { if (fresh.result) catalog.put({ ...fresh.result, favorite }); };
      return done;
    },
    editPartitions(edit: (partitions: SymbolPartition[]) => string[] | void) {
      const transaction = db.transaction(['catalog', 'drawings', 'settings'], 'readwrite');
      const done = completed(transaction);
      updatePartitions(transaction, partitions => {
        const removed = edit(partitions);
        if (!removed?.length) return;
        const ids = new Set(removed);
        for (const partition of partitions) partition.symbols = partition.symbols.filter(id => !ids.has(id));
        removeSymbols(transaction, removed);
      });
      return done;
    }
  };
}
