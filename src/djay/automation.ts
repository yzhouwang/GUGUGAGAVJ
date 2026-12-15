import { create } from 'zustand';
import type { DeckId } from '../types/vj';
import { useVJStore } from '../store/useVJStore';
import { videoRegistry } from '../engine/videoRegistry';
import { trackSenseManager } from '../engine/TrackSenseManager';
import { clocks } from './clock';
import { emptyFrame, ids, mixPair, songKey, transport, type DjayFrame } from './model';
import { choices, type Mapping, type Preferences, type VideoChoice } from './select';

const STORAGE = 'djay-osc-v1';
const defaults: Preferences = { port: 10000, online: true, songs: {}, fallback: '' };
function readPrefs(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) || '{}');
    return { ...defaults, ...saved };
  } catch { return defaults; }
}

interface Slot {
  key: string;
  revision: number;
  stage: 'idle' | 'pending' | 'loading' | 'ready' | 'fallback' | 'miss' | 'manual';
  source?: string;
  initialSource?: string;
  choice?: VideoChoice;
  label?: string;
  retried?: boolean;
  retryAt?: number;
  lastSeek: number;
  started: number;
}
function idle(): Slot {
  return { key: '', revision: 0, stage: 'idle', lastSeek: -Infinity, started: 0 };
}
function emptySlots() { return { A: idle(), B: idle(), C: idle(), D: idle() }; }

interface Status {
  prefs: Preferences;
  status: 'off' | 'starting' | 'waiting' | 'live' | 'lost' | 'error';
  error: string;
  frame: DjayFrame;
  slots: Record<DeckId, Slot>;
}
export const useDjay = create<Status>(() => ({
  prefs: readPrefs(), status: 'off', error: '', frame: emptyFrame(), slots: emptySlots(),
}));

let slots = emptySlots();
let frame = emptyFrame();
let lastSignal = 0;
let lastRender = 0;
let unsubscribe: (() => void) | undefined;
let timer: number | undefined;
let previousBeat = '';
const active = (id: DeckId, slot: Slot) =>
  slots[id] === slot && !!unsubscribe && songKey(frame.decks[id]) === slot.key &&
  frame.decks[id].revision === slot.revision && performance.now() - lastSignal < 3000;

function publish() {
  useDjay.setState({ frame, slots: { ...slots } });
  lastRender = performance.now();
}

export function settings(change: Partial<Preferences>) {
  const prefs = { ...useDjay.getState().prefs, ...change };
  localStorage.setItem(STORAGE, JSON.stringify(prefs));
  useDjay.setState({ prefs });
  if (change.songs || change.port !== undefined) return;
  for (const id of ids) {
    const slot = slots[id];
    if (slot.stage === 'miss' || slot.stage === 'fallback' ||
        (change.online === false && slot.stage === 'loading')) retry(id);
  }
}

export function mapSong(key: string, change: Partial<Mapping> | null, reload = true) {
  if (!key) return;
  const songs = { ...useDjay.getState().prefs.songs };
  if (change) songs[key] = { ...(songs[key] ?? { offset: 0 }), ...change };
  else delete songs[key];
  settings({ songs });
  if (reload) for (const id of ids) if (slots[id].key === key) retry(id);
}

export function retry(id: DeckId) {
  slots[id] = idle();
  publish();
}

function sync(id: DeckId, slot: Slot, now: number) {
  const store = useVJStore.getState();
  const video = store.decks[id];
  if (!video.djay || video.sourceUrl !== slot.source) {
    slot.stage = 'manual';
    return;
  }
  const offset = useDjay.getState().prefs.songs[slot.key]?.offset || 0;
  const { target, rate, playing } = transport(frame.decks[id], offset, video.duration);
  if (video.isPlaying !== playing || Math.abs(video.playbackRate - rate) > 0.001) {
    store.updateDeck(id, { isPlaying: playing, playbackRate: rate });
  }
  const clock = clocks.get(id);
  const remux = video.needsRemux || video.sourceUrl.includes('/mux?');
  if (!clock || clock.source !== slot.source || target === null || clock.busy()) return;
  // Avoid repeatedly restarting an FFmpeg mux while it catches up after a seek.
  if (now - slot.lastSeek < (remux ? 4000 : 300)) return;
  if (Math.abs(clock.time() - target) > (remux ? 2 : playing ? 0.32 : 0.07)) {
    clock.seek(target);
    slot.lastSeek = now;
  }
}

async function waitForPicture(id: DeckId, slot: Slot) {
  const deadline = performance.now() + 12000;
  while (active(id, slot) && performance.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 60));
    if (clocks.get(id)?.source !== slot.source) continue;
    if (videoRegistry.get(id)?.error) break;
    if (videoRegistry.hasReadyFrame(id)) return true;
  }
  return false;
}

