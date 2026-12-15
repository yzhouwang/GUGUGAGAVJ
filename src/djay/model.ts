import type { DeckId } from '../types/vj';

export const ids: DeckId[] = ['A', 'B', 'C', 'D'];

export function emptyDeck() {
  return {
    title: '', artist: '', album: '', playing: false, time: null as number | null,
    bpm: 0, baseBpm: 0, beat: 0, line: 1, revision: 0,
  };
}
export type DjayDeck = ReturnType<typeof emptyDeck>;
export interface DjayFrame { decks: Record<DeckId, DjayDeck>; crossfader: number }

export function emptyFrame(): DjayFrame {
  return {
    decks: { A: emptyDeck(), B: emptyDeck(), C: emptyDeck(), D: emptyDeck() },
    crossfader: 0.5,
  };
}

export function songKey({ title, artist }: Pick<DjayDeck, 'title' | 'artist'>): string {
  const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  return title.trim() ? JSON.stringify([normalize(title), normalize(artist)]) : '';
}

// djay's default left/right assignments. Resolve a four-channel mix to the
// two strongest running, ready videos the existing WebGL transition can blend.
export function mixPair(frame: DjayFrame, ready: DeckId[]) {
  const weight = (id: DeckId) => {
    const side = id === 'A' || id === 'C' ? 1 - frame.crossfader : frame.crossfader;
    return frame.decks[id].line * side;
  };
  const active = ready.filter(id => frame.decks[id].playing && weight(id) > 0.0001)
    .sort((a, b) => weight(b) - weight(a)).slice(0, 2).sort();
  if (!active.length) return null;
  const [left, right] = active;
  if (!right) {
    const other: DeckId = ({ A: 'B', B: 'A', C: 'D', D: 'C' } as const)[left];
    return left < other ? { left, right: other, value: 0 } : { left: other, right: left, value: 1 };
  }
  return { left, right, value: weight(right) / (weight(left) + weight(right)) };
}

export function transport(deck: DjayDeck, offset: number, duration: number) {
  const raw = deck.time === null ? null : deck.time + offset;
  const seconds = raw === null ? null : Math.max(0, raw);
  return {
    playing: deck.playing && (raw === null || raw >= 0),
    rate: deck.bpm && deck.baseBpm ? Math.max(0.5, Math.min(2, deck.bpm / deck.baseBpm)) : 1,
    target: seconds !== null && duration > 0 ? seconds % duration : seconds,
  };
}
