import {tutorialScore} from './score-review.js';
import { checkScoreSize, reanchorRests, openScore, uid, type Score, type Cursor } from './score.js';
import { editablePart, ensurePartAnchors, mergePartEdit } from './linked-parts.js';
import type { ElementSelection } from './elements.js';
import type { MixChannel } from './playback.js';
import { exampleScore } from './sample.js';
import { takeWorkspace,recoveryIssues } from './workspace-store.js';
import { scoreJSON } from './recovery.js';

export type SignatureFocus = { index: number; kind: 'key' | 'meter' };
function initialScore() {
  try {
    const recovery = localStorage.getItem('shupu-autorecovery-v1') ?? localStorage.getItem('choral-jianpu-autorecovery-v1');
    if (recovery) return openScore(recovery);
  } catch {}
  return undefined;
}
type ScoreView = { cursor: Cursor; pick: ElementSelection | null; picks: ElementSelection[] | null; anchor: Cursor | null; tip: Cursor | null;
  signature: SignatureFocus | null; view?:string; zoom: number | 'fit'; scrollTop: number; scrollLeft: number; unfocused: boolean; revision: number };
export type DocumentState<Checkpoint> = {
  id: string; master: Score; baseline?: string; fileLabel?: string; saveKey?: string; partOrder: string[];
  views: Map<string, ScoreView>; undo: Checkpoint[]; redo: Checkpoint[]; mix: Map<string, MixChannel>; revision: number;
};

export function documentSession<Checkpoint>() {
  type ScoreDocument = DocumentState<Checkpoint>;
  function makeDocument(master: Score, persisted = false, fileLabel?: string): ScoreDocument {
    if (master.linkedParts?.length) ensurePartAnchors(master);
    return { id: uid(), master, baseline: persisted ? JSON.stringify(master) : undefined, fileLabel,
      partOrder: [], views: new Map(), undo: [], redo: [], mix: new Map(master.lanes.flatMap(l=>l.mix?[[l.id,{...l.mix}] as const]:[])), revision: 0 };
  }
  function restoreDocuments(preferences: {startup: string; recover: boolean}): { items: ScoreDocument[]; active?: ScoreDocument; part?: string } {
    let recovered;
    try { recovered = takeWorkspace(preferences.recover && preferences.startup === 'restore'); } catch {}
    if (preferences.startup === 'blank') return { items: [] };
    if (preferences.startup === 'sample' || !preferences.recover) {
      const active = makeDocument(tutorialScore(), true);
      return { items: [active,makeDocument(exampleScore(),true)], active };
    }
    try {

      if (Array.isArray(recovered?.items)) {
        const items: ScoreDocument[] = recovered.items.flatMap((item: { id: string; master: Score; dirty: boolean; fileLabel?: string; partOrder?: string[] }) => {
          try {
            const doc = makeDocument(openScore(JSON.stringify(item.master)), !item.dirty, item.fileLabel);
            doc.id = item.id;
            doc.partOrder = item.partOrder?.filter(id => doc.master.linkedParts?.some(part => part.id === id)) ?? [];
            return [doc];
          } catch(e) { recoveryIssues.push({name:item.fileLabel||item.master?.title||item.id,reason:String(e),raw:JSON.stringify(item.master)});return []; }
        });
        const active = items.find(item => item.id === recovered.active) ?? items[0];
        return { items, active, part: active?.partOrder.includes(recovered.part) ? recovered.part : undefined };
      }
    } catch {}
    const saved=initialScore();
    const active = makeDocument(saved??tutorialScore(), true);
    return { items:saved?[active]:[active,makeDocument(exampleScore(),true)],active };
  }
  function dirtyDocument(doc: ScoreDocument) { return doc.baseline === undefined || doc.baseline !== scoreJSON(doc); }
  function documentScore(doc: ScoreDocument, part = '') {
    const linked = doc.master.linkedParts?.find(item => item.id === part);
    return linked ? editablePart(doc.master, linked) : doc.master;
  }
  function persistEdit(activeDocument: ScoreDocument, activePart: string, score: Score, documents: ScoreDocument[], pitchOnly = false) {
    // A new or removed note can change the start of a later implicit rest.
    checkScoreSize(score.measures.length, score.lanes.filter(l => !l.parent).length, score.notes.length);
    if (!pitchOnly) reanchorRests(score);
    if (activePart) activeDocument.master = mergePartEdit(activeDocument.master, activePart, score);
    else {
      if (score.linkedParts?.length) ensurePartAnchors(score);
      activeDocument.master = score;
    }
    if (!documents.includes(activeDocument)) documents.push(activeDocument);
    activeDocument.revision++;
  }
  return {makeDocument, restoreDocuments, dirtyDocument, documentScore, persistEdit};
}
