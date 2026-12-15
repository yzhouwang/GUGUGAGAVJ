import { useSyncExternalStore } from 'react';
import type {
  ProLinkBeatEvent,
  ProLinkConnectOptions,
  ProLinkDeckState,
  ProLinkInterfaceInfo,
  ProLinkSimAction,
  ProLinkSnapshot,
  ProLinkTrackLoadedEvent,
} from '../../electron/preload';
import { useVJStore } from '../store/useVJStore';
import type { DeckId } from '../types/vj';
import { audioEngine } from './audioEngine';

export type TrackSenseSource = 'prolink' | 'shazam' | 'idle';

export interface NowPlayingTrackInfo {
  title: string;
  artist: string;
  album: string;
  artworkDataUrl: string | null;
  bpm: number;
  deviceId: number | null;
  deckId?: DeckId | null;
  mixerShare?: number;
  source: 'prolink' | 'deck' | 'shazam';
  updatedAt: number;
}

export interface NextCueTrackInfo {
  deviceId: number;
  deviceName: string;
  title: string;
  artist: string;
  album: string;
  artworkDataUrl: string | null;
  bpm: number;
}

export interface TrackSensePreferences {
  showNowPlaying: boolean;
  nowPlayingX: number; // 0..95 (% from left of 16:9 canvas)
  nowPlayingY: number; // 0..90 (% from top of 16:9 canvas)
  nowPlayingScale: number; // 0.5..2.0
  nowPlayingOpacity: number; // 0.05..1.0 (default 0.50 = 50% frosted glass)
  nowPlayingGlassTone: 'auto' | 'light' | 'dark';
  autoCrossfadeOnAir: boolean;
  beatSyncEnabled: boolean;
  beatSyncZoom: boolean;
  beatSyncRgb: boolean;
  beatSyncStrobe: boolean;
  beatSyncIntensity: number; // 0..1
  preferredInterface: string;
  vcdjSetting: number | 'auto';
  passiveMode: boolean;
}

export interface TrackSenseState {
  prolink: ProLinkSnapshot;
  interfaces: ProLinkInterfaceInfo[];
  activeSource: TrackSenseSource;
  shazamAutoPaused: boolean;
  nowPlaying: NowPlayingTrackInfo | null;
  nextCue: NextCueTrackInfo | null;
  pendingOnAirTitle: string | null;
  liveBpm: number;
  beatInMeasure: number;
  beatPulseSeq: number;
  beatSource: 'prolink' | 'djay' | 'audio' | 'none';
  prefs: TrackSensePreferences;
}

export const PROLINK_SYNC_CHANNEL = 'gugugaga-prolink-sync-v1';

export type ProLinkSyncMessage =
  | { type: 'request-sync' }
  | {
      type: 'sync-state';
      nowPlaying: NowPlayingTrackInfo | null;
      showNowPlaying: boolean;
      nowPlayingX: number;
      nowPlayingY: number;
      nowPlayingScale: number;
      nowPlayingOpacity: number;
      nowPlayingGlassTone: 'auto' | 'light' | 'dark';
      resolvedGlassTheme: 'light' | 'dark';
      blackout: boolean;
      activeSource: TrackSenseSource;
      shazamAutoPaused: boolean;
      prolinkStatus: ProLinkSnapshot['status'];
      onAirDeck: ProLinkDeckState | null;
      nextCue: NextCueTrackInfo | null;
      liveBpm: number;
    }
  | {
      type: 'shazam-track';
      track: {
        title: string;
        artist: string;
        album?: string;
        coverArt?: string;
      };
    };

const PREFS_STORAGE_KEY = 'gugugaga-prolink-prefs-v1';
const NOW_PLAYING_ON_AIR_DEBOUNCE_MS = 600;
const CDJ_TO_VJ_DECK: Record<number, DeckId> = {
  1: 'A',
  2: 'B',
  3: 'C',
  4: 'D',
};

const DEFAULT_PREFS: TrackSensePreferences = {
  showNowPlaying: true,
  nowPlayingX: 3.0,
  nowPlayingY: 75.0,
  nowPlayingScale: 1.0,
  nowPlayingOpacity: 0.5,
  nowPlayingGlassTone: 'auto',
  autoCrossfadeOnAir: false,
  beatSyncEnabled: false,
  beatSyncZoom: false,
  beatSyncRgb: false,
  beatSyncStrobe: false,
  beatSyncIntensity: 0.5,
  preferredInterface: '',
  vcdjSetting: 'auto',
  passiveMode: false,
};

const EMPTY_PROLINK_SNAPSHOT: ProLinkSnapshot = {
  status: 'offline',
  error: null,
  selectedInterface: null,
  selectedIp: null,
  vcdjId: 5,
  vcdjSetting: 'auto',
  passiveMode: false,
  devices: [],
  decks: {},
  masterBpm: 0,
  onAirDeviceId: null,
  nextCueDeviceId: null,
  simulatorActive: false,
};

