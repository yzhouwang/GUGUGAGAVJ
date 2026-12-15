import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { LocalMediaServer } from './mediaServer';

export interface ResolvedStream {
  title: string;
  streamUrl: string;
  duration: number;
  isHls: boolean;
  provider: 'youtube' | 'bilibili' | 'stream';
  artist?: string;
  thumbnail?: string;
}

export type CookieSourceMode = 'none' | 'browser' | 'file';

export type SupportedBrowser =
  | 'edge'
  | 'chrome'
  | 'firefox'
  | 'brave'
  | 'opera'
  | 'vivaldi';

export interface CookieAuthConfig {
  mode: CookieSourceMode;
  browser: SupportedBrowser;
  cookiesFilePath: string;
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function detectProvider(url: string): ResolvedStream['provider'] {
  if (/bilibili\.com|b23\.tv/i.test(url)) return 'bilibili';
  if (/youtube\.com|youtu\.be/i.test(url)) return 'youtube';
  return 'stream';
}

function findYtDlpBinary(): string {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'),
    path.join(process.cwd(), 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
}

interface YtDlpJson {
  title?: string;
  track?: string;
  artist?: string;
  uploader?: string;
  channel?: string;
  thumbnail?: string;
  url?: string;
  duration?: number;
  protocol?: string;
  ext?: string;
  http_headers?: Record<string, string>;
  requested_formats?: Array<{
    url?: string;
    protocol?: string;
    http_headers?: Record<string, string>;
  }>;
}

interface CachedResolveEntry {
  result: ResolvedStream;
  expiresAt: number;
}

const resolveCache = new Map<string, CachedResolveEntry>();
const RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000;

function extractBilibiliCookieFromFile(cookieAuth?: CookieAuthConfig): string {
  if (
    cookieAuth?.mode === 'file' &&
    cookieAuth.cookiesFilePath &&
    fs.existsSync(cookieAuth.cookiesFilePath)
  ) {
    try {
      const pairs: string[] = [];
      const lines = fs.readFileSync(cookieAuth.cookiesFilePath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const parts = t.split('\t');
        if (parts.length >= 7 && parts[0].toLowerCase().includes('bilibili.com')) {
          pairs.push(`${parts[5]}=${parts.slice(6).join('\t')}`);
        }
      }
      if (pairs.length > 0) return pairs.join('; ');
    } catch {
      // Ignore cookie parse error
    }
  }
  return '';
}

function fastHttpsGetJson<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 3500
): Promise<T | null> {
  return new Promise((resolve) => {
    const req = https.get(url, { headers, timeout: timeoutMs }, (res) => {
      if ((res.statusCode ?? 0) >= 400) {
        res.resume();
        resolve(null);
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
        } catch {
          resolve(null);
        }
      });
      res.on('error', () => resolve(null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

/**
 * Ultra-fast (~300ms) native Bilibili DASH resolver when Bilibili cookies are available,
 * skipping cold 23MB yt-dlp.exe PyInstaller unpacking. Falls back seamlessly to yt-dlp
 * whenever <720p H.264 or cookies aren't present.
 */
async function tryFastBilibiliResolve(
  rawUrl: string,
  mediaServer: LocalMediaServer,
  cookieAuth?: CookieAuthConfig
): Promise<ResolvedStream | null> {
  const bvMatch = /\b(BV[0-9A-Za-z]{10})\b/.exec(rawUrl);
  if (!bvMatch?.[1]) return null;
  const cookieHeader = extractBilibiliCookieFromFile(cookieAuth);
  if (!cookieHeader || !/SESSDATA=/i.test(cookieHeader)) return null;

  const bvid = bvMatch[1];
  const apiHeaders: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    Referer: 'https://www.bilibili.com/',
    Origin: 'https://www.bilibili.com',
    Cookie: cookieHeader,
  };

  const view = await fastHttpsGetJson<{
    code?: number;
    data?: {
      title?: string;
      duration?: number;
      cid?: number;
      pic?: string;
      owner?: { name?: string };
    };
  }>(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, apiHeaders);
  const cid = view?.data?.cid;
  if (view?.code !== 0 || !cid) return null;

  const play = await fastHttpsGetJson<{
    code?: number;
    data?: {
      dash?: {
        video?: Array<{
          height?: number;
          codecs?: string;
          baseUrl?: string;
          base_url?: string;
          backupUrl?: string[];
          backup_url?: string[];
        }>;
        audio?: Array<{
          bandwidth?: number;
          baseUrl?: string;
          base_url?: string;
          backupUrl?: string[];
          backup_url?: string[];
        }>;
      };
    };
  }>(
    `https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=${cid}&qn=80&fnval=16&fourk=0`,
    apiHeaders
  );
  if (play?.code !== 0 || !play.data?.dash?.video?.length || !play.data?.dash?.audio?.length) {
    return null;
  }

  // Prefer official UPOS/Akamai CDN over flaky PCDN (*.mcdn.bilivideo.cn / *.szbdyd.com)
  const pickBestCdnUrl = (item?: {
    baseUrl?: string;
    base_url?: string;
    backupUrl?: string[];
    backup_url?: string[];
  }): string | undefined => {
    if (!item) return undefined;
    const candidates = [
      item.baseUrl,
      item.base_url,
      ...(item.backupUrl ?? []),
      ...(item.backup_url ?? []),
    ].filter((u): u is string => Boolean(u));
    const nonPcdn = candidates.find(
      (u) => !/(?:mcdn\.bilivideo|szbdyd\.com|pcdn)/i.test(u)
    );
    return nonPcdn ?? candidates[0];
  };

  // Strictly pick <=1080p H.264 (avc1) video + best AAC/M4A audio
  const avcVideos = play.data.dash.video
    .filter((v) => (v.codecs ?? '').toLowerCase().startsWith('avc1') && (v.height ?? 0) <= 1080)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  const bestVideo = avcVideos[0];
  if (!bestVideo || (bestVideo.height ?? 0) < 720) return null;

  const bestAudio = [...play.data.dash.audio].sort(
    (a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0)
  )[0];
  const vUrl = pickBestCdnUrl(bestVideo);
  const aUrl = pickBestCdnUrl(bestAudio);
  if (!vUrl || !aUrl) return null;

  const streamHeaders: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    Referer: 'https://www.bilibili.com/',
  };
  const streamUrl = mediaServer.registerDashMux(vUrl, aUrl, streamHeaders);
  return {
    title: view.data?.title || bvid,
    streamUrl,
    duration: Number(view.data?.duration ?? 0),
    isHls: false,
    provider: 'bilibili',
    artist: view.data?.owner?.name || undefined,
    thumbnail: view.data?.pic || undefined,
  };
}

export async function resolveOnlineStream(
  rawUrl: string,
  mediaServer: LocalMediaServer,
  cookieAuth?: CookieAuthConfig,
  autoVj = false
): Promise<ResolvedStream> {
  const trimmed = rawUrl.trim();
  const provider = detectProvider(trimmed);
  const cacheKey = `${trimmed}|${cookieAuth?.mode ?? 'none'}|${cookieAuth?.browser ?? ''}|${
    cookieAuth?.cookiesFilePath ?? ''
  }`;
  const cached = resolveCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  // Direct media links (.mp4 / .webm / .m3u8) can bypass yt-dlp and go straight through local CORS proxy
  if (/\.(mp4|webm|m3u8)(\?.*)?$/i.test(trimmed)) {
    const isHls = /\.m3u8(\?.*)?$/i.test(trimmed);
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const proxied = isHls ? trimmed : mediaServer.registerProxy(trimmed, headers);
    return {
      title: path.basename(new URL(trimmed).pathname) || trimmed,
      streamUrl: proxied,
      duration: 0,
      isHls,
      provider,
    };
  }

  // Fast path (~300ms): native Bilibili 1080p H.264 DASH resolve without cold yt-dlp.exe unpack
  if (provider === 'bilibili') {
    const fastBili = await tryFastBilibiliResolve(trimmed, mediaServer, cookieAuth);
    if (fastBili) {
      resolveCache.set(cacheKey, {
        result: fastBili,
        expiresAt: Date.now() + RESOLVE_CACHE_TTL_MS,
      });
      return fastBili;
    }
  }

  const ytDlpBin = findYtDlpBinary();
  // Strictly prefer H.264 (avc1) <=1080p + AAC/M4A so Chromium decodes 100% via GPU
  // without HEVC 10-bit black screens (Bilibili 4K) or broken AV1 mid-stream seeking (YouTube)
  const formatSelector =
    provider === 'bilibili'
      ? 'bestvideo[height<=1080][vcodec^=avc]+bestaudio[ext=m4a]/bestvideo[height<=1080][vcodec^=avc]+bestaudio/best[height<=1080][vcodec^=avc][acodec!=none]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best'
      : 'bestvideo[height<=1080][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=1080][vcodec^=avc]+bestaudio/best[height<=1080][vcodec^=avc][acodec!=none]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best';

  const args = [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--no-check-certificates',
    '--socket-timeout',
    '10',
    '-f',
    formatSelector,
  ];

  if (provider === 'bilibili') {
    args.push('--referer', 'https://www.bilibili.com/', '--user-agent', DEFAULT_USER_AGENT);
  }

  // Optional user-configured authentication cookies
  if (cookieAuth?.mode === 'browser' && cookieAuth.browser) {
    args.push('--cookies-from-browser', cookieAuth.browser);
  } else if (
    cookieAuth?.mode === 'file' &&
    cookieAuth.cookiesFilePath &&
    fs.existsSync(cookieAuth.cookiesFilePath)
  ) {
    args.push('--cookies', cookieAuth.cookiesFilePath);
  }

  args.push(trimmed);

  // On macOS, simultaneous standalone yt-dlp cold starts can exceed 25s.
  // Auto VJ allows one longer attempt, then switches to a different candidate.
  const timeoutMs = autoVj ? 45000 : 25000;
  const runYtDlp = () =>
    new Promise<YtDlpJson>((resolve, reject) => {
      const proc = spawn(ytDlpBin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      if (proc.pid) {
        try {
          os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
        } catch {
          // Ignore priority error
        }
      }
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          if (!proc.killed) proc.kill('SIGTERM');
          reject(new Error(`yt-dlp timed out while resolving stream URL (${timeoutMs / 1000}s).`));
        }
      }, timeoutMs);

      proc.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      proc.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `yt-dlp not found (${err.message}). Install yt-dlp in PATH or place it in ./bin/.`
          )
        );
      });

