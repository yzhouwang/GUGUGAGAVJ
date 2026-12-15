import { contextBridge, ipcRenderer } from 'electron';
import type { DjayFrame } from '../src/djay/model';

export interface DisplayInfo {
  id: number;
  label: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface LocalMediaResult {
  fileName: string;
  filePath: string;
  streamUrl: string;
  needsRemux: boolean;
}

export interface ResolvedStreamResult {
  title: string;
  streamUrl: string;
  duration: number;
  isHls: boolean;
  provider: 'youtube' | 'bilibili' | 'stream';
  artist?: string;
  thumbnail?: string;
}

export interface AppMetrics {
  cpuPercent: number;
  memoryMb: number;
}

export interface CookieStatusSummary {
  loaded: boolean;
  totalCount: number;
  hasYouTube: boolean;
  hasBilibili: boolean;
}

export interface CookieAuthConfig {
  mode: 'none' | 'browser' | 'file';
  browser: 'edge' | 'chrome' | 'firefox' | 'brave' | 'opera' | 'vivaldi';
  cookiesFilePath: string;
  status?: CookieStatusSummary;
}

export interface CaptureSourceItem {
  id: string;
  name: string;
  thumbnail: string;
  isScreen: boolean;
}

export interface WebpageCaptureResult {
  sourceId: string;
  title: string;
}

export interface OffscreenFramePayload {
  deckId: string;
  width: number;
  height: number;
  data: Uint8Array;
}

export interface ShazamTrackResult {
  found: boolean;
  title?: string;
  artist?: string;
  album?: string;
  coverArt?: string;
  genres?: string[];
  error?: string;
}

export interface AnisongCandidate {
  id: string;
  title: string;
  url: string;
  thumbnail: string;
  duration: number;
  channel: string;
  platform: 'youtube' | 'bilibili';
  tier: 'NCOP/NCED' | 'OP/ED' | 'LIVE' | 'PV' | 'MAD' | 'VIDEO';
  isOfficial: boolean;
  score: number;
}

export interface ShazamDeckImportMeta {
  title?: string;
  artist?: string;
  artworkDataUrl?: string;
}

export interface ShazamDeckImportPayload {
  deckId: 'A' | 'B' | 'C' | 'D';
  url: string;
  title: string;
  meta?: ShazamDeckImportMeta;
}

export interface ProLinkInterfaceInfo {
  name: string;
  address: string;
  netmask: string;
  mac: string;
  isLinkLocal: boolean;
  isEthernet: boolean;
  isVirtual: boolean;
}

export interface ProLinkDeviceInfo {
  id: number;
  name: string;
  type: 'CDJ' | 'Mixer' | 'Rekordbox';
  ip: string;
  connectedAt: number;
}

export interface ProLinkTrackMetadata {
  trackId: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  originalBpm: number;
  artworkDataUrl: string | null;
  key?: string;
  genre?: string;
}

export type ProLinkPlayStateLabel =
  | 'Empty'
  | 'Loading'
  | 'Playing'
  | 'Looping'
  | 'Paused'
  | 'Cued'
  | 'Searching'
  | 'Ended';

export interface ProLinkDeckState {
  deviceId: number;
  deviceName: string;
  playState: ProLinkPlayStateLabel;
  isPlaying: boolean;
  isOnAir: boolean;
  isMaster: boolean;
  isSync: boolean;
  trackBpm: number;
  effectiveBpm: number;
  pitchPercent: number;
  beat: number;
  beatInMeasure: number;
  faderPosition: number;
  mixerShare: number;
  track: ProLinkTrackMetadata | null;
  loadedAt: number | null;
  onAirSince: number | null;
}

export interface ProLinkBeatEvent {
  deviceId: number;
  bpm: number;
  beatInMeasure: number;
  beat: number;
  isMaster: boolean;
  isOnAir: boolean;
  timestamp: number;
}

export interface ProLinkTrackLoadedEvent {
  deviceId: number;
  deviceName: string;
  isOnAir: boolean;
  track: ProLinkTrackMetadata;
  timestamp: number;
}

export interface ProLinkConnectOptions {
  interfaceName?: string;
  vcdjId?: number | 'auto';
  passiveMode?: boolean;
}

export type ProLinkConnectionStatus =
  | 'offline'
  | 'connecting'
  | 'online'
  | 'connected'
  | 'simulated'
  | 'error';

export interface ProLinkSnapshot {
  status: ProLinkConnectionStatus;
  error: string | null;
  selectedInterface: string | null;
  selectedIp: string | null;
  vcdjId: number;
  vcdjSetting: number | 'auto';
  passiveMode: boolean;
  devices: ProLinkDeviceInfo[];
  decks: Record<number, ProLinkDeckState>;
  masterBpm: number;
  onAirDeviceId: number | null;
  nextCueDeviceId: number | null;
  simulatorActive: boolean;
}

export type ProLinkSimAction =
  | { type: 'loadNext'; deviceId: number }
  | { type: 'toggleOnAir'; deviceId: number }
  | { type: 'swapOnAir' }
  | { type: 'setFader'; deviceId: number; value: number }
  | { type: 'setBpm'; bpm: number }
  | { type: 'togglePlay'; deviceId: number };

export interface ProLinkSearchQueryPayload {
  title: string;
  artist: string;
  album?: string;
  coverArt?: string;
}

export interface LuminaElectronAPI {
  listenDjay: (port: number | null) => Promise<void>;
  onDjayFrame: (callback: (frame: DjayFrame | null) => void) => () => void;
  toggleOutputWindow: (displayId?: number) => Promise<boolean>;
  getDisplays: () => Promise<DisplayInfo[]>;
  onOutputStatusChanged: (callback: (isOpen: boolean) => void) => () => void;
  getVersions: () => Promise<{ electron: string; chrome: string; node: string }>;
  getAppMetrics: () => Promise<AppMetrics>;
  openLocalVideoDialog: () => Promise<LocalMediaResult | null>;
  openImageFilesDialog: () => Promise<LocalMediaResult[]>;
  registerLocalVideo: (filePath: string) => Promise<LocalMediaResult>;
  resolveStreamUrl: (url: string, autoVj?: boolean) => Promise<ResolvedStreamResult>;
  getCookieAuth: () => Promise<CookieAuthConfig>;
  setCookieAuth: (config: CookieAuthConfig) => Promise<CookieAuthConfig>;
  pickCookiesFile: () => Promise<CookieAuthConfig | null>;
  savePastedCookies: (rawText: string) => Promise<CookieAuthConfig>;
  syncFirefoxCookies: () => Promise<CookieAuthConfig>;
  exportCookiesFile: () => Promise<string | null>;
  clearCookies: () => Promise<CookieAuthConfig>;
  openExternalUrl: (url: string) => Promise<boolean>;
  openLoginWindow: (site: 'youtube' | 'bilibili') => Promise<boolean>;
  onCookieAuthUpdated: (callback: (config: CookieAuthConfig) => void) => () => void;
  listCaptureSources: () => Promise<CaptureSourceItem[]>;
  openWebpageCapture: (deckId: string, url: string) => Promise<WebpageCaptureResult>;
  focusWebpageCapture: (deckId: string) => Promise<boolean>;
  controlWebpageCapture: (
    deckId: string,
    action: 'play' | 'pause' | 'rate' | 'loop' | 'mute' | 'unmute' | 'seek' | 'volume',
    value?: number | boolean
  ) => Promise<boolean>;
  getWebpageCaptureTime: (
    deckId: string
  ) => Promise<{ currentTime: number; duration: number } | null>;
  onOffscreenFrame: (callback: (frame: OffscreenFramePayload) => void) => () => void;
  ackOffscreenFrame: (deckId: string) => void;
  closeWebpageCapture: (deckId: string) => Promise<boolean>;
  toggleShazamWindow: () => Promise<boolean>;
  onShazamWindowStatus: (callback: (isOpen: boolean) => void) => () => void;
  toggleLayersWindow: () => Promise<boolean>;
  onLayersWindowStatus: (callback: (isOpen: boolean) => void) => () => void;
  recognizeShazamWav: (wavBytes: Uint8Array) => Promise<ShazamTrackResult>;
  searchAnisongVideos: (
    title: string,
    artist: string,
    customQuery?: string,
    album?: string
  ) => Promise<AnisongCandidate[]>;
  sendShazamToDeck: (
    deckId: string,
    url: string,
    title: string,
    meta?: ShazamDeckImportMeta
  ) => Promise<boolean>;
  setShazamAppMuted: (muted: boolean) => Promise<boolean>;
  onShazamImportToDeck: (
    callback: (payload: ShazamDeckImportPayload) => void
  ) => () => void;
  listProLinkInterfaces: (includeVirtual?: boolean) => Promise<ProLinkInterfaceInfo[]>;
  getProLinkState: () => Promise<ProLinkSnapshot>;
  connectProLink: (opts?: ProLinkConnectOptions) => Promise<ProLinkSnapshot>;
  disconnectProLink: () => Promise<ProLinkSnapshot>;
  startProLinkSimulator: () => Promise<ProLinkSnapshot>;
  sendProLinkSimAction: (action: ProLinkSimAction) => Promise<ProLinkSnapshot>;
  searchProLinkInShazam: (payload: ProLinkSearchQueryPayload) => Promise<boolean>;
  onProLinkState: (callback: (snapshot: ProLinkSnapshot) => void) => () => void;
  onProLinkBeat: (callback: (beat: ProLinkBeatEvent) => void) => () => void;
  onProLinkTrackLoaded: (
    callback: (ev: ProLinkTrackLoadedEvent) => void
  ) => () => void;
  onShazamProLinkQuery: (
    callback: (payload: ProLinkSearchQueryPayload) => void
  ) => () => void;
}

const api: LuminaElectronAPI = {
  listenDjay: port => ipcRenderer.invoke('djay:listen', port),
  onDjayFrame: callback => {
    const listener = (_event: Electron.IpcRendererEvent, frame: DjayFrame | null) => callback(frame);
    ipcRenderer.on('djay:frame', listener);
    return () => ipcRenderer.removeListener('djay:frame', listener);
  },
  toggleOutputWindow: (displayId?: number) =>
    ipcRenderer.invoke('output:toggle', displayId),
  getDisplays: () => ipcRenderer.invoke('output:get-displays'),
  onOutputStatusChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, isOpen: boolean) => {
      callback(isOpen);
    };
    ipcRenderer.on('output:status-changed', listener);
    return () => ipcRenderer.removeListener('output:status-changed', listener);
  },
  getVersions: () => ipcRenderer.invoke('app:get-versions'),
  getAppMetrics: () => ipcRenderer.invoke('app:get-metrics'),
  openLocalVideoDialog: () => ipcRenderer.invoke('media:open-file-dialog'),
  openImageFilesDialog: () => ipcRenderer.invoke('media:open-image-dialog'),
  registerLocalVideo: (filePath: string) =>
    ipcRenderer.invoke('media:register-local', filePath),
  resolveStreamUrl: (url, autoVj) => ipcRenderer.invoke('media:resolve-url', url, autoVj),
  getCookieAuth: () => ipcRenderer.invoke('media:get-cookie-auth'),
  setCookieAuth: (config: CookieAuthConfig) =>
    ipcRenderer.invoke('media:set-cookie-auth', config),
  pickCookiesFile: () => ipcRenderer.invoke('media:pick-cookies-file'),
  savePastedCookies: (rawText: string) =>
    ipcRenderer.invoke('media:save-pasted-cookies', rawText),
  syncFirefoxCookies: () => ipcRenderer.invoke('media:sync-firefox-cookies'),
  exportCookiesFile: () => ipcRenderer.invoke('media:export-cookies-file'),
  clearCookies: () => ipcRenderer.invoke('media:clear-cookies'),
  openExternalUrl: (url: string) => ipcRenderer.invoke('app:open-external', url),
  openLoginWindow: (site: 'youtube' | 'bilibili') =>
    ipcRenderer.invoke('media:open-login-window', site),
  onCookieAuthUpdated: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      config: CookieAuthConfig
    ) => {
      callback(config);
    };
    ipcRenderer.on('auth:updated', listener);
    return () => ipcRenderer.removeListener('auth:updated', listener);
  },
  listCaptureSources: () => ipcRenderer.invoke('capture:list-sources'),
  openWebpageCapture: (deckId: string, url: string) =>
    ipcRenderer.invoke('capture:open-webpage', deckId, url),
  focusWebpageCapture: (deckId: string) =>
    ipcRenderer.invoke('capture:focus-webpage', deckId),
  controlWebpageCapture: (
    deckId: string,
    action: 'play' | 'pause' | 'rate' | 'loop' | 'mute' | 'unmute' | 'seek' | 'volume',
    value?: number | boolean
  ) => ipcRenderer.invoke('capture:control-webpage', deckId, action, value),
  getWebpageCaptureTime: (deckId: string) =>
    ipcRenderer.invoke('capture:get-webpage-time', deckId),
  onOffscreenFrame: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      frame: OffscreenFramePayload
    ) => {
      callback(frame);
    };
    ipcRenderer.on('capture:offscreen-frame', listener);
    return () => ipcRenderer.removeListener('capture:offscreen-frame', listener);
  },
  ackOffscreenFrame: (deckId: string) =>
    ipcRenderer.send('capture:frame-ack', deckId),
  closeWebpageCapture: (deckId: string) =>
    ipcRenderer.invoke('capture:close-webpage', deckId),
  toggleShazamWindow: () => ipcRenderer.invoke('shazam:toggle-window'),
  onShazamWindowStatus: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, isOpen: boolean) => {
      callback(isOpen);
    };
    ipcRenderer.on('shazam:window-status', listener);
    return () => ipcRenderer.removeListener('shazam:window-status', listener);
  },
  toggleLayersWindow: () => ipcRenderer.invoke('layers:toggle-window'),
  onLayersWindowStatus: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, isOpen: boolean) => {
      callback(isOpen);
    };
    ipcRenderer.on('layers:window-status', listener);
    return () => ipcRenderer.removeListener('layers:window-status', listener);
  },
  recognizeShazamWav: (wavBytes: Uint8Array) =>
    ipcRenderer.invoke('shazam:recognize-wav', wavBytes),
  searchAnisongVideos: (
    title: string,
    artist: string,
    customQuery?: string,
    album?: string
  ) => ipcRenderer.invoke('shazam:search-videos', title, artist, customQuery, album),
  sendShazamToDeck: (
    deckId: string,
    url: string,
    title: string,
    meta?: ShazamDeckImportMeta
  ) => ipcRenderer.invoke('shazam:send-to-deck', deckId, url, title, meta),
  setShazamAppMuted: (muted: boolean) =>
    ipcRenderer.invoke('shazam:set-app-muted', muted),
  onShazamImportToDeck: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: ShazamDeckImportPayload
    ) => {
      callback(payload);
    };
    ipcRenderer.on('shazam:import-to-deck', listener);
    return () => ipcRenderer.removeListener('shazam:import-to-deck', listener);
  },
  listProLinkInterfaces: (includeVirtual = false) =>
    ipcRenderer.invoke('prolink:list-interfaces', includeVirtual),
  getProLinkState: () => ipcRenderer.invoke('prolink:get-state'),
  connectProLink: (opts?: ProLinkConnectOptions) =>
    ipcRenderer.invoke('prolink:connect', opts),
  disconnectProLink: () => ipcRenderer.invoke('prolink:disconnect'),
  startProLinkSimulator: () => ipcRenderer.invoke('prolink:start-simulator'),
  sendProLinkSimAction: (action: ProLinkSimAction) =>
    ipcRenderer.invoke('prolink:sim-action', action),
  searchProLinkInShazam: (payload: ProLinkSearchQueryPayload) =>
    ipcRenderer.invoke('prolink:search-in-shazam', payload),
  onProLinkState: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      snapshot: ProLinkSnapshot
    ) => {
      callback(snapshot);
    };
    ipcRenderer.on('prolink:state', listener);
    return () => ipcRenderer.removeListener('prolink:state', listener);
  },
  onProLinkBeat: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      beat: ProLinkBeatEvent
    ) => {
      callback(beat);
    };
    ipcRenderer.on('prolink:beat', listener);
    return () => ipcRenderer.removeListener('prolink:beat', listener);
  },
  onProLinkTrackLoaded: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      ev: ProLinkTrackLoadedEvent
    ) => {
      callback(ev);
    };
    ipcRenderer.on('prolink:track-loaded', listener);
    return () => ipcRenderer.removeListener('prolink:track-loaded', listener);
  },
  onShazamProLinkQuery: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: ProLinkSearchQueryPayload
    ) => {
      callback(payload);
    };
    ipcRenderer.on('shazam:prolink-query', listener);
    return () => ipcRenderer.removeListener('shazam:prolink-query', listener);
  },
};

contextBridge.exposeInMainWorld('luminaAPI', api);
