import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, nativeTheme, powerSaveBlocker, screen, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DjayReceiver } from './services/djayOsc';
import { LocalMediaServer } from './services/mediaServer';
import {
  resolveOnlineStream,
  type CookieAuthConfig,
} from './services/streamResolver';
import { shazamWorkerClient } from './services/shazamWorkerClient';
import {
  proLinkService,
  type ProLinkBeatEvent,
  type ProLinkConnectOptions,
  type ProLinkSimAction,
  type ProLinkSnapshot,
  type ProLinkTrackLoadedEvent,
} from './services/ProLinkService';

// Enable hardware-accelerated GPU video decode, zero-copy GPU textures, and smooth frame pacing
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('enable-accelerated-video-encode');
app.commandLine.appendSwitch('enable-gpu-memory-buffer-video-frames');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-media-suspend');
// Prevent Windows 10/11 & macOS from suspending Chromium rendering/video decode when minimized or occluded
app.commandLine.appendSwitch(
  'disable-features',
  'CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,ThrottleDisplayNoneAndVisibilityHiddenCrossOriginIframes,BackgroundVideoTrackOptimization'
);
// Generous V8 heap ceiling avoids premature major Mark-Sweep-Compact GC frame-drop pauses
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=1024');

if (process.platform === 'win32') {
  // Force ANGLE D3D11 + D3D11VA hardware video decoding (NVDEC / QuickSync / AMD VCN)
  // so decoded video frames copy GPU-to-GPU straight into WebGL2 textures without CPU readback.
  app.commandLine.appendSwitch('use-angle', 'd3d11');
  app.commandLine.appendSwitch(
    'enable-hardware-overlays',
    'single-fullscreen,single-on-top,underlay'
  );
  app.commandLine.appendSwitch(
    'enable-features',
    'D3D11VideoDecoder,PlatformHEVCDecoderSupport,CanvasOopRasterization,DirectCompositionVideoOverlays'
  );
} else if (process.platform === 'linux') {
  app.commandLine.appendSwitch(
    'enable-features',
    'VaapiVideoDecoder,PlatformHEVCDecoderSupport,CanvasOopRasterization'
  );
} else {
  app.commandLine.appendSwitch(
    'enable-features',
    'PlatformHEVCDecoderSupport,CanvasOopRasterization'
  );
}

let mainWindow: BrowserWindow | null = null;
let outputWindow: BrowserWindow | null = null;
let loginWindow: BrowserWindow | null = null;
let shazamWindow: BrowserWindow | null = null;
let layersWindow: BrowserWindow | null = null;
let outputPowerBlockerId: number | null = null;
const captureWindows = new Map<string, BrowserWindow>();
const captureInFlight = new Map<string, number>();
const mediaServer = new LocalMediaServer();
const djay = new DjayReceiver();

const AUTH_PARTITION = 'persist:stream-auth';
const LOGIN_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DEFAULT_COOKIE_AUTH: CookieAuthConfig = {
  mode: 'none',
  browser: 'edge',
  cookiesFilePath: '',
};

let cookieAuthConfig: CookieAuthConfig = { ...DEFAULT_COOKIE_AUTH };

function getAuthConfigPath(): string {
  return path.join(app.getPath('userData'), 'stream-auth.json');
}

function loadCookieAuthConfig(): void {
  try {
    const file = getAuthConfigPath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<CookieAuthConfig>;
      cookieAuthConfig = { ...DEFAULT_COOKIE_AUTH, ...parsed };
    }
  } catch {
    cookieAuthConfig = { ...DEFAULT_COOKIE_AUTH };
  }
}

function saveCookieAuthConfig(next: CookieAuthConfig): void {
  cookieAuthConfig = { ...DEFAULT_COOKIE_AUTH, ...next };
  try {
    fs.writeFileSync(
      getAuthConfigPath(),
      JSON.stringify(cookieAuthConfig, null, 2),
      'utf8'
    );
  } catch {
    // Ignore persistence errors
  }
}

function inspectCookiesFile(filePath: string): {
  loaded: boolean;
  totalCount: number;
  hasYouTube: boolean;
  hasBilibili: boolean;
} {
  if (!filePath || !fs.existsSync(filePath)) {
    return { loaded: false, totalCount: 0, hasYouTube: false, hasBilibili: false };
  }
  try {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    let totalCount = 0;
    let hasYouTube = false;
    let hasBilibili = false;
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const parts = t.split('\t');
      if (parts.length < 7) continue;
      totalCount++;
      const domain = parts[0].toLowerCase();
      if (domain.includes('youtube.com') || domain.includes('google.com')) {
        hasYouTube = true;
      }
      if (domain.includes('bilibili.com') || domain.includes('biligame.com')) {
        hasBilibili = true;
      }
    }
    return {
      loaded: totalCount > 0,
      totalCount,
      hasYouTube,
      hasBilibili,
    };
  } catch {
    return { loaded: false, totalCount: 0, hasYouTube: false, hasBilibili: false };
  }
}