async function load(id: DeckId, slot: Slot) {
  const api = window.luminaAPI!;
  const song = frame.decks[id];
  const { songs, online, fallback } = useDjay.getState().prefs;
  const mapping = songs[slot.key];
  slot.stage = 'loading';
  publish();
  const before = useVJStore.getState().decks[id].sourceUrl;
  slot.initialSource = before;
  const owned = () => {
    const deck = useVJStore.getState().decks[id];
    return deck.sourceUrl === (slot.source ?? before) && (!slot.source || deck.djay);
  };
  try {
    for await (const choice of choices(api, song, mapping, online, fallback)) {
      if (!active(id, slot) || !owned()) break;
      try {
        const media = choice.file
          ? await api.registerLocalVideo(choice.file)
          : await api.resolveStreamUrl(choice.url!, true);
        if (!active(id, slot) || !owned()) break;
        const local = 'fileName' in media;
        slot.choice = choice;
        slot.label = local ? media.fileName : media.title;
        slot.source = media.streamUrl;
        slot.lastSeek = -Infinity;
        const duration = local ? 0 : media.duration || 0;
        const current = frame.decks[id];
        useVJStore.getState().setDeckSource(id, local ? 'local' : media.provider,
          slot.label, media.streamUrl, {
            needsRemux: local && media.needsRemux,
            isHls: !local && media.isHls,
            duration,
            nowPlayingMeta: { title: current.title, artist: current.artist },
            djay: transport(current, mapping?.offset ?? 0, duration),
          });
        const ready = await waitForPicture(id, slot);
        if (!active(id, slot) || !owned()) break;
        if (!ready) continue;
        slot.stage = choice.fallback ? 'fallback' : 'ready';
        if (choice.fallback && online && !slot.retried) slot.retryAt = performance.now() + 8000;
        sync(id, slot, performance.now());
        publish();
        return;
      } catch {
        if (!active(id, slot) || !owned()) break;
      }
    }
  } catch {
    // Search worker failures should never stop the other decks.
  }
  if (active(id, slot)) {
    slot.stage = owned() ? 'miss' : 'manual';
    if (slot.stage === 'miss' && online && !slot.retried) slot.retryAt = performance.now() + 8000;
    publish();
  }
}

function follow(now: number) {
  const ready: DeckId[] = [];
  for (const id of ids) {
    const song = frame.decks[id];
    const key = songKey(song);
    let slot = slots[id];
    if (slot.key !== key || slot.revision !== song.revision) {
      if (!key && slot.source === useVJStore.getState().decks[id].sourceUrl) {
        useVJStore.getState().updateDeck(id, { isPlaying: false });
      }
      slot = slots[id] = { ...idle(), key, revision: song.revision, started: now,
        stage: key ? 'pending' : 'idle' };
    }
    if (slot.retryAt && now >= slot.retryAt) {
      // One bounded retry for a transient provider failure. Stop if the user
      // manually replaced this deck while a fallback was playing.
      slot.retryAt = undefined;
      if ((slot.source ?? slot.initialSource) === useVJStore.getState().decks[id].sourceUrl) {
        slot = slots[id] = { ...idle(), key, revision: song.revision, started: now,
          stage: 'pending', retried: true };
      }
    }
    // Wait for the separate title / artist / album messages before searching.
    if (slot.stage === 'pending' && now - slot.started >= 350) void load(id, slot);
    if (slot.stage !== 'ready' && slot.stage !== 'fallback') continue;
    sync(id, slot, now);
    if (slot.source === useVJStore.getState().decks[id].sourceUrl && videoRegistry.hasReadyFrame(id)) {
      ready.push(id);
    }
  }
  const mix = mixPair(frame, ready);
  if (!mix) return; // Hold the last picture instead of fading into an empty deck.
  const store = useVJStore.getState();
  const master = store.master;
  if (master.crossfaderLeft !== mix.left || master.crossfaderRight !== mix.right) {
    store.setCrossfaderDecks(mix.left, mix.right);
  }
  if (Math.abs(master.crossfader - mix.value) > 0.0001 || master.layoutMode !== 'mix' || master.outputSource !== 'PGM') {
    store.setCrossfader(mix.value);
  }
  const lead = mix.value > 0.5 ? mix.right : mix.left;
  const { beat, bpm } = frame.decks[lead];
  const beatKey = lead + beat;
  if (beat > 0 && previousBeat !== beatKey) trackSenseManager.djayBeat(beat, bpm);
  previousBeat = beatKey;
}

export function stopDjay(error = '') {
  unsubscribe?.();
  unsubscribe = undefined;
  window.clearInterval(timer);
  slots = emptySlots();
  frame = emptyFrame();
  previousBeat = '';
  lastSignal = 0;
  useDjay.setState({ status: error ? 'error' : 'off', error, slots, frame });
  void window.luminaAPI?.listenDjay(null);
}

export async function startDjay() {
  const api = window.luminaAPI;
  if (!api || unsubscribe) return;
  useDjay.setState({ status: 'starting', error: '' });
  unsubscribe = api.onDjayFrame(next => {
    if (!next) return stopDjay('OSC socket closed');
    frame = next;
    lastSignal = performance.now();
  });
  try {
    await api.listenDjay(useDjay.getState().prefs.port);
  } catch (err) {
    stopDjay(String(err));
    return;
  }
  useDjay.setState({ status: 'waiting' });
  timer = window.setInterval(() => {
    const now = performance.now();
    if (!lastSignal) return;
    if (now - lastSignal > 3000) {
      if (useDjay.getState().status !== 'lost') {
        // Invalidate in-flight lookups. Already playing clips keep looping.
        for (const id of ids) {
          if (['pending', 'loading'].includes(slots[id].stage)) slots[id] = idle();
        }
        useDjay.setState({ status: 'lost', slots: { ...slots } });
      }
      return;
    }
    if (useDjay.getState().status !== 'live') useDjay.setState({ status: 'live' });
    follow(now);
    if (now - lastRender > 180) publish();
  }, 33);
}