function loadPreferences(): TrackSensePreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<TrackSensePreferences> & {
      beatSyncMigratedV2?: boolean;
    };
    const migratedOff = !parsed.beatSyncMigratedV2;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      beatSyncEnabled: migratedOff ? false : Boolean(parsed.beatSyncEnabled),
      beatSyncZoom: migratedOff ? false : Boolean(parsed.beatSyncZoom),
      beatSyncRgb: migratedOff ? false : Boolean(parsed.beatSyncRgb),
      nowPlayingX:
        typeof parsed.nowPlayingX === 'number'
          ? Math.max(0, Math.min(92, parsed.nowPlayingX))
          : DEFAULT_PREFS.nowPlayingX,
      nowPlayingY:
        typeof parsed.nowPlayingY === 'number'
          ? Math.max(0, Math.min(88, parsed.nowPlayingY))
          : DEFAULT_PREFS.nowPlayingY,
      nowPlayingScale:
        typeof parsed.nowPlayingScale === 'number'
          ? Math.max(0.5, Math.min(2.0, parsed.nowPlayingScale))
          : DEFAULT_PREFS.nowPlayingScale,
      nowPlayingOpacity:
        typeof parsed.nowPlayingOpacity === 'number'
          ? Math.max(0, Math.min(1.0, parsed.nowPlayingOpacity))
          : DEFAULT_PREFS.nowPlayingOpacity,
      nowPlayingGlassTone:
        parsed.nowPlayingGlassTone === 'light' ||
        parsed.nowPlayingGlassTone === 'dark' ||
        parsed.nowPlayingGlassTone === 'auto'
          ? parsed.nowPlayingGlassTone
          : DEFAULT_PREFS.nowPlayingGlassTone,
      beatSyncIntensity:
        typeof parsed.beatSyncIntensity === 'number'
          ? Math.max(0, Math.min(1, parsed.beatSyncIntensity))
          : DEFAULT_PREFS.beatSyncIntensity,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePreferences(prefs: TrackSensePreferences): void {
  try {
    window.localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({ ...prefs, beatSyncMigratedV2: true })
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Dual-Mode Track Sense Priority Engine & Beat-Sync Visual Conductor.
 *
 * Priority 1: Pioneer DJ / AlphaTheta Pro DJ Link LAN direct telemetry.
 *   - When any CDJ is On-Air & playing, automatically takes over Now Playing,
 *     live Beat Grid clock, and pauses Shazam background polling.
 *   - Enforces a 3-second continuous On-Air debounce before pushing Now Playing
 *     to Master PGM & External Projector screens.
 * Priority 2: Shazam Anisong + Web Audio low-band onset BPM fallback.
 *   - Automatically resumes when Ethernet is unplugged or no CDJ is On-Air.
 */
class TrackSenseManager {
  private state: TrackSenseState = {
    prolink: { ...EMPTY_PROLINK_SNAPSHOT },
    interfaces: [],
    activeSource: 'idle',
    shazamAutoPaused: false,
    nowPlaying: null,
    nextCue: null,
    pendingOnAirTitle: null,
    liveBpm: 0,
    beatInMeasure: 0,
    beatPulseSeq: 0,
    beatSource: 'none',
    prefs: loadPreferences(),
  };

  private listeners = new Set<() => void>();
  private initialized = false;
  private unsubs: (() => void)[] = [];
  private channel: BroadcastChannel | null = null;

  // 3-second On-Air debounce timer for Now Playing overlay
  private pendingOnAirKey: string | null = null;
  private onAirTimer: number | null = null;

  // Shazam fallback track memory & dominant VJ deck tracking (>50% in Mix)
  private lastShazamTrack: NowPlayingTrackInfo | null = null;
  private lastPrimaryDeckId: DeckId | null = null;
  private prolinkEditedKey: string | null = null;

  // Auto-crossfade state
  private lastAutoCrossfadedCdjId: number | null = null;
  private xfadeRafId: number | null = null;

  // Real-time beat pulse state (lock-free hot path for 60fps WebGL loop)
  private lastBeatPerfMs = -10000;
  private lastBeatPeak = 1.0;
  private lastProLinkBeatPerfMs = -10000;

  // Fallback Web Audio beat onset detector state
  private avgBassEnergy = 0;
  private lastAudioOnsetMs = 0;
  private audioOnsetIntervals: number[] = [];
  private audioFallbackBpm = 0;
  private audioFallbackBeatCount = 0;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    try {
      this.channel = new BroadcastChannel(PROLINK_SYNC_CHANNEL);
      this.channel.onmessage = (ev: MessageEvent<ProLinkSyncMessage>) => {
        const msg = ev.data;
        if (!msg) return;
        if (msg.type === 'request-sync') {
          this.broadcastSync();
        } else if (msg.type === 'shazam-track' && msg.track?.title) {
          this.reportShazamTrack(msg.track);
        }
      };
    } catch {
      this.channel = null;
    }

    const api = window.luminaAPI;
    if (api) {
      this.unsubs.push(
        api.onProLinkState((snapshot) => this.handleProLinkState(snapshot))
      );
      this.unsubs.push(
        api.onProLinkBeat((beat) => this.handleProLinkBeat(beat))
      );
      this.unsubs.push(
        api.onProLinkTrackLoaded((ev) => this.handleProLinkTrackLoaded(ev))
      );
      void this.refreshInterfaces();
      void api
        .getProLinkState()
        .then((snap) => this.handleProLinkState(snap))
        .catch(() => {});
    }

    // Track dominant playing VJ deck (>50% in Mix) & mirror blackout flips to Projector NowPlaying
    let prevBlackout = useVJStore.getState().master.blackout;
    let prevDeckSig = '';
    this.unsubs.push(
      useVJStore.subscribe((storeState) => {
        const blackoutChanged = storeState.master.blackout !== prevBlackout;
        prevBlackout = storeState.master.blackout;

        const primaryId = this.computePrimaryPlayingDeckId(storeState);
        const primaryDeck = primaryId ? storeState.decks[primaryId] : null;
        const meta = primaryDeck?.nowPlayingMeta ?? null;
        const nextSig = primaryId
          ? `${primaryId}|${primaryDeck?.sourceUrl ?? ''}|${meta?.title ?? ''}|${meta?.artist ?? ''}|${meta?.artworkDataUrl ?? ''}`
          : '';

        if (nextSig !== prevDeckSig) {
          prevDeckSig = nextSig;
          this.syncNowPlayingFromDecks(storeState);
        } else if (blackoutChanged) {
          this.broadcastSync();
        }
      })
    );

    this.syncNowPlayingFromDecks(useVJStore.getState());
    this.broadcastSync();
  }

  destroy(): void {
    for (const u of this.unsubs) {
      u();
    }
    this.unsubs = [];
    if (this.onAirTimer !== null) {
      window.clearTimeout(this.onAirTimer);
      this.onAirTimer = null;
    }
    if (this.xfadeRafId !== null) {
      cancelAnimationFrame(this.xfadeRafId);
      this.xfadeRafId = null;
    }
    this.channel?.close();
    this.channel = null;
    this.initialized = false;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): TrackSenseState => this.state;

  private emit(): void {
    this.state = { ...this.state };
    for (const fn of this.listeners) {
      fn();
    }
    this.broadcastSync();
  }

  private broadcastSync(): void {
    if (!this.channel) return;
    const onAirId = this.state.prolink.onAirDeviceId;
    const onAirDeck = onAirId !== null ? this.state.prolink.decks[onAirId] ?? null : null;
    const resolvedGlassTheme: 'light' | 'dark' =
      this.state.prefs.nowPlayingGlassTone === 'auto'
        ? typeof document !== 'undefined' &&
          document.documentElement.classList.contains('dark')
          ? 'dark'
          : 'light'
        : this.state.prefs.nowPlayingGlassTone;

    const payload: ProLinkSyncMessage = {
      type: 'sync-state',
      nowPlaying: this.state.nowPlaying,
      showNowPlaying: this.state.prefs.showNowPlaying,
      nowPlayingX: this.state.prefs.nowPlayingX,
      nowPlayingY: this.state.prefs.nowPlayingY,
      nowPlayingScale: this.state.prefs.nowPlayingScale,
      nowPlayingOpacity: this.state.prefs.nowPlayingOpacity,
      nowPlayingGlassTone: this.state.prefs.nowPlayingGlassTone,
      resolvedGlassTheme,
      blackout: useVJStore.getState().master.blackout,
      activeSource: this.state.activeSource,
      shazamAutoPaused: this.state.shazamAutoPaused,
      prolinkStatus: this.state.prolink.status,
      onAirDeck,
      nextCue: this.state.nextCue,
      liveBpm: this.state.liveBpm,
    };
    try {
      this.channel.postMessage(payload);
    } catch {
      // Ignore closed channel
    }
  }

  async refreshInterfaces(includeVirtual = false): Promise<ProLinkInterfaceInfo[]> {
    const api = window.luminaAPI;
    if (!api?.listProLinkInterfaces) return [];
    try {
      const list = await api.listProLinkInterfaces(includeVirtual);
      this.state = { ...this.state, interfaces: list };
      this.emit();
      return list;
    } catch {
      return [];
    }
  }

  async connect(overrideOpts?: Partial<ProLinkConnectOptions>): Promise<void> {
    const api = window.luminaAPI;
    if (!api?.connectProLink) return;
    const opts: ProLinkConnectOptions = {
      interfaceName:
        overrideOpts?.interfaceName !== undefined
          ? overrideOpts.interfaceName || undefined
          : this.state.prefs.preferredInterface || undefined,
      vcdjId: overrideOpts?.vcdjId ?? this.state.prefs.vcdjSetting,
      passiveMode: overrideOpts?.passiveMode ?? this.state.prefs.passiveMode,
    };
    const snap = await api.connectProLink(opts);
    this.handleProLinkState(snap);
  }

  async disconnect(): Promise<void> {
    const api = window.luminaAPI;
    if (!api?.disconnectProLink) return;
    const snap = await api.disconnectProLink();
    this.handleProLinkState(snap);
  }

  async startSimulator(): Promise<void> {
    const api = window.luminaAPI;
    if (!api?.startProLinkSimulator) return;
    const snap = await api.startProLinkSimulator();
    this.handleProLinkState(snap);
  }

  async sendSimulatorAction(action: ProLinkSimAction): Promise<void> {
    const api = window.luminaAPI;
    if (!api?.sendProLinkSimAction) return;
    const snap = await api.sendProLinkSimAction(action);
    this.handleProLinkState(snap);
  }

  updatePrefs(partial: Partial<TrackSensePreferences>): void {
    const nextPrefs: TrackSensePreferences = {
      ...this.state.prefs,
      ...partial,
    };
    savePreferences(nextPrefs);
    this.state = { ...this.state, prefs: nextPrefs };
    this.emit();
  }

  resetNowPlayingLayout(): void {
    this.updatePrefs({
      nowPlayingX: DEFAULT_PREFS.nowPlayingX,
      nowPlayingY: DEFAULT_PREFS.nowPlayingY,
      nowPlayingScale: DEFAULT_PREFS.nowPlayingScale,
      nowPlayingOpacity: DEFAULT_PREFS.nowPlayingOpacity,
    });
  }

  /** Re-broadcasts state (e.g., when Dark/Light theme flips so Projector glass tone matches 1:1) */
  notifyThemeChanged(): void {
    this.broadcastSync();
  }

  reportShazamTrack(track: {
    title: string;
    artist: string;
    album?: string;
    coverArt?: string;
  }): void {
    const info: NowPlayingTrackInfo = {
      title: track.title,
      artist: track.artist || '',
      album: track.album || '',
      artworkDataUrl: track.coverArt || null,
      bpm: this.audioFallbackBpm,
      deviceId: null,
      deckId: null,
      source: 'shazam',
      updatedAt: Date.now(),
    };
    this.lastShazamTrack = info;

    // Only promote standalone Shazam recognition to Now Playing when Pro DJ Link is offline
    // AND no VJ deck is currently playing on screen (primary playing deck always takes precedence!)
    const primaryId = this.computePrimaryPlayingDeckId(useVJStore.getState());
    if (this.state.activeSource !== 'prolink' && !primaryId) {
      this.state = {
        ...this.state,
        activeSource: 'shazam',
        nowPlaying: info,
      };
      this.emit();
    }
  }

  /**
   * Computes which VJ deck is currently the primary output (>50% in Mix mode,
   * or Direct Output source, or lead playing video in multi-screen layouts).
   */
  computePrimaryPlayingDeckId(
    storeState: ReturnType<typeof useVJStore.getState>
  ): DeckId | null {
    const { decks, master } = storeState;
    const hasContent = (id: DeckId) =>
      Boolean(decks[id].sourceUrl && decks[id].sourceType !== 'empty');
    const isVideo = (id: DeckId) =>
      hasContent(id) && decks[id].sourceType !== 'image';

    if (master.outputSource !== 'PGM') {
      const id = master.outputSource;
      return hasContent(id) ? id : null;
    }

    if (master.layoutMode === 'mix') {
      const left = master.crossfaderLeft;
      const right = master.crossfaderRight;
      const xfade = master.crossfader;

      const pickPair = (dominant: DeckId, secondary: DeckId): DeckId | null => {
        if (isVideo(dominant)) return dominant;
        if (hasContent(dominant) && !isVideo(secondary)) return dominant;
        if (isVideo(secondary)) return secondary;
        if (hasContent(dominant)) return dominant;
        if (hasContent(secondary)) return secondary;
        return null;
      };

      let chosen: DeckId | null = null;
      if (xfade < 0.5) {
        chosen = pickPair(left, right);
      } else if (xfade > 0.5) {
        chosen = pickPair(right, left);
      } else {
        // Exact 50/50: keep previous primary if still in pair, else prefer video
        if (
          this.lastPrimaryDeckId &&
          (this.lastPrimaryDeckId === left || this.lastPrimaryDeckId === right) &&
          hasContent(this.lastPrimaryDeckId)
        ) {
          chosen = this.lastPrimaryDeckId;
        } else {
          chosen = pickPair(left, right);
        }
      }

      if (chosen) {
        this.lastPrimaryDeckId = chosen;
        return chosen;
      }

      // Fallback to any other visible loaded deck
      const all: DeckId[] = ['A', 'B', 'C', 'D'];
      const fallback =
        all.find((id) => isVideo(id) && decks[id].opacity > 0.05) ??
        all.find((id) => hasContent(id) && decks[id].opacity > 0.05) ??
        null;
      this.lastPrimaryDeckId = fallback;
      return fallback;
    }

    // Multi-screen layout presets
    const splitPairs: Record<string, [DeckId, DeckId]> = {
      AB: ['A', 'B'],
      AD: ['A', 'D'],
      BC: ['B', 'C'],
      CD: ['C', 'D'],
    };
    const pool: DeckId[] =
      master.layoutMode === 'split-lr' || master.layoutMode === 'split-tb'
        ? splitPairs[master.splitPair] ?? ['A', 'B']
        : ['A', 'B', 'C', 'D'];

    const chosen =
      pool.find((id) => isVideo(id) && decks[id].isPlaying) ??
      pool.find((id) => isVideo(id)) ??
      pool.find((id) => hasContent(id)) ??
      null;
    this.lastPrimaryDeckId = chosen;
    return chosen;
  }

  private syncNowPlayingFromDecks(
    storeState: ReturnType<typeof useVJStore.getState>
  ): void {
    // When Pioneer Pro DJ Link CDJ is actively On-Air, Pro DJ Link retains priority
    if (this.state.activeSource === 'prolink') return;

    const primaryId = this.computePrimaryPlayingDeckId(storeState);
    if (!primaryId) {
      const fallback = this.lastShazamTrack;
      if (this.state.nowPlaying !== fallback) {
        this.state = {
          ...this.state,
          nowPlaying: fallback,
        };
        this.emit();
      }
      return;
    }

    const deck = storeState.decks[primaryId];
    const meta = deck.nowPlayingMeta;
    if (!meta) return;

    const cur = this.state.nowPlaying;
    if (
      cur &&
      cur.source === 'deck' &&
      cur.deckId === primaryId &&
      cur.title === meta.title &&
      cur.artist === meta.artist &&
      cur.artworkDataUrl === meta.artworkDataUrl
    ) {
      return;
    }

    this.state = {
      ...this.state,
      nowPlaying: {
        title: meta.title,
        artist: meta.artist,
        album: '',
        artworkDataUrl: meta.artworkDataUrl,
        bpm: this.audioFallbackBpm,
        deviceId: null,
        deckId: primaryId,
        source: 'deck',
        updatedAt: Date.now(),
      },
    };
    this.emit();
  }

  /**
   * Allows the VJ to manually edit the Now Playing card text inline.
   * Persists the edit onto the active VJ deck so crossfading away and back preserves it.
   */
  editNowPlaying(nextTitle: string, nextArtist: string): void {
    const cleanTitle = nextTitle.trim();
    const cleanArtist = nextArtist.trim();
    if (!cleanTitle) return;

    const cur = this.state.nowPlaying;
    const targetDeckId =
      cur?.source === 'deck'
        ? cur.deckId ?? this.lastPrimaryDeckId
        : this.state.activeSource !== 'prolink'
        ? this.lastPrimaryDeckId
        : null;

    if (targetDeckId) {
      useVJStore.getState().setDeckNowPlayingMeta(targetDeckId, {
        title: cleanTitle,
        artist: cleanArtist,
        userEdited: true,
      });
    }

    if (cur?.source === 'prolink') {
      const snap = this.state.prolink;
      const d = snap.onAirDeviceId !== null ? snap.decks[snap.onAirDeviceId] : null;
      if (d?.track) {
        this.prolinkEditedKey = `${d.deviceId}:${d.track.trackId}:${d.track.title}:${d.track.artist}`;
      }
    }

    this.state = {
      ...this.state,
      nowPlaying: cur
        ? {
            ...cur,
            title: cleanTitle,
            artist: cleanArtist,
            updatedAt: Date.now(),
          }
        : {
            title: cleanTitle,
            artist: cleanArtist,
            album: '',
            artworkDataUrl: null,
            bpm: this.state.liveBpm,
            deviceId: null,
            deckId: targetDeckId,
            source: 'deck',
            updatedAt: Date.now(),
          },
    };
    this.emit();
  }

  clearNowPlaying(): void {
    this.state = { ...this.state, nowPlaying: null };
    this.emit();
  }

  private handleProLinkTrackLoaded(_ev: ProLinkTrackLoadedEvent): void {
    // State event follows immediately; nextCue updates in handleProLinkState
  }

  djayBeat(beat: number, bpm: number): void {
    this.lastBeatPerfMs = performance.now();
    this.lastBeatPeak = beat === 1 ? 1 : 0.76;
    this.state = {
      ...this.state, beatInMeasure: beat, liveBpm: bpm || this.state.liveBpm,
      beatPulseSeq: this.state.beatPulseSeq + 1, beatSource: 'djay',
    };
    this.emit();
  }

  private handleProLinkBeat(beat: ProLinkBeatEvent): void {
    const now = performance.now();
    this.lastBeatPerfMs = now;
    this.lastProLinkBeatPerfMs = now;
    this.lastBeatPeak = beat.beatInMeasure === 1 ? 1.0 : 0.76;

    this.state = {
      ...this.state,
      liveBpm: beat.bpm > 0 ? beat.bpm : this.state.liveBpm,
      beatInMeasure: beat.beatInMeasure,
      beatPulseSeq: this.state.beatPulseSeq + 1,
      beatSource: 'prolink',
    };
    this.emit();
  }

  private handleProLinkState(snapshot: ProLinkSnapshot): void {
    const isLinkLive =
      snapshot.status === 'connected' || snapshot.status === 'simulated';
    const onAirDeck =
      snapshot.onAirDeviceId !== null
        ? snapshot.decks[snapshot.onAirDeviceId] ?? null
        : null;
    const hasProLinkOnAir = Boolean(
      isLinkLive &&
        onAirDeck &&
        onAirDeck.isPlaying &&
        (onAirDeck.isOnAir || onAirDeck.mixerShare > 0)
    );

    // Next Track Cue Preview (instant, before fader up)
    let nextCue: NextCueTrackInfo | null = null;
    if (isLinkLive && snapshot.nextCueDeviceId !== null) {
      const cueDeck = snapshot.decks[snapshot.nextCueDeviceId];
      if (cueDeck?.track) {
        nextCue = {
          deviceId: cueDeck.deviceId,
          deviceName: cueDeck.deviceName,
          title: cueDeck.track.title,
          artist: cueDeck.track.artist,
          album: cueDeck.track.album,
          artworkDataUrl: cueDeck.track.artworkDataUrl,
          bpm: cueDeck.effectiveBpm || cueDeck.track.originalBpm,
        };
      }
    }

    // Priority 1 (Pro DJ Link On-Air) vs Priority 2 (Shazam fallback)
    let activeSource: TrackSenseSource = 'idle';
    let shazamAutoPaused = false;
    let nowPlaying = this.state.nowPlaying;

    if (hasProLinkOnAir) {
      activeSource = 'prolink';
      shazamAutoPaused = true;
    } else {
      const primaryDeckId = this.computePrimaryPlayingDeckId(useVJStore.getState());
      const primaryMeta = primaryDeckId
        ? useVJStore.getState().decks[primaryDeckId].nowPlayingMeta
        : null;
      if (primaryDeckId && primaryMeta) {
        activeSource = 'idle';
        shazamAutoPaused = false;
        if (!nowPlaying || nowPlaying.source === 'prolink') {
          nowPlaying = {
            title: primaryMeta.title,
            artist: primaryMeta.artist,
            album: '',
            artworkDataUrl: primaryMeta.artworkDataUrl,
            bpm: this.audioFallbackBpm,
            deviceId: null,
            deckId: primaryDeckId,
            source: 'deck',
            updatedAt: Date.now(),
          };
        }
      } else if (this.lastShazamTrack) {
        activeSource = 'shazam';
        shazamAutoPaused = false;
        if (!nowPlaying || nowPlaying.source === 'prolink') {
          nowPlaying = this.lastShazamTrack;
        }
      } else {
        activeSource = 'idle';
        shazamAutoPaused = false;
        if (!isLinkLive && nowPlaying?.source === 'prolink') {
          nowPlaying = null;
        }
      }
    }

    // Manage DJ Mixer-share-driven Now Playing switch (instant once dominant >50% & playing >= 600ms)
    let pendingOnAirTitle: string | null = null;
    if (hasProLinkOnAir && onAirDeck?.track) {
      const trackKey = `${onAirDeck.deviceId}:${onAirDeck.track.trackId}:${onAirDeck.track.title}:${onAirDeck.track.artist}`;
      const alreadyDisplayed =
        nowPlaying?.source === 'prolink' &&
        (this.prolinkEditedKey === trackKey ||
          (nowPlaying.deviceId === onAirDeck.deviceId &&
            nowPlaying.title === onAirDeck.track.title &&
            nowPlaying.artist === onAirDeck.track.artist));

      if (alreadyDisplayed) {
        this.clearOnAirTimer();
        // Refresh BPM / artwork / mixer share if updated
        if (
          nowPlaying &&
          (Math.abs(nowPlaying.bpm - (onAirDeck.effectiveBpm || onAirDeck.track.originalBpm)) >= 0.2 ||
            Math.abs((nowPlaying.mixerShare ?? 1) - (onAirDeck.mixerShare ?? 1)) >= 0.02 ||
            (!nowPlaying.artworkDataUrl && onAirDeck.track.artworkDataUrl))
        ) {
          nowPlaying = {
            ...nowPlaying,
            bpm: onAirDeck.effectiveBpm || onAirDeck.track.originalBpm,
            mixerShare: onAirDeck.mixerShare,
            artworkDataUrl: onAirDeck.track.artworkDataUrl ?? nowPlaying.artworkDataUrl,
          };
        }
      } else {
        const elapsed =
          onAirDeck.onAirSince !== null ? Date.now() - onAirDeck.onAirSince : NOW_PLAYING_ON_AIR_DEBOUNCE_MS;
        const isFirstProLinkLock = nowPlaying?.source !== 'prolink';
        const waitMs =
          isFirstProLinkLock || elapsed >= NOW_PLAYING_ON_AIR_DEBOUNCE_MS
            ? 0
            : Math.max(0, NOW_PLAYING_ON_AIR_DEBOUNCE_MS - elapsed);

        if (waitMs <= 0) {
          this.clearOnAirTimer();
          nowPlaying = {
            title: onAirDeck.track.title,
            artist: onAirDeck.track.artist,
            album: onAirDeck.track.album,
            artworkDataUrl: onAirDeck.track.artworkDataUrl,
            bpm: onAirDeck.effectiveBpm || onAirDeck.track.originalBpm,
            deviceId: onAirDeck.deviceId,
            mixerShare: onAirDeck.mixerShare,
            source: 'prolink',
            updatedAt: Date.now(),
          };
        } else {
          pendingOnAirTitle = onAirDeck.track.title;
          if (this.pendingOnAirKey !== trackKey) {
            this.clearOnAirTimer();
            this.pendingOnAirKey = trackKey;
            this.onAirTimer = window.setTimeout(() => {
              this.onAirTimer = null;
              this.commitOnAirNowPlaying(trackKey);
            }, waitMs);
          }
        }
      }
    } else {
      this.clearOnAirTimer();
    }

    // Optional On-Air Auto-Crossfade (CDJ 1..4 -> VJ Deck A..D)
    if (
      this.state.prefs.autoCrossfadeOnAir &&
      hasProLinkOnAir &&
      onAirDeck &&
      onAirDeck.deviceId !== this.lastAutoCrossfadedCdjId
    ) {
      this.lastAutoCrossfadedCdjId = onAirDeck.deviceId;
      this.triggerAutoCrossfadeForCdj(onAirDeck.deviceId);
    } else if (!hasProLinkOnAir) {
      this.lastAutoCrossfadedCdjId = null;
    }

    const liveBpm =
      isLinkLive && snapshot.masterBpm > 0
        ? snapshot.masterBpm
        : this.audioFallbackBpm > 0
        ? this.audioFallbackBpm
        : 0;

    this.state = {
      ...this.state,
      prolink: snapshot,
      activeSource,
      shazamAutoPaused,
      nowPlaying,
      nextCue,
      pendingOnAirTitle,
      liveBpm,
      beatSource: isLinkLive && snapshot.masterBpm > 0 ? 'prolink' : this.state.beatSource,
    };
    this.emit();
  }

  private clearOnAirTimer(): void {
    if (this.onAirTimer !== null) {
      window.clearTimeout(this.onAirTimer);
      this.onAirTimer = null;
    }
    this.pendingOnAirKey = null;
  }

  private commitOnAirNowPlaying(expectedKey: string): void {
    const snap = this.state.prolink;
    const onAirId = snap.onAirDeviceId;
    if (onAirId === null) return;
    const deck = snap.decks[onAirId];
    if (!deck || !deck.isPlaying || (!deck.isOnAir && deck.mixerShare <= 0) || !deck.track) return;

    const currentKey = `${deck.deviceId}:${deck.track.trackId}:${deck.track.title}:${deck.track.artist}`;
    if (currentKey !== expectedKey) return;

    const info: NowPlayingTrackInfo = {
      title: deck.track.title,
      artist: deck.track.artist,
      album: deck.track.album,
      artworkDataUrl: deck.track.artworkDataUrl,
      bpm: deck.effectiveBpm || deck.track.originalBpm,
      deviceId: deck.deviceId,
      mixerShare: deck.mixerShare,
      source: 'prolink',
      updatedAt: Date.now(),
    };

    this.pendingOnAirKey = null;
    this.state = {
      ...this.state,
      nowPlaying: info,
      pendingOnAirTitle: null,
    };
    this.emit();
  }

  private triggerAutoCrossfadeForCdj(cdjId: number): void {
    const targetDeck = CDJ_TO_VJ_DECK[cdjId];
    if (!targetDeck) return;

    const store = useVJStore.getState();
    const { crossfaderLeft, crossfaderRight, crossfader } = store.master;

    // Automatically open 4-deck view if CDJ-3 or CDJ-4 goes On-Air
    if ((targetDeck === 'C' || targetDeck === 'D') && store.viewMode !== '4-deck') {
      store.setViewMode('4-deck');
    }

    let targetXfade = crossfader;
    if (targetDeck === crossfaderLeft) {
      targetXfade = 0;
    } else if (targetDeck === crossfaderRight) {
      targetXfade = 1;
    } else if (crossfader <= 0.5) {
      // Currently showing Left -> assign target to Right and fade 0 -> 1
      store.setCrossfaderDecks(crossfaderLeft, targetDeck);
      targetXfade = 1;
    } else {
      // Currently showing Right -> assign target to Left and fade 1 -> 0
      store.setCrossfaderDecks(targetDeck, crossfaderRight);
      targetXfade = 0;
    }

    this.animateCrossfaderTo(targetXfade, 680);
  }

  private animateCrossfaderTo(target: number, durationMs: number): void {
    if (this.xfadeRafId !== null) {
      cancelAnimationFrame(this.xfadeRafId);
      this.xfadeRafId = null;
    }

    const startVal = useVJStore.getState().master.crossfader;
    if (Math.abs(target - startVal) < 0.005) {
      useVJStore.getState().setCrossfader(target);
      return;
    }

    const startTs = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTs) / durationMs);
      // Cubic ease-in-out for smooth club transition
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      useVJStore.getState().setCrossfader(startVal + (target - startVal) * eased);
      if (t < 1) {
        this.xfadeRafId = requestAnimationFrame(tick);
      } else {
        this.xfadeRafId = null;
      }
    };
    this.xfadeRafId = requestAnimationFrame(tick);
  }

  /**
   * Zero-allocation per-frame beat pulse sampler called directly inside WebGLCompositor.
   * Writes [pulse01, zoomStrength, rgbStrength, strobeStrength] into `out`.
   *
   * - When Pro DJ Link is streaming beats, pulses are 100% locked to the Pioneer Beat Grid
   *   and remain completely unaffected by DJ Bass Cut / Filter sweeps.
   * - When Pro DJ Link is offline, falls back seamlessly to Web Audio low-band onset detection.
   */
  sampleBeatFxUniforms(nowPerfMs: number, out: Float32Array): boolean {
    const prefs = this.state.prefs;
    if (
      !prefs.beatSyncEnabled ||
      prefs.beatSyncIntensity <= 0.005 ||
      (!prefs.beatSyncZoom && !prefs.beatSyncRgb && !prefs.beatSyncStrobe)
    ) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return false;
    }

    const prolinkBeatRecent = nowPerfMs - this.lastProLinkBeatPerfMs < 2500;
    const djayRecent = this.state.beatSource === 'djay' && nowPerfMs - this.lastBeatPerfMs < 1500;
    if (!prolinkBeatRecent && !djayRecent) {
      // Fallback: real-time Web Audio bass onset detection when Pro DJ Link is disconnected.
      // Require an established baseline (avgBassEnergy > 0.08) so starting a video never fires a false zoom spike!
      const bass = audioEngine.getMasterBassEnergy();
      if (bass > 0.01) {
        const hadBaseline = this.avgBassEnergy > 0.08;
        this.avgBassEnergy = this.avgBassEnergy * 0.9 + bass * 0.1;
        const threshold = Math.max(0.32, this.avgBassEnergy * 1.42);
        if (hadBaseline && bass > threshold && nowPerfMs - this.lastAudioOnsetMs > 280) {
          if (this.lastAudioOnsetMs > 0) {
            const delta = nowPerfMs - this.lastAudioOnsetMs;
            if (delta >= 300 && delta <= 800) {
              this.audioOnsetIntervals.push(delta);
              if (this.audioOnsetIntervals.length > 8) {
                this.audioOnsetIntervals.shift();
              }
              const avgMs =
                this.audioOnsetIntervals.reduce((a, b) => a + b, 0) /
                this.audioOnsetIntervals.length;
              this.audioFallbackBpm = Math.round((60000 / avgMs) * 10) / 10;
            }
          }
          this.lastAudioOnsetMs = nowPerfMs;
          this.lastBeatPerfMs = nowPerfMs;
          this.audioFallbackBeatCount = (this.audioFallbackBeatCount % 4) + 1;
          this.lastBeatPeak = this.audioFallbackBeatCount === 1 ? 0.92 : 0.68;
          if (
            this.state.prolink.status !== 'connected' &&
            this.state.prolink.status !== 'simulated'
          ) {
            this.state = {
              ...this.state,
              liveBpm: this.audioFallbackBpm,
              beatInMeasure: this.audioFallbackBeatCount,
              beatSource: 'audio',
            };
          }
        }
      }
    }

    const dt = nowPerfMs - this.lastBeatPerfMs;
    if (dt < 0 || dt > 900) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return false;
    }

    // Crisp percussive exponential decay (~145ms time constant)
    const decay = Math.exp(-dt / 145) * this.lastBeatPeak;
    const pulse = decay < 0.008 ? 0 : Math.min(1, decay);
    if (pulse <= 0) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return false;
    }

    const intensity = prefs.beatSyncIntensity;
    out[0] = pulse;
    out[1] = prefs.beatSyncZoom ? pulse * intensity : 0;
    out[2] = prefs.beatSyncRgb ? pulse * intensity : 0;
    out[3] = prefs.beatSyncStrobe ? pulse * intensity : 0;
    return true;
  }
}

export const trackSenseManager = new TrackSenseManager();

export function useTrackSense(): TrackSenseState {
  return useSyncExternalStore(
    trackSenseManager.subscribe,
    trackSenseManager.getSnapshot
  );
}
