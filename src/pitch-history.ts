import type { Note, Score } from './score.js';

// For pitch-only commands, time, order, identifiers and all other score data
// stay unchanged. The first visit captures the whole chord including graces.
export class PitchHistory {
  readonly notes = new Map<string, Note>();

  capture(note: Note) {
    if (!this.notes.has(note.id)) this.notes.set(note.id, structuredClone(note));
  }

  restore(score: Score) {
    const inverse = new PitchHistory();
    const notes = score.notes.map(note => {
      const saved = this.notes.get(note.id);
      if (!saved) return note;
      inverse.notes.set(note.id, note);
      return saved;
    });
    if (inverse.notes.size !== this.notes.size) throw Error('无法还原音高，音符已改变。');
    score.notes = notes;
    return inverse;
  }

  toJSON() { return [...this.notes.values()]; }
}
