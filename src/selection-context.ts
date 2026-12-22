import type { ElementSelection } from './elements.js';
import type { Token } from './notation.js';

// A read pass ends before any command runs. Changing a score, moving the
// cursor, undoing, or switching tabs never needs to invalidate this cache.
let pass: Map<unknown, unknown> | undefined;
export function readSelection<T>(read: () => T): T {
  if (pass) return read();
  pass = new Map();
  try { return read(); } finally { pass = undefined; }
}

export function oncePerRead<T>(compute: () => T): () => T {
  return () => {
    if (!pass) return compute();
    if (!pass.has(compute)) pass.set(compute, compute());
    return pass.get(compute) as T;
  };
}

export function groupPicks(picks: ElementSelection[], typeOf: (pick: ElementSelection) => string) {
  const counts = new Map<string, number>();
  const classified = picks.map(pick => {
    const type = typeOf(pick);
    counts.set(type, (counts.get(type) ?? 0) + 1);
    return type;
  });
  return {
    counts,
    filter(types: Set<string>) {
      return types.has('*') ? picks : picks.filter((_, i) => types.has(classified[i]));
    }
  };
}

// Index one immutable notation result. A rest can have many fragments with the
// same id, so neither the note id nor the tick alone identifies a token.
export function indexTokens(lanes: Map<string, Token[]>) {
  const byId = new Map<string, Map<number, Token>>();
  const byLane = new Map<string, Map<number, Token>>();
  const previous = new Map<Token, Token>();
  for (const tokens of lanes.values()) for (const [index, token] of tokens.entries()) {
    const {id,lane} = token.note;
    const fragments = byId.get(id) ?? new Map<number, Token>();
    fragments.set(token.at, token);
    byId.set(id, fragments);
    const positions = byLane.get(lane) ?? new Map<number, Token>();
    positions.set(token.at, token);
    byLane.set(lane, positions);
    if (index) previous.set(token, tokens[index - 1]);
  }
  return {byId, byLane, previous};
}