      proc.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
          return;
        }
        try {
          resolve(JSON.parse(stdout) as YtDlpJson);
        } catch (e) {
          reject(new Error(`Failed to parse yt-dlp metadata: ${(e as Error).message}`));
        }
      });
    });

  // Auto-retry once on transient YouTube/Bilibili handshake or edge hiccup so 1-click deck import always succeeds
  let info: YtDlpJson;
  try {
    info = await runYtDlp();
  } catch (err) {
    if (autoVj) throw err;
    await new Promise((r) => setTimeout(r, 400));
    info = await runYtDlp();
  }

  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    ...(info.http_headers ?? info.requested_formats?.[0]?.http_headers ?? {}),
  };

  // Enforce Bilibili anti-hotlink Referer
  if (provider === 'bilibili') {
    headers['Referer'] = 'https://www.bilibili.com/';
  }

  const metaArtist = info.artist || info.channel || info.uploader || '';
  const metaThumb = info.thumbnail || '';

  // Case 1: Separate 1080p DASH video + audio streams -> zero-transcode real-time FFmpeg muxer
  if (
    info.requested_formats &&
    info.requested_formats.length >= 2 &&
    info.requested_formats[0]?.url &&
    info.requested_formats[1]?.url
  ) {
    const streamUrl = mediaServer.registerDashMux(
      info.requested_formats[0].url,
      info.requested_formats[1].url,
      headers
    );
    const resolved: ResolvedStream = {
      title: info.title ?? trimmed,
      streamUrl,
      duration: Number(info.duration ?? 0),
      isHls: false,
      provider,
      artist: metaArtist || undefined,
      thumbnail: metaThumb || undefined,
    };
    resolveCache.set(cacheKey, {
      result: resolved,
      expiresAt: Date.now() + RESOLVE_CACHE_TTL_MS,
    });
    return resolved;
  }

  // Case 2: Single muxed progressive MP4/WebM or HLS stream
  const directUrl = info.url ?? info.requested_formats?.[0]?.url;
  if (!directUrl) {
    throw new Error('yt-dlp returned no playable stream URL.');
  }

  const protocol = info.protocol ?? info.requested_formats?.[0]?.protocol ?? '';
  const isHls = protocol.includes('m3u8') || /\.m3u8(\?.*)?$/i.test(directUrl);

  // Always route through LocalMediaServer so Chromium WebGL gets clean CORS headers & Range seeking
  const streamUrl = mediaServer.registerProxy(directUrl, headers);

  const resolved: ResolvedStream = {
    title: info.title ?? trimmed,
    streamUrl,
    duration: Number(info.duration ?? 0),
    isHls,
    provider,
    artist: metaArtist || undefined,
    thumbnail: metaThumb || undefined,
  };
  resolveCache.set(cacheKey, {
    result: resolved,
    expiresAt: Date.now() + RESOLVE_CACHE_TTL_MS,
  });
  return resolved;
}
