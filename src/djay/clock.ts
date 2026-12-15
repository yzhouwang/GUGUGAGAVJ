import type { DeckId } from '../types/vj';

// Reuse each panel's native, remux and cache-aware seek paths. Keep the OSC
// clock out of React state so a time update doesn't rerender every deck.
interface Clock {
  source: string;
  time: () => number;
  busy: () => boolean;
  seek: (seconds: number) => void;
}
export const clocks = new Map<DeckId, Clock>();