function getCookieAuthWithStatus() {
  const status =
    cookieAuthConfig.mode === 'file'
      ? inspectCookiesFile(cookieAuthConfig.cookiesFilePath)
      : {
          loaded: cookieAuthConfig.mode === 'browser',
          totalCount: 0,
          hasYouTube: cookieAuthConfig.mode === 'browser',
          hasBilibili: cookieAuthConfig.mode === 'browser',
        };
  return { ...cookieAuthConfig, status };
}

function findYtDlpForSync(): string {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'),
    path.join(process.cwd(), 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
}

async function importCookiesFileIntoAuthSession(filePath: string): Promise<void> {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    const authSession = session.fromPartition(AUTH_PARTITION);
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split(/\r?\n/);

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split('\t');
      if (parts.length < 7) continue;

      const [domain, , cookiePath, secureStr, expiryStr, name, ...valueParts] = parts;
      const value = valueParts.join('\t');
      const secure = secureStr.toUpperCase() === 'TRUE';
      const host = domain.startsWith('.') ? domain.slice(1) : domain;
      if (!host || !name) continue;

      const expiry = Number(expiryStr);
      await authSession.cookies
        .set({
          url: `${secure ? 'https' : 'http'}://${host}${cookiePath || '/'}`,
          name,
          value,
          domain,
          path: cookiePath || '/',
          secure,
          expirationDate: Number.isFinite(expiry) && expiry > 0 ? expiry : undefined,
        })
        .catch(() => {});
    }
  } catch {
    // Ignore malformed cookie lines
  }
}

async function exportAuthSessionCookies(): Promise<CookieAuthConfig> {
  const authSession = session.fromPartition(AUTH_PARTITION);
  const cookies = await authSession.cookies.get({});
  const lines = ['# Netscape HTTP Cookie File', '# Exported by LuminaVJ'];

  for (const c of cookies) {
    if (!c.domain || !c.name) continue;
    const domain = c.domain;
    const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const cookiePath = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0;
    lines.push(
      `${domain}\t${includeSubdomains}\t${cookiePath}\t${secure}\t${expiry}\t${c.name}\t${c.value}`
    );
  }

  const outPath = path.join(app.getPath('userData'), 'lumina-cookies.txt');
  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');

  saveCookieAuthConfig({
    ...cookieAuthConfig,
    mode: 'file',
    cookiesFilePath: outPath,
  });

  mainWindow?.webContents.send('auth:updated', getCookieAuthWithStatus());
  return cookieAuthConfig;
}

