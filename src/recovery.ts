import type { Score } from './score.js';

export type RecoveryDocument = {
  id: string; master: Score; revision: number; baseline?: string;
  fileLabel?: string; partOrder: string[];
};
export type Workspace = { savedAt?: number; active: string; part: string; items: Pick<RecoveryDocument, 'id' | 'fileLabel' | 'partOrder'>[] };
const prefix = 'shupu-recovery-score-v2:';
export const workspaceStore = 'shupu-documents-v2';

const snapshots = new WeakMap<RecoveryDocument, { revision: number; score: Score; json: string }>();
export function scoreJSON(doc: RecoveryDocument) {
  const saved = snapshots.get(doc);
  if (saved?.revision === doc.revision && saved.score === doc.master) return saved.json;
  const json = JSON.stringify(doc.master);
  snapshots.set(doc, { revision: doc.revision, score: doc.master, json });
  return json;
}

export function readWorkspace(storage: Storage,failed?:(name:string,reason:string,raw?:string)=>void) {
  const raw = storage.getItem(workspaceStore);
  if (!raw) return JSON.parse(storage.getItem('shupu-documents-v1') ?? storage.getItem('choral-jianpu-documents-v1') ?? 'null');
  const index: Workspace = JSON.parse(raw);
  return { ...index, items: index.items.flatMap(item => {
    let payload:string|null=null;
    try {
      payload = storage.getItem(prefix + item.id);
      if (!payload) throw Error('工程内容缺失');
      const { master, dirty } = JSON.parse(payload);
      return [{ ...item, master, dirty }];
    } catch(e) { failed?.(item.fileLabel||item.id,String(e),payload??undefined);return []; }
  }) };
}

export function saveWorkspace(storage: Storage, documents: RecoveryDocument[], active: string, part: string, savedAt?: number) {
  const index: Workspace = { savedAt, active, part, items: documents.map(({id, fileLabel, partOrder}) => ({ id, fileLabel, partOrder })) };
  const manifest = JSON.stringify(index);
  const previous = storage.getItem(workspaceStore);
  const retained = new Set<string>();
  try {
    const old: Workspace | null = previous && JSON.parse(previous);
    for (const item of old?.items ?? []) retained.add(item.id);
  } catch { /* Replace a damaged index without deleting unrelated entries. */ }

  // A document and its dirty flag are a single atomic storage entry. Publish
  // new tabs only after their payloads exist, then reclaim closed tabs.
  const created: string[] = [];
  try {
    for (const doc of documents) {
      const key = prefix + doc.id;
      const json = scoreJSON(doc);
      const payload = '{"dirty":' + (doc.baseline !== json) + ',"master":' + json + '}';
      if (storage.getItem(key) !== payload) {
        storage.setItem(key, payload);
        if (!retained.has(doc.id)) created.push(key);
      }
    }
    if (manifest !== previous) storage.setItem(workspaceStore, manifest);
  } catch (error) {
    for (const key of created) storage.removeItem(key);
    throw error;
  }
  for (const id of retained) if (!documents.some(doc => doc.id === id)) storage.removeItem(prefix + id);
}
