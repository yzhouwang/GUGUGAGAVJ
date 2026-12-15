import type { LuminaElectronAPI } from '../../electron/preload';
import type { DjayDeck } from './model';

export interface Mapping {
  file?: string;
  url?: string;
  offset: number;
}

export interface Preferences {
  port: number;
  online: boolean;
  fallback: string;
  songs: Record<string, Mapping>;
}

export interface VideoChoice {
  file?: string;
  url?: string;
  fallback?: boolean;
}

export function allowedVideo(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password &&
      /^(?:(?:www\.|m\.)?(?:youtube\.com|bilibili\.com)|youtu\.be)$/.test(u.hostname);
  } catch {
    return false;
  }
}

// Lazy iteration means a valid local assignment never sends track metadata
// to a search provider, and a good first stream stops all further resolution.
export async function* choices(
  api: Pick<LuminaElectronAPI, 'searchAnisongVideos'>,
  song: DjayDeck, mapping: Mapping | undefined, online: boolean, fallback: string
): AsyncGenerator<VideoChoice> {
  if (mapping?.file) yield { file: mapping.file };
  if (online) {
    if (mapping?.url && allowedVideo(mapping.url)) yield { url: mapping.url };
    const seen = new Set([mapping?.url]);
    const results = await api.searchAnisongVideos(song.title, song.artist, undefined, song.album)
      .catch(() => []);
    const ranked = results.sort((a, b) => b.score - a.score).filter(candidate => {
      if (seen.has(candidate.url) || !allowedVideo(candidate.url)) return false;
      seen.add(candidate.url);
      return true;
    });
    // Keep the highest score first. A provider outage should not block every retry.
    const alternate = ranked.findIndex(item => item.platform !== ranked[0].platform);
    if (alternate > 1) ranked.splice(1, 0, ...ranked.splice(alternate, 1));
    for (const candidate of ranked.slice(0, 3)) yield { url: candidate.url };
  }
  if (fallback && fallback !== mapping?.file) yield { file: fallback, fallback: true };
}
