import { create } from 'zustand';
import type {
  BlendMode,
  DeckCrop,
  DeckFilters,
  DeckId,
  DeckNowPlayingMeta,
  DeckState,
  DeckTransform,
  MasterState,
  OutputLayoutMode,
  OutputSource,
  QualityPreset,
  SourceType,
  SplitPair,
  TransitionType,
  ViewMode,
} from '../types/vj';

function deriveDeckNowPlayingMeta(
  sourceLabel: string,
  sourceType: SourceType,
  provided?: Partial<DeckNowPlayingMeta>
): DeckNowPlayingMeta | null {
  if (sourceType === 'empty') return null;

  const baseName = sourceLabel
    .replace(/\.(mp4|webm|mkv|avi|mov|flv|m4v|ts|ogg|ogv|png|jpe?g|webp|gif|bmp|svg)$/i, '')
    .trim();

  if (provided?.title?.trim()) {
    return {
      title: provided.title.trim(),
      artist: (provided.artist ?? '').trim(),
      artworkDataUrl: provided.artworkDataUrl ?? null,
      userEdited: provided.userEdited ?? false,
    };
  }

  // Parse common "Artist - Song" or "Artist「Song」" patterns cleanly
  let title = baseName || sourceLabel;
  let artist = (provided?.artist ?? '').trim();

  if (!artist) {
    const bracketMatch = /^([^「『【\[\(\n]{1,36}?)\s*[「『]([^」』]{1,80})[」』]/.exec(baseName);
    if (bracketMatch?.[1] && bracketMatch?.[2]) {
      artist = bracketMatch[1].replace(/^【[^】]*】\s*/, '').trim();
      title = bracketMatch[2].trim();
    } else {
      const dashParts = baseName.split(/\s+[-–—]\s+/);
      if (dashParts.length >= 2 && dashParts[0].length <= 42) {
        artist = dashParts[0].trim();
        title = dashParts.slice(1).join(' - ').trim();
      }
    }
  }

  return {
    title: title || sourceLabel,
    artist,
    artworkDataUrl: provided?.artworkDataUrl ?? null,
    userEdited: false,
  };
}

export const createDefaultFilters = (): DeckFilters => ({
  rgbSplit: 0,
  kaleidoscope: 0,
  sobelEdge: 0,
  mosaic: 0,
  invert: false,
  strobe: 0,
  hue: 0,
  saturation: 1,
  contrast: 1,
});

const createInitialDeck = (
  id: DeckId,
  accentColor: DeckState['accentColor'],
  initialOpacity: number
): DeckState => ({
  id,
  accentColor,
  sourceType: 'empty',
  sourceLabel: '',
  sourceUrl: '',
  nowPlayingMeta: null,
  isHls: false,
  needsRemux: false,
  isPlaying: false,
  isLooping: true,
  playbackRate: 1.0,
  currentTime: 0,
  duration: 0,
  opacity: initialOpacity,
  blendMode: 'normal',
  transform: {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
  },
  crop: {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  filters: createDefaultFilters(),
  audio: {
    gain: 1,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    cueEnabled: false,
    muted: false,
  },
});

interface VJStore {
  viewMode: ViewMode;
  decks: Record<DeckId, DeckState>;
  master: MasterState;

  // View & Layout
  setViewMode: (mode: ViewMode) => void;

  // Deck Actions
  updateDeck: (id: DeckId, partial: Partial<DeckState>) => void;
  setDeckSource: (
    id: DeckId,
    sourceType: SourceType,
    sourceLabel: string,
    sourceUrl: string,
    options?: {
      djay?: { playing: boolean; rate: number };
      isHls?: boolean;
      needsRemux?: boolean;
      duration?: number;
      nowPlayingMeta?: Partial<DeckNowPlayingMeta>;
    }
  ) => void;
  setDeckNowPlayingMeta: (id: DeckId, partial: Partial<DeckNowPlayingMeta>) => void;
  clearDeck: (id: DeckId) => void;
  toggleDeckPlay: (id: DeckId) => void;
  toggleDeckLoop: (id: DeckId) => void;
  setDeckPlaybackRate: (id: DeckId, rate: number) => void;
  setDeckTime: (id: DeckId, currentTime: number, duration?: number) => void;
  setDeckOpacity: (id: DeckId, opacity: number) => void;
  setDeckBlendMode: (id: DeckId, blendMode: BlendMode) => void;
  setDeckTransform: (id: DeckId, partial: Partial<DeckTransform>) => void;
  setDeckCrop: (id: DeckId, partial: Partial<DeckCrop>) => void;
  resetDeckGeometry: (id: DeckId) => void;
  setDeckFilter: <K extends keyof DeckFilters>(
    id: DeckId,
    key: K,
    value: DeckFilters[K]
  ) => void;
  resetDeckFilters: (id: DeckId) => void;
  setDeckEq: (id: DeckId, band: 'eqLow' | 'eqMid' | 'eqHigh', db: number) => void;
  resetDeckEq: (id: DeckId) => void;
  toggleDeckCue: (id: DeckId) => void;
  toggleDeckMute: (id: DeckId) => void;
  setDeckGain: (id: DeckId, gain: number) => void;

  // Master Actions
  setCrossfader: (value: number) => void;
  setCrossfaderDecks: (left: DeckId, right: DeckId) => void;
  setTransitionType: (type: TransitionType) => void;
  setLayoutMode: (mode: OutputLayoutMode) => void;
  setSplitPair: (pair: SplitPair) => void;
  setOutputSource: (source: OutputSource) => void;
  setMasterOpacity: (value: number) => void;
  toggleBlackout: () => void;
  setOutputWindowOpen: (open: boolean) => void;
  setQualityPreset: (preset: QualityPreset) => void;
  setLiveFps: (fps: number) => void;
  setMasterFilter: <K extends keyof DeckFilters>(
    key: K,
    value: DeckFilters[K]
  ) => void;
  resetMasterFilters: () => void;
}

export const useVJStore = create<VJStore>((set) => ({
  viewMode: '2-deck',
  decks: {
    A: createInitialDeck('A', 'cyan', 1),
    B: createInitialDeck('B', 'magenta', 1),
    C: createInitialDeck('C', 'amber', 0),
    D: createInitialDeck('D', 'violet', 0),
  },
  master: {
    crossfader: 0,
    crossfaderLeft: 'A',
    crossfaderRight: 'B',
    transitionType: 'fade',
    layoutMode: 'mix',
    splitPair: 'AB',
    outputSource: 'PGM',
    masterOpacity: 1,
    blackout: false,
    outputWindowOpen: false,
    qualityPreset: 'performance',
    fps: 30,
    activeFilters: createDefaultFilters(),
  },

  setViewMode: (viewMode) => set({ viewMode }),

  updateDeck: (id, partial) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: { ...state.decks[id], ...partial },
      },
    })),

  setDeckSource: (id, sourceType, sourceLabel, sourceUrl, options) =>
    set((state) => {
      const cur = state.decks[id];
      const nextOpacity =
        sourceType === 'image' && cur.opacity < 0.05 ? 1 : cur.opacity;
      return {
        decks: {
          ...state.decks,
          [id]: {
            ...cur,
            sourceType,
            sourceLabel,
            sourceUrl,
            nowPlayingMeta: deriveDeckNowPlayingMeta(
              sourceLabel,
              sourceType,
              options?.nowPlayingMeta
            ),
            opacity: nextOpacity,
            isHls: options?.isHls ?? false,
            needsRemux: options?.needsRemux ?? false,
            currentTime: 0,
            duration: options?.duration ?? 0,
            isPlaying: options?.djay?.playing ?? sourceType !== 'empty',
            djay: !!options?.djay,
            ...(options?.djay && {
              audio: { ...cur.audio, muted: true, cueEnabled: false },
              playbackRate: options.djay.rate,
              isLooping: true,
              opacity: id === state.master.crossfaderLeft || id === state.master.crossfaderRight ? 1 : 0,
            }),
          },
        },
      };
    }),

  setDeckNowPlayingMeta: (id, partial) =>
    set((state) => {
      const cur = state.decks[id];
      const base = cur.nowPlayingMeta ?? {
        title: cur.sourceLabel || `Deck ${id}`,
        artist: '',
        artworkDataUrl: null,
      };
      return {
        decks: {
          ...state.decks,
          [id]: {
            ...cur,
            nowPlayingMeta: {
              ...base,
              ...partial,
            },
          },
        },
      };
    }),

  clearDeck: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          sourceType: 'empty',
          djay: false,
          sourceLabel: '',
          sourceUrl: '',
          nowPlayingMeta: null,
          isHls: false,
          needsRemux: false,
          isPlaying: false,
          currentTime: 0,
          duration: 0,
        },
      },
    })),

  toggleDeckPlay: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: { ...state.decks[id], isPlaying: !state.decks[id].isPlaying },
      },
    })),

  toggleDeckLoop: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: { ...state.decks[id], isLooping: !state.decks[id].isLooping },
      },
    })),

  setDeckPlaybackRate: (id, playbackRate) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: { ...state.decks[id], playbackRate },
      },
    })),

  setDeckTime: (id, currentTime, duration) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          currentTime,
          duration: duration ?? state.decks[id].duration,
        },
      },
    })),

  setDeckOpacity: (id, opacity) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: { ...state.decks[id], opacity },
      },
    })),

  setDeckBlendMode: (id, blendMode) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: { ...state.decks[id], blendMode },
      },
    })),

  setDeckTransform: (id, partial) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          transform: { ...state.decks[id].transform, ...partial },
        },
      },
    })),

  setDeckCrop: (id, partial) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          crop: { ...state.decks[id].crop, ...partial },
        },
      },
    })),

  resetDeckGeometry: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          transform: { scale: 1, offsetX: 0, offsetY: 0, rotation: 0 },
          crop: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    })),

  setDeckFilter: (id, key, value) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          filters: { ...state.decks[id].filters, [key]: value },
        },
      },
    })),

  resetDeckFilters: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          filters: createDefaultFilters(),
        },
      },
    })),

  setDeckEq: (id, band, db) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          audio: { ...state.decks[id].audio, [band]: db },
        },
      },
    })),

  resetDeckEq: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          audio: { ...state.decks[id].audio, eqLow: 0, eqMid: 0, eqHigh: 0 },
        },
      },
    })),

  toggleDeckCue: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          audio: {
            ...state.decks[id].audio,
            cueEnabled: !state.decks[id].audio.cueEnabled,
          },
        },
      },
    })),

  toggleDeckMute: (id) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          audio: {
            ...state.decks[id].audio,
            muted: !state.decks[id].audio.muted,
          },
        },
      },
    })),

  setDeckGain: (id, gain) =>
    set((state) => ({
      decks: {
        ...state.decks,
        [id]: {
          ...state.decks[id],
          audio: {
            ...state.decks[id].audio,
            gain,
          },
        },
      },
    })),

  setCrossfader: (crossfader) =>
    set((state) => {
      const { crossfaderLeft: curL, crossfaderRight: curR } = state.master;
      let nextDecks = state.decks;
      let mutated = false;

      // Clear any stray full-frame 100% opaque normal-blend VIDEO deck sitting outside the crossfader pair
      // (preserves transparent PNG image overlay layers on C/D while preventing video decks from blocking D->A!)
      for (const id of ['A', 'B', 'C', 'D'] as DeckId[]) {
        if (id === curL || id === curR) continue;
        const d = state.decks[id];
        const isFullFrameNormalVideo =
          d.sourceType !== 'image' &&
          d.blendMode === 'normal' &&
          d.opacity >= 0.95 &&
          d.transform.scale >= 0.95 &&
          d.crop.left === 0 &&
          d.crop.right === 0 &&
          d.crop.top === 0 &&
          d.crop.bottom === 0;
        if (isFullFrameNormalVideo) {
          if (!mutated) {
            nextDecks = { ...state.decks };
            mutated = true;
          }
          nextDecks[id] = { ...d, opacity: 0 };
        }
      }

      return {
        ...(mutated ? { decks: nextDecks } : {}),
        master: {
          ...state.master,
          crossfader: Math.max(0, Math.min(1, crossfader)),
          layoutMode: 'mix',
          outputSource: 'PGM',
        },
      };
    }),

  setCrossfaderDecks: (requestedLeft, requestedRight) =>
    set((state) => {
      const { crossfaderLeft: oldL, crossfaderRight: oldR, crossfader } = state.master;
      let nextL = requestedLeft;
      let nextR = requestedRight;
      let nextXfade = crossfader;

      // Never allow the same deck on both sides: swap cleanly and flip crossfader so live PGM stays seamless
      if (nextL === nextR) {
        if (requestedLeft !== oldL) {
          nextL = requestedLeft;
          nextR = oldL;
          nextXfade = 1 - crossfader;
        } else {
          nextL = oldR;
          nextR = requestedRight;
          nextXfade = 1 - crossfader;
        }
      }

      const nextDecks = { ...state.decks };

      // Lower ALL non-crossfader full-frame normal-blend VIDEO decks (preserving transparent PNG image overlays!)
      // so no stray opaque video deck (especially D/C/B) can block transitions like D -> A!
      for (const id of ['A', 'B', 'C', 'D'] as DeckId[]) {
        if (id === nextL || id === nextR) continue;
        const d = nextDecks[id];
        const isFullFrameNormalVideo =
          d.sourceType !== 'image' &&
          d.blendMode === 'normal' &&
          d.transform.scale >= 0.95 &&
          d.crop.left === 0 &&
          d.crop.right === 0 &&
          d.crop.top === 0 &&
          d.crop.bottom === 0;
        if (isFullFrameNormalVideo && d.opacity > 0) {
          nextDecks[id] = { ...d, opacity: 0 };
        }
      }

      // Auto-raise newly assigned crossfader decks from 0% -> 100% so B->C / C->D / D->A is immediately visible
      for (const activeId of [nextL, nextR]) {
        if (nextDecks[activeId].opacity < 0.05) {
          nextDecks[activeId] = { ...nextDecks[activeId], opacity: 1 };
        }
      }

      return {
        decks: nextDecks,
        master: {
          ...state.master,
          crossfaderLeft: nextL,
          crossfaderRight: nextR,
          crossfader: nextXfade,
          layoutMode: 'mix',
          outputSource: 'PGM',
        },
      };
    }),

  setTransitionType: (transitionType) =>
    set((state) => ({
      master: { ...state.master, transitionType },
    })),

  setLayoutMode: (layoutMode) =>
    set((state) => ({
      master: { ...state.master, layoutMode },
    })),

  setSplitPair: (splitPair) =>
    set((state) => ({
      master: { ...state.master, splitPair },
    })),

  setOutputSource: (outputSource) =>
    set((state) => ({
      master: { ...state.master, outputSource },
    })),

  setMasterOpacity: (masterOpacity) =>
    set((state) => ({
      master: { ...state.master, masterOpacity },
    })),

  toggleBlackout: () =>
    set((state) => ({
      master: { ...state.master, blackout: !state.master.blackout },
    })),

  setOutputWindowOpen: (outputWindowOpen) =>
    set((state) => ({
      master: { ...state.master, outputWindowOpen },
    })),

  setQualityPreset: (qualityPreset) =>
    set((state) => ({
      master: {
        ...state.master,
        qualityPreset,
        fps: 30,
      },
    })),

  setLiveFps: (fps) =>
    set((state) => ({
      master: { ...state.master, fps },
    })),

  setMasterFilter: (key, value) =>
    set((state) => ({
      master: {
        ...state.master,
        activeFilters: {
          ...state.master.activeFilters,
          [key]: value,
        },
      },
    })),

  resetMasterFilters: () =>
    set((state) => ({
      master: {
        ...state.master,
        activeFilters: createDefaultFilters(),
      },
    })),
}));