function openBuiltInLoginWindow(site: 'youtube' | 'bilibili'): void {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return;
  }

  const targetUrl =
    site === 'bilibili'
      ? 'https://www.bilibili.com/'
      : 'https://www.youtube.com/';

  loginWindow = new BrowserWindow({
    width: 1024,
    height: 760,
    title:
      site === 'bilibili'
        ? 'GUGUGAGAVJ — Bilibili Login (Close window after signing in)'
        : 'GUGUGAGAVJ — YouTube Login (Close window after signing in)',
    autoHideMenuBar: true,
    webPreferences: {
      partition: AUTH_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  loginWindow.webContents.setUserAgent(LOGIN_USER_AGENT);
  void loginWindow.loadURL(targetUrl);

  loginWindow.on('closed', () => {
    loginWindow = null;
    void exportAuthSessionCookies();
  });
}

const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL'];
const DIST_PATH = path.join(__dirname, '../dist');

function getAppIconPath(): string {
  const candidates = [
    path.join(DIST_PATH, 'app-icon.png'),
    path.join(process.cwd(), 'public', 'app-icon.png'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 920,
    minHeight: 520,
    icon: getAppIconPath(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181c24' : '#e4e9f2',
    title: 'GUGUGAGAVJ / ググガガVJ',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Keep decks running smoothly even when focus moves to external monitor or other apps
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setBackgroundThrottling(false);
  mainWindow.webContents.on('did-start-loading', () => djay.stop());
  mainWindow.webContents.on('render-process-gone', () => djay.stop());

  if (VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(DIST_PATH, 'index.html'));
  }

  mainWindow.on('closed', () => {
    djay.stop();
    mainWindow = null;
    if (outputWindow && !outputWindow.isDestroyed()) {
      outputWindow.close();
    }
    if (shazamWindow && !shazamWindow.isDestroyed()) {
      shazamWindow.close();
    }
    if (layersWindow && !layersWindow.isDestroyed()) {
      layersWindow.close();
    }
    for (const win of captureWindows.values()) {
      if (!win.isDestroyed()) win.close();
    }
    captureWindows.clear();
  });
}

function createOrToggleShazamWindow(): boolean {
  if (shazamWindow && !shazamWindow.isDestroyed()) {
    shazamWindow.close();
    shazamWindow = null;
    return false;
  }

  shazamWindow = new BrowserWindow({
    width: 480,
    height: 680,
    minWidth: 420,
    minHeight: 540,
    icon: getAppIconPath(),
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181c24' : '#e4e9f2',
    title: 'GUGUGAGAVJ / ググガガVJ — Shazam',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const shazamUrl = VITE_DEV_SERVER_URL
    ? `${VITE_DEV_SERVER_URL}#shazam`
    : `file://${path.join(DIST_PATH, 'index.html')}#shazam`;

  void shazamWindow.loadURL(shazamUrl);

  // Lazily pre-warm the persistent Shazam daemon in the isolated low-priority UtilityProcess
  // right after the window renders so clicking "Listen" has ZERO PyInstaller unpack or CPU spike.
  const warmupTimer = setTimeout(() => {
    if (shazamWindow && !shazamWindow.isDestroyed()) {
      shazamWorkerClient.warmup();
    }
  }, 450);

  shazamWindow.on('closed', () => {
    clearTimeout(warmupTimer);
    shazamWindow = null;
    shazamWorkerClient.shutdownDaemon();
    mainWindow?.webContents.send('shazam:window-status', false);
  });

  return true;
}

function createOrToggleLayersWindow(): boolean {
  if (layersWindow && !layersWindow.isDestroyed()) {
    layersWindow.close();
    layersWindow = null;
    return false;
  }

  layersWindow = new BrowserWindow({
    width: 480,
    height: 700,
    minWidth: 420,
    minHeight: 540,
    icon: getAppIconPath(),
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181c24' : '#e4e9f2',
    title: 'GUGUGAGAVJ / ググガガVJ — Image Layers',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const layersUrl = VITE_DEV_SERVER_URL
    ? `${VITE_DEV_SERVER_URL}#layers`
    : `file://${path.join(DIST_PATH, 'index.html')}#layers`;

  void layersWindow.loadURL(layersUrl);

  layersWindow.on('closed', () => {
    layersWindow = null;
    mainWindow?.webContents.send('layers:window-status', false);
  });

  return true;
}

function createOrToggleOutputWindow(preferredDisplayId?: number): boolean {
  if (outputWindow && !outputWindow.isDestroyed()) {
    outputWindow.close();
    outputWindow = null;
    return false;
  }

  // Use user-selected display if provided; otherwise prefer secondary display (projector / LED wall)
  const displays = screen.getAllDisplays();
  const primaryDisplay = screen.getPrimaryDisplay();
  const targetDisplay =
    (preferredDisplayId !== undefined
      ? displays.find((d) => d.id === preferredDisplayId)
      : undefined) ??
    displays.find((d) => d.id !== primaryDisplay.id) ??
    primaryDisplay;

  outputWindow = new BrowserWindow({
    x: targetDisplay.bounds.x,
    y: targetDisplay.bounds.y,
    width: targetDisplay.bounds.width,
    height: targetDisplay.bounds.height,
    frame: false,
    icon: getAppIconPath(),
    fullscreen: displays.length > 1 || targetDisplay.id !== primaryDisplay.id,
    backgroundColor: '#000000',
    title: 'GUGUGAGAVJ / ググガガVJ — Program Output',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  if (outputPowerBlockerId === null) {
    outputPowerBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  }

  outputWindow.webContents.setBackgroundThrottling(false);

  const outputUrl = VITE_DEV_SERVER_URL
    ? `${VITE_DEV_SERVER_URL}#output`
    : `file://${path.join(DIST_PATH, 'index.html')}#output`;

  outputWindow.loadURL(outputUrl);

  outputWindow.on('closed', () => {
    outputWindow = null;
    if (outputPowerBlockerId !== null && powerSaveBlocker.isStarted(outputPowerBlockerId)) {
      powerSaveBlocker.stop(outputPowerBlockerId);
    }
    outputPowerBlockerId = null;
    mainWindow?.webContents.send('output:status-changed', false);
  });

  return true;
}

function registerIpcHandlers(): void {
  ipcMain.handle('output:toggle', (_event, displayId?: number) => {
    const isOpen = createOrToggleOutputWindow(displayId);
    mainWindow?.webContents.send('output:status-changed', isOpen);
    return isOpen;
  });

  ipcMain.handle('output:get-displays', () => {
    return screen.getAllDisplays().map((d, index) => ({
      id: d.id,
      label: d.label || `Display ${index + 1}`,
      width: d.bounds.width,
      height: d.bounds.height,
      primary: d.id === screen.getPrimaryDisplay().id,
    }));
  });

  // ShazamIO Floating Window & Anisong Matcher IPC (never auto-launched)
  ipcMain.handle('shazam:toggle-window', () => {
    const isOpen = createOrToggleShazamWindow();
    mainWindow?.webContents.send('shazam:window-status', isOpen);
    return isOpen;
  });

  // Independent Multi-Image / Transparent PNG Overlay Layers Floating Window
  ipcMain.handle('layers:toggle-window', () => {
    const isOpen = createOrToggleLayersWindow();
    mainWindow?.webContents.send('layers:window-status', isOpen);
    return isOpen;
  });

  ipcMain.handle('media:open-image-dialog', async (event) => {
    const parentWin = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    if (!parentWin) return [];
    const result = await dialog.showOpenDialog(parentWin, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Images & Transparent PNG',
          extensions: ['png', 'webp', 'gif', 'jpg', 'jpeg', 'svg', 'bmp'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return [];
    return result.filePaths.map((filePath) => {
      const registered = mediaServer.registerLocalFile(filePath);
      return {
        fileName: path.basename(filePath),
        filePath,
        streamUrl: registered.url,
        needsRemux: false,
      };
    });
  });

  ipcMain.handle('shazam:recognize-wav', async (_event, wavBytes: Uint8Array) => {
    return shazamWorkerClient.recognizeAudioWav(wavBytes);
  });

  ipcMain.handle(
    'shazam:search-videos',
    async (_event, title: string, artist: string, customQuery?: string, album?: string) => {
      return shazamWorkerClient.searchAnisongVideos(
        title,
        artist,
        customQuery,
        cookieAuthConfig,
        album
      );
    }
  );

  ipcMain.handle(
    'shazam:send-to-deck',
    (
      _event,
      deckId: string,
      url: string,
      title: string,
      meta?: { title?: string; artist?: string; artworkDataUrl?: string }
    ) => {
      mainWindow?.webContents.send('shazam:import-to-deck', {
        deckId,
        url,
        title,
        meta,
      });
      return true;
    }
  );

  // Mute LuminaVJ's own playback during Shazam recording so mic/loopback never captures own decks
  ipcMain.handle('shazam:set-app-muted', (_event, muted: boolean) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setAudioMuted(muted);
    }
    for (const win of captureWindows.values()) {
      if (!win.isDestroyed()) {
        win.webContents.setAudioMuted(muted);
      }
    }
    return true;
  });

  ipcMain.handle('app:get-versions', () => ({
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  }));

  ipcMain.handle('app:get-metrics', () => {
    const metrics = app.getAppMetrics();
    let totalCpu = 0;
    let totalMemKb = 0;
    for (const proc of metrics) {
      totalCpu += proc.cpu.percentCPUUsage;
      totalMemKb += proc.memory.workingSetSize;
    }
    return {
      cpuPercent: Math.round(totalCpu * 10) / 10,
      memoryMb: Math.round(totalMemKb / 1024),
    };
  });

  ipcMain.handle('djay:listen', async (event, port: number | null) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Main window only');
    if (port === null) return djay.stop();
    await djay.start(port, frame => mainWindow?.webContents.send('djay:frame', frame));
  });

  ipcMain.handle('media:open-file-dialog', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        {
          name: 'Video & Image Files',
          extensions: [
            'mp4',
            'webm',
            'mkv',
            'avi',
            'mov',
            'flv',
            'm4v',
            'ts',
            'ogg',
            'png',
            'jpg',
            'jpeg',
            'webp',
            'gif',
            'bmp',
            'svg',
          ],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    const registered = mediaServer.registerLocalFile(filePath);
    return {
      fileName: path.basename(filePath),
      filePath,
      streamUrl: registered.url,
      needsRemux: registered.needsRemux,
    };
  });

  ipcMain.handle('media:register-local', async (_event, filePath: string) => {
    if (!(await fs.promises.stat(filePath)).isFile()) throw new Error('Missing media file');
    const registered = mediaServer.registerLocalFile(filePath);
    return {
      fileName: path.basename(filePath),
      filePath,
      streamUrl: registered.url,
      needsRemux: registered.needsRemux,
    };
  });

  ipcMain.handle('media:resolve-url', async (_event, url: string, autoVj = false) => {
    return resolveOnlineStream(url, mediaServer, cookieAuthConfig, autoVj);
  });

  ipcMain.handle('media:get-cookie-auth', () => getCookieAuthWithStatus());

  ipcMain.handle('media:set-cookie-auth', async (_event, next: CookieAuthConfig) => {
    saveCookieAuthConfig(next);
    if (next.mode === 'file' && next.cookiesFilePath) {
      await importCookiesFileIntoAuthSession(next.cookiesFilePath);
    }
    const payload = getCookieAuthWithStatus();
    mainWindow?.webContents.send('auth:updated', payload);
    return payload;
  });

  ipcMain.handle('media:pick-cookies-file', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        { name: 'Netscape Cookies File', extensions: ['txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    saveCookieAuthConfig({
      ...cookieAuthConfig,
      mode: 'file',
      cookiesFilePath: result.filePaths[0],
    });
    await importCookiesFileIntoAuthSession(result.filePaths[0]);
    const payload = getCookieAuthWithStatus();
    mainWindow?.webContents.send('auth:updated', payload);
    return payload;
  });

  ipcMain.handle('media:sync-firefox-cookies', async () => {
    const outPath = path.join(app.getPath('userData'), 'lumina-cookies.txt');
    const ytDlp = findYtDlpForSync();

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(
        ytDlp,
        [
          '--cookies-from-browser',
          'firefox',
          '--cookies',
          outPath,
          '--skip-download',
          '--no-warnings',
          'https://www.youtube.com/watch?v=jNQXAC9IVRw',
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        }
      );
      let stderr = '';
      proc.stderr.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
      });
      proc.on('error', (err) => reject(err));
      proc.on('close', (code) => {
        if (code === 0 && fs.existsSync(outPath)) {
          resolve();
        } else {
          reject(
            new Error(
              stderr.trim() ||
                'Failed to read Firefox cookies. Make sure Firefox is installed and signed in.'
            )
          );
        }
      });
    });

    saveCookieAuthConfig({
      ...cookieAuthConfig,
      mode: 'file',
      browser: 'firefox',
      cookiesFilePath: outPath,
    });
    await importCookiesFileIntoAuthSession(outPath);
    const payload = getCookieAuthWithStatus();
    mainWindow?.webContents.send('auth:updated', payload);
    return payload;
  });

  ipcMain.handle('app:open-external', (_event, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return true;
  });

  ipcMain.handle('media:open-login-window', (_event, site: 'youtube' | 'bilibili') => {
    openBuiltInLoginWindow(site);
    return true;
  });

  ipcMain.handle('media:sync-login-cookies', async () => {
    return exportAuthSessionCookies();
  });

  ipcMain.handle('media:save-pasted-cookies', async (_event, rawText: string) => {
    const outPath = path.join(app.getPath('userData'), 'lumina-cookies.txt');
    const content = rawText.trim().startsWith('# Netscape')
      ? `${rawText.trim()}\n`
      : `# Netscape HTTP Cookie File\n${rawText.trim()}\n`;
    fs.writeFileSync(outPath, content, 'utf8');
    saveCookieAuthConfig({
      ...cookieAuthConfig,
      mode: 'file',
      cookiesFilePath: outPath,
    });
    await importCookiesFileIntoAuthSession(outPath);
    const payload = getCookieAuthWithStatus();
    mainWindow?.webContents.send('auth:updated', payload);
    return payload;
  });

  ipcMain.handle('media:export-cookies-file', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export cookies.txt',
      defaultPath: 'lumina-cookies.txt',
      filters: [{ name: 'Netscape Cookies File', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePath) return null;

    if (
      cookieAuthConfig.mode === 'file' &&
      cookieAuthConfig.cookiesFilePath &&
      fs.existsSync(cookieAuthConfig.cookiesFilePath)
    ) {
      fs.copyFileSync(cookieAuthConfig.cookiesFilePath, result.filePath);
    } else {
      await exportAuthSessionCookies();
      if (
        cookieAuthConfig.cookiesFilePath &&
        fs.existsSync(cookieAuthConfig.cookiesFilePath)
      ) {
        fs.copyFileSync(cookieAuthConfig.cookiesFilePath, result.filePath);
      }
    }
    return result.filePath;
  });

  ipcMain.handle('media:clear-cookies', async () => {
    const authSession = session.fromPartition(AUTH_PARTITION);
    await authSession.clearStorageData({ storages: ['cookies'] });
    const internalPath = path.join(app.getPath('userData'), 'lumina-cookies.txt');
    if (fs.existsSync(internalPath)) {
      try {
        fs.unlinkSync(internalPath);
      } catch {
        // Ignore cleanup errors
      }
    }
    saveCookieAuthConfig({ ...DEFAULT_COOKIE_AUTH });
    const payload = getCookieAuthWithStatus();
    mainWindow?.webContents.send('auth:updated', payload);
    return payload;
  });

  // Web Capture: enumerate desktop windows & displays with thumbnails
  ipcMain.handle('capture:list-sources', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['window', 'screen'],
      thumbnailSize: { width: 240, height: 135 },
      fetchWindowIcons: false,
    });
    return sources
      .filter((s) => !s.name.startsWith('LuminaVJ'))
      .map((s) => ({
        id: s.id,
        name: s.name,
        thumbnail: s.thumbnail.toDataURL(),
        isScreen: s.id.startsWith('screen:'),
      }));
  });

  // Web Capture: 100% invisible Offscreen Rendering (zero desktop windows, zero taskbar icons)
  ipcMain.handle(
    'capture:open-webpage',
    async (_event, deckId: string, rawUrl: string) => {
      const existing = captureWindows.get(deckId);
      if (existing && !existing.isDestroyed()) {
        existing.close();
      }

      let targetUrl = rawUrl.trim();
      if (!/^https?:\/\//i.test(targetUrl)) {
        targetUrl = `https://${targetUrl}`;
      }

      const capWin = new BrowserWindow({
        width: 1920,
        height: 1080,
        show: false,
        backgroundColor: '#000000',
        webPreferences: {
          offscreen: true,
          partition: AUTH_PARTITION,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });

      capWin.webContents.setUserAgent(LOGIN_USER_AGENT);
      capWin.webContents.setFrameRate(24);
      captureInFlight.delete(deckId);

      // Stream painted offscreen BGRA frames with IPC backpressure to prevent RAM buildup
      let lastSentTs = 0;
      capWin.webContents.on('paint', (_paintEvent, _dirty, image) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const now = Date.now();
        if (now - lastSentTs < 40) return; // ~24fps smooth & lean
        const pendingSince = captureInFlight.get(deckId) ?? 0;
        if (pendingSince > 0 && now - pendingSince < 200) return;

        const size = image.getSize();
        if (size.width <= 0 || size.height <= 0) return;

        // Render at 1920x1080 so YouTube/Bilibili ABR serves high-bitrate 1080p,
        // then transfer at crisp 1280x720 to cut IPC memory traffic by 55%.
        const outImg =
          size.width > 1280 ? image.resize({ width: 1280, height: 720, quality: 'good' }) : image;
        const outSize = outImg.getSize();
        const bitmap = outImg.toBitmap();

        lastSentTs = now;
        captureInFlight.set(deckId, now);
        mainWindow.webContents.send('capture:offscreen-frame', {
          deckId,
          width: outSize.width,
          height: outSize.height,
          data: bitmap,
        });
      });

      // Cleanly hide surrounding webpage UI chrome (header, sidebar, popups, player bars)
      // and expand the video player to full 100vw x 100vh so only pure 16:9 video is captured.
      capWin.webContents.on('did-finish-load', () => {
        if (capWin.isDestroyed()) return;
        void capWin.webContents.insertCSS(`
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            overflow: hidden !important;
            background: #000 !important;
          }
          /* YouTube chrome & popups */
          #masthead-container,
          #secondary,
          #below,
          #guide,
          ytd-popup-container,
          tp-yt-paper-dialog,
          .ytp-chrome-top,
          .ytp-chrome-bottom,
          .ytp-gradient-top,
          .ytp-gradient-bottom,
          .ytp-ce-element,
          .ytp-watermark,
          /* Bilibili chrome */
          #biliMainHeader,
          .bili-header,
          .right-container,
          .left-container-under-player,
          .video-info-container,
          .bpx-player-control-wrap,
          .bpx-player-top-wrap,
          .bpx-player-sending-area,
          .bpx-player-dialog-wrap,
          .bpx-player-toast-wrap {
            display: none !important;
            opacity: 0 !important;
            pointer-events: none !important;
          }
          #movie_player,
          .html5-video-player,
          #bilibili-player,
          .bpx-player-container,
          .bpx-player-primary-area,
          .bpx-player-video-area,
          .bpx-player-video-perch,
          .bpx-player-video-wrap {
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            width: 100vw !important;
            height: 100vh !important;
            max-width: 100vw !important;
            max-height: 100vh !important;
            z-index: 99999 !important;
            background: #000 !important;
          }
          .html5-video-container,
          .html5-video-player video,
          .bpx-player-video-wrap video,
          .bpx-player-video-wrap bwp-video,
          .bpx-player-video-wrap canvas {
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            width: 100vw !important;
            height: 100vh !important;
            object-fit: contain !important;
            background: #000 !important;
          }
        `);
        void capWin.webContents.executeJavaScript(`
          (() => {
            window.__luminaLoop = true;
            window.__luminaMuted = false;
            window.__luminaVolume = 1;

            if (location.hostname.includes('bilibili.com')) {
              try {
                const key = 'bpx_player_profile';
                const profile = JSON.parse(localStorage.getItem(key) || '{}');
                profile.media = profile.media || {};
                if (profile.media.preferCodecType !== 3) {
                  profile.media.preferCodecType = 3;
                  localStorage.setItem(key, JSON.stringify(profile));
                }
              } catch {}
            }

            const tick = () => {
              const v = document.querySelector('video') || document.querySelector('bwp-video');
              if (!v) return;
              const isYtAd = Boolean(document.querySelector('.ad-showing'));

              if (v.paused && typeof v.play === 'function') {
                v.play().catch(() => {});
              }

              // Keep audio mute/volume synchronized even after player recreates <video>
              if (typeof v.muted === 'boolean' && v.muted !== window.__luminaMuted) {
                v.muted = window.__luminaMuted;
              }
              if (typeof v.volume === 'number' && Math.abs(v.volume - window.__luminaVolume) > 0.01) {
                v.volume = window.__luminaVolume;
              }

              // Smart Loop: rewind 0.35s before end so Bilibili/YouTube never auto-advance to related videos,
              // while NEVER looping YouTube pre-roll ads.
              if (
                window.__luminaLoop &&
                !isYtAd &&
                Number.isFinite(v.duration) &&
                v.duration > 4 &&
                v.currentTime >= v.duration - 0.35
              ) {
                const ytPlayer = document.getElementById('movie_player');
                if (ytPlayer && typeof ytPlayer.seekTo === 'function') {
                  ytPlayer.seekTo(0, true);
                } else {
                  v.currentTime = 0;
                }
                if (typeof v.play === 'function') v.play().catch(() => {});
              }
            };

            setInterval(tick, 200);
          })();
        `);
      });

      // Prevent Bilibili/YouTube from auto-navigating to related videos when looping
      capWin.webContents.on('will-navigate', (navEvent, nextUrl) => {
        if (nextUrl !== targetUrl) {
          navEvent.preventDefault();
        }
      });

      void capWin.loadURL(targetUrl);

      captureWindows.set(deckId, capWin);
      capWin.on('closed', () => {
        if (captureWindows.get(deckId) === capWin) {
          captureWindows.delete(deckId);
        }
      });

      return {
        sourceId: `offscreen:${deckId}`,
        title: `Web: ${new URL(targetUrl).hostname}`,
      };
    }
  );

  ipcMain.handle('capture:focus-webpage', (_event, deckId: string) => {
    const win = captureWindows.get(deckId);
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return true;
    }
    return false;
  });

  ipcMain.handle(
    'capture:control-webpage',
    async (
      _event,
      deckId: string,
      action: 'play' | 'pause' | 'rate' | 'loop' | 'mute' | 'unmute' | 'seek' | 'volume',
      value?: number | boolean
    ) => {
      const win = captureWindows.get(deckId);
      if (!win || win.isDestroyed()) return false;
      const getEl = `(document.querySelector('video') || document.querySelector('bwp-video'))`;
      const scriptMap: Record<string, string> = {
        play: `${getEl}?.play?.()?.catch?.(()=>{})`,
        pause: `${getEl}?.pause?.()`,
        rate: `(() => { const v = ${getEl}; if (v) v.playbackRate = ${Number(value ?? 1)}; })()`,
        loop: `(() => { window.__luminaLoop = ${Boolean(value)}; })()`,
        mute: `(() => { window.__luminaMuted = true; const v = ${getEl}; if (v) v.muted = true; })()`,
        unmute: `(() => { window.__luminaMuted = false; const v = ${getEl}; if (v) v.muted = false; })()`,
        seek: `(() => { const sec = ${Number(value ?? 0)}; if (!Number.isFinite(sec)) return; const yt = document.getElementById('movie_player'); if (yt && typeof yt.seekTo === 'function') { yt.seekTo(sec, true); } else { const v = ${getEl}; if (v) v.currentTime = sec; } })()`,
        volume: `(() => { const vol = Math.max(0, Math.min(1, ${Number(value ?? 1)})); window.__luminaVolume = vol; const v = ${getEl}; if (v) v.volume = vol; })()`,
      };
      const code = scriptMap[action];
      if (code) {
        await win.webContents.executeJavaScript(code).catch(() => {});
      }
      return true;
    }
  );

  ipcMain.handle('capture:get-webpage-time', async (_event, deckId: string) => {
    const win = captureWindows.get(deckId);
    if (!win || win.isDestroyed()) return null;
    try {
      return (await win.webContents.executeJavaScript(`
        (() => {
          const v = document.querySelector('video') || document.querySelector('bwp-video');
          if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return null;
          return { currentTime: v.currentTime, duration: v.duration };
        })();
      `)) as { currentTime: number; duration: number } | null;
    } catch {
      return null;
    }
  });

  ipcMain.on('capture:frame-ack', (_event, deckId: string) => {
    captureInFlight.delete(deckId);
  });

  ipcMain.handle('capture:close-webpage', (_event, deckId: string) => {
    captureInFlight.delete(deckId);
    const win = captureWindows.get(deckId);
    if (win && !win.isDestroyed()) {
      win.close();
    }
    captureWindows.delete(deckId);
    return true;
  });

  // Pioneer DJ / AlphaTheta Pro DJ Link LAN Listener IPC
  proLinkService.on('state', (snapshot: ProLinkSnapshot) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('prolink:state', snapshot);
    }
    if (shazamWindow && !shazamWindow.isDestroyed()) {
      shazamWindow.webContents.send('prolink:state', snapshot);
    }
  });

  proLinkService.on('beat', (beat: ProLinkBeatEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('prolink:beat', beat);
    }
  });

  proLinkService.on('trackLoaded', (ev: ProLinkTrackLoadedEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('prolink:track-loaded', ev);
    }
    if (shazamWindow && !shazamWindow.isDestroyed()) {
      shazamWindow.webContents.send('prolink:track-loaded', ev);
    }
  });

  ipcMain.handle('prolink:list-interfaces', (_event, includeVirtual = false) => {
    return proLinkService.listNetworkInterfaces(Boolean(includeVirtual));
  });

  ipcMain.handle('prolink:get-state', () => {
    return proLinkService.getSnapshot();
  });

  ipcMain.handle('prolink:connect', async (_event, opts?: ProLinkConnectOptions) => {
    return proLinkService.connect(opts ?? {});
  });

  ipcMain.handle('prolink:disconnect', async () => {
    return proLinkService.disconnect();
  });

  ipcMain.handle('prolink:start-simulator', async () => {
    return proLinkService.startSimulator();
  });

  ipcMain.handle('prolink:sim-action', (_event, action: ProLinkSimAction) => {
    return proLinkService.simulatorAction(action);
  });

  // One-click: open (or focus) floating Shazam Anisong matcher and search a CDJ track
  ipcMain.handle(
    'prolink:search-in-shazam',
    (_event, payload: { title: string; artist: string; album?: string; coverArt?: string }) => {
      if (!shazamWindow || shazamWindow.isDestroyed()) {
        createOrToggleShazamWindow();
        mainWindow?.webContents.send('shazam:window-status', true);
        shazamWindow?.webContents.once('did-finish-load', () => {
          shazamWindow?.webContents.send('shazam:prolink-query', payload);
        });
      } else {
        if (shazamWindow.isMinimized()) shazamWindow.restore();
        shazamWindow.focus();
        shazamWindow.webContents.send('shazam:prolink-query', payload);
      }
      return true;
    }
  );
}

app.whenReady().then(async () => {
  // Explicitly allow Web MIDI API access & mic/audio permissions for hardware VJ controllers
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === 'midi' || permission === 'midiSysex' || permission === 'media') {
      return true;
    }
    return true;
  });
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      if (permission === 'midi' || permission === 'midiSysex' || permission === 'media') {
        callback(true);
        return;
      }
      callback(true);
    }
  );

  loadCookieAuthConfig();
  if (cookieAuthConfig.mode === 'file' && cookieAuthConfig.cookiesFilePath) {
    await importCookiesFileIntoAuthSession(cookieAuthConfig.cookiesFilePath);
  }
  await mediaServer.start();
  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  djay.stop();
  void proLinkService.disconnect();
  shazamWorkerClient.stop();
  mediaServer.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
