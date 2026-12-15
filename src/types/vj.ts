export type DeckId = 'A' | 'B' | 'C' | 'D';

export type ViewMode = '2-deck' | '4-deck';

export type QualityPreset = 'performance' | 'eco';

export type SupportedLocale = 'zh-CN' | 'ja-JP' | 'en-US';

export type BlendMode =
  | 'normal'
  | 'add'
  | 'multiply'
  | 'screen'
  | 'difference'
  | 'exclusion';

export type TransitionType = 'fade' | 'wipe' | 'glitch' | 'zoomBlur';

export type OutputLayoutMode =
  | 'mix'
  | 'split-lr'
  | 'split-tb'
  | 'quad'
  | 'pip'
  | 'tri'
  | 'strip4';

export type SplitPair = 'AB' | 'AD' | 'BC' | 'CD';

export type OutputSource = 'PGM' | DeckId;

export type SourceType = 'empty' | 'local' | 'image' | 'youtube' | 'bilibili' | 'stream';

export interface DeckTransform {
  scale: number; // 0.1 - 3.0
  offsetX: number; // -1.0 - 1.0
  offsetY: number; // -1.0 - 1.0
  rotation: number; // -180 - 180 deg
}

export interface DeckCrop {
  top: number; // 0 - 0.45
  right: number;
  bottom: number;
  left: number;
}

export interface DeckFilters {
  rgbSplit: number; // 0 - 1
  kaleidoscope: number; // 0 - 1
  sobelEdge: number; // 0 - 1
  mosaic: number; // 0 - 1
  invert: boolean;
  strobe: number; // 0 - 1
  hue: number; // -180 - 180
  saturation: number; // 0 - 2
  contrast: number; // 0 - 2
}

export interface DeckAudio {
  gain: number; // 0 - 1.5
  eqLow: number; // -12 - +12 dB
  eqMid: number; // -12 - +12 dB
  eqHigh: number; // -12 - +12 dB
  cueEnabled: boolean;
  muted: boolean;
}

export interface DeckNowPlayingMeta {
  title: string;
  artist: string;
  artworkDataUrl: string | null;
  userEdited?: boolean;
}

export interface DeckState {
  id: DeckId;
  accentColor: 'cyan' | 'magenta' | 'amber' | 'violet';
  sourceType: SourceType;
  sourceLabel: string;
  djay?: boolean;
  sourceUrl: string;
  nowPlayingMeta: DeckNowPlayingMeta | null;
  isHls: boolean;
  needsRemux: boolean;
  isPlaying: boolean;
  isLooping: boolean;
  playbackRate: number; // 0.5 - 2.0
  currentTime: number; // seconds
  duration: number; // seconds
  opacity: number; // 0 - 1
  blendMode: BlendMode;
  transform: DeckTransform;
  crop: DeckCrop;
  filters: DeckFilters;
  audio: DeckAudio;
}

export interface MasterState {
  crossfader: number; // 0 (crossfaderLeft) -> 1 (crossfaderRight)
  crossfaderLeft: DeckId;
  crossfaderRight: DeckId;
  transitionType: TransitionType;
  layoutMode: OutputLayoutMode;
  splitPair: SplitPair;
  outputSource: OutputSource;
  masterOpacity: number;
  blackout: boolean;
  outputWindowOpen: boolean;
  qualityPreset: QualityPreset;
  fps: number;
  activeFilters: DeckFilters;
}
