import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Play,
  Pause,
  Repeat,
  FolderOpen,
  Link2,
  Headphones,
  Volume2,
  VolumeX,
  Upload,
  Sparkles,
  Crop,
  RotateCcw,
  Loader2,
  AlertCircle,
  X,
  ScreenShare,
  ExternalLink,
} from 'lucide-react';
import { clocks } from '../../djay/clock';
import { useVJStore } from '../../store/useVJStore';
import { videoRegistry } from '../../engine/videoRegistry';
import {
  acquireDesktopCaptureStream,
  attachMediaSource,
  type MediaAttachment,
} from '../../engine/mediaLoader';
import { audioEngine } from '../../engine/audioEngine';
import { midiManager } from '../../engine/MidiManager';
import { CaptureSourceModal } from './CaptureSourceModal';
import { MidiLearnable } from '../midi/MidiLearnable';
import type { BlendMode, DeckId } from '../../types/vj';

interface DeckPanelProps {
  deckId: DeckId;
  hidden?: boolean;
  layoutOrientation?: 'horizontal' | 'vertical';
}

const ACCENT_STYLES = {
  cyan: {
    badge: 'bg-neon-cyan/15 text-neon-cyan border-neon-cyan/40',
    dot: 'bg-neon-cyan shadow-neon-cyan',
    ring: 'border-neon-cyan/60',
  },
  magenta: {
    badge: 'bg-neon-magenta/15 text-neon-magenta border-neon-magenta/40',
    dot: 'bg-neon-magenta shadow-neon-magenta',
    ring: 'border-neon-magenta/60',
  },
  amber: {
    badge: 'bg-neon-amber/15 text-neon-amber border-neon-amber/40',
    dot: 'bg-neon-amber shadow-neon-amber',
    ring: 'border-neon-amber/60',
  },
  violet: {
    badge: 'bg-neon-violet/15 text-neon-violet border-neon-violet/40',
    dot: 'bg-neon-violet',
    ring: 'border-neon-violet/60',
  },
} as const;

const BLEND_MODES: BlendMode[] = [
  'normal',
  'add',
  'multiply',
  'screen',
  'difference',
  'exclusion',
];

const PLAYBACK_RATES = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

function isImageFileName(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(name);
}

function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export const DeckPanel: React.FC<DeckPanelProps> = ({
  deckId,
  hidden = false,
  layoutOrientation = 'vertical',
}) => {
  const isHorizontal = layoutOrientation === 'horizontal';
  const { t } = useTranslation();
  const deck = useVJStore((s) => s.decks[deckId]);
  const blackout = useVJStore((s) => s.master.blackout);
  const setDeckSource = useVJStore((s) => s.setDeckSource);
  const clearDeck = useVJStore((s) => s.clearDeck);
  const toggleDeckPlay = useVJStore((s) => s.toggleDeckPlay);
  const toggleDeckLoop = useVJStore((s) => s.toggleDeckLoop);
  const setDeckPlaybackRate = useVJStore((s) => s.setDeckPlaybackRate);
  const setDeckTime = useVJStore((s) => s.setDeckTime);
  const setDeckOpacity = useVJStore((s) => s.setDeckOpacity);
  const setDeckBlendMode = useVJStore((s) => s.setDeckBlendMode);
  const setDeckTransform = useVJStore((s) => s.setDeckTransform);
  const setDeckCrop = useVJStore((s) => s.setDeckCrop);
  const resetDeckGeometry = useVJStore((s) => s.resetDeckGeometry);
  const setDeckFilter = useVJStore((s) => s.setDeckFilter);
  const resetDeckFilters = useVJStore((s) => s.resetDeckFilters);
  const toggleDeckCue = useVJStore((s) => s.toggleDeckCue);
  const toggleDeckMute = useVJStore((s) => s.toggleDeckMute);
  const setDeckGain = useVJStore((s) => s.setDeckGain);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const attachmentRef = useRef<MediaAttachment | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const seekOffsetRef = useRef<number>(0);
  const seekSeqRef = useRef<number>(0);
  const isNativeCachedRef = useRef<boolean>(false);
  const nativeCacheUrlRef = useRef<string | null>(null);
  const pendingNativeSeekTimeRef = useRef<number | null>(null);
  const latestScrubTargetRef = useRef<number | null>(null);
  const knownDurationRef = useRef<number>(0);
  const isScrubbingRef = useRef<boolean>(false);
  const pendingSeekRef = useRef<boolean>(false);
  const seekGraceUntilRef = useRef<number>(0);
  const originalOnlineUrlRef = useRef<string | null>(null);
  const recoveryAttemptRef = useRef<number>(0);
  const recoveryInFlightRef = useRef<boolean>(false);
  const stallTimerRef = useRef<number | null>(null);
  const playRetryTimerRef = useRef<number | null>(null);
  const lastTimeEmitMsRef = useRef<number>(0);
  const lastEmittedTimeRef = useRef<number>(-1);
  const resolveSeqRef = useRef<number>(0);
  const resolveAndLoadUrlRef = useRef<
    (
      url: string,
      overrideMeta?: { title?: string; artist?: string; artworkDataUrl?: string }
    ) => Promise<void>
  >(async () => {});
  const imgDragRef = useRef<{
    mode: 'move' | 'scale';
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
    origScale: number;
    rectW: number;
    rectH: number;
  } | null>(null);
  const [imgDragMode, setImgDragMode] = useState<'move' | 'scale' | null>(null);

  const isOffscreen = deck.sourceUrl.startsWith('capture://offscreen:');
  const isImage = deck.sourceType === 'image';
  const isServerSeekable =
    deck.sourceUrl.includes('/mux?') || deck.needsRemux;

  const [urlInput, setUrlInput] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [showGeometry, setShowGeometry] = useState(false);
  const [showFxEq, setShowFxEq] = useState(false);
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  // Register live video & image elements with the WebGL 2.0 zero-copy texture registry
  useEffect(() => {
    videoRegistry.register(deckId, videoRef.current);
    videoRegistry.registerImage(deckId, imgRef.current);
    return () => {
      videoRegistry.register(deckId, null);
      videoRegistry.registerImage(deckId, null);
    };
  }, [deckId, isImage]);

  // Attach MP4/WebM/Remux/HLS stream cleanly whenever sourceUrl changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (seekTimerRef.current) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }
    seekSeqRef.current++;
    isNativeCachedRef.current = false;
    nativeCacheUrlRef.current = null;
    pendingNativeSeekTimeRef.current = null;
    latestScrubTargetRef.current = null;
    pendingSeekRef.current = false;
    seekOffsetRef.current = 0;

    attachmentRef.current?.destroy();
    if (isImage) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      attachmentRef.current = null;
      return;
    }
    if (deck.djay) {
      resolveSeqRef.current++;
      setIsResolving(false);
      setLoadError(null);
      setFailedUrl(null);
      originalOnlineUrlRef.current = null;
      recoveryAttemptRef.current = 0;
      knownDurationRef.current = deck.duration;
      if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
    }
    attachmentRef.current = attachMediaSource(video, deck.sourceUrl, deck.isHls);

    return () => {
      attachmentRef.current?.destroy();
      attachmentRef.current = null;
    };
  }, [deck.sourceUrl, deck.isHls, isImage]);

  // Helper: true when this deck is NOT currently visible on live Master PGM output
  // so upgrading `/mux` -> `/mux-cache` causes 0-frame flicker on the audience screen.
  const isDeckHiddenFromProgram = (): boolean => {
    const { decks, master } = useVJStore.getState();
    const cur = decks[deckId];
    if (master.blackout || master.masterOpacity <= 0.001) return true;
    if (master.outputSource !== 'PGM') {
      return master.outputSource !== deckId;
    }
    if (master.layoutMode !== 'mix') return false;
    if (cur.opacity <= 0.01) return true;
    if (master.crossfaderLeft !== master.crossfaderRight) {
      if (deckId === master.crossfaderLeft && master.crossfader >= 0.999) return true;
      if (deckId === master.crossfaderRight && master.crossfader <= 0.001) return true;
    }
    return false;
  };

  const upgradeToNativeCache = (cacheUrl: string, targetTime: number, shouldPlay: boolean) => {
    const video = videoRef.current;
    if (!video) return;
    isNativeCachedRef.current = true;
    nativeCacheUrlRef.current = cacheUrl;
    seekOffsetRef.current = 0;
    pendingNativeSeekTimeRef.current = Math.max(0, targetTime);
    pendingSeekRef.current = true;
    seekGraceUntilRef.current = Date.now() + 3000;
    video.src = cacheUrl;
    video.load();
    if (shouldPlay) {
      audioEngine.attachDeckVideo(deckId, video);
      void audioEngine.resume();
      video.play().catch(() => {});
    }
  };

  // Plan B: silently detect SSD cache completion in the background and pre-upgrade off-air decks
  // to native HTTP 206 `/mux-cache` so even the very first timeline drag is <50ms instant!
  useEffect(() => {
    if (!deck.sourceUrl.includes('/mux?') || isImage) return;
    let cancelled = false;
    let parsed: URL;
    try {
      parsed = new URL(deck.sourceUrl);
    } catch {
      return;
    }
    const id = parsed.searchParams.get('id');
    if (!id) return;
    const statusUrl = `${parsed.origin}/mux-status?id=${encodeURIComponent(id)}`;

    const tryAutoUpgradeIfOffAir = () => {
      if (cancelled || isNativeCachedRef.current || !nativeCacheUrlRef.current) return;
      if (isScrubbingRef.current || pendingSeekRef.current || seekTimerRef.current) return;
      if (!isDeckHiddenFromProgram()) return;
      const v = videoRef.current;
      if (!v) return;
      const liveState = useVJStore.getState().decks[deckId];
      const curPos = Math.max(
        0,
        seekOffsetRef.current + (Number.isFinite(v.currentTime) ? v.currentTime : 0)
      );
      upgradeToNativeCache(nativeCacheUrlRef.current, curPos, liveState.isPlaying);
    };

    const pollStatus = async () => {
      if (cancelled || isNativeCachedRef.current) return;
      if (nativeCacheUrlRef.current) {
        tryAutoUpgradeIfOffAir();
        return;
      }
      try {
        const resp = await fetch(statusUrl, { cache: 'no-store' });
        if (cancelled || !resp.ok) return;
        const info = (await resp.json()) as { cacheReady?: boolean; cacheUrl?: string | null };
        if (info.cacheReady && info.cacheUrl) {
          nativeCacheUrlRef.current = info.cacheUrl;
          tryAutoUpgradeIfOffAir();
        }
      } catch {
        // Ignore transient status poll errors
      }
    };

    const timer = window.setInterval(() => {
      if (isNativeCachedRef.current) {
        window.clearInterval(timer);
        return;
      }
      void pollStatus();
    }, 2200);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [deck.sourceUrl, deckId, isImage]);

  // Always release scrubbing lock even if pointer is released outside the range slider,
  // and immediately commit any pending debounced seek at 0ms on release!
  useEffect(() => {
    const releaseScrub = () => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      if (seekTimerRef.current !== null && latestScrubTargetRef.current !== null) {
        const target = latestScrubTargetRef.current;
        latestScrubTargetRef.current = null;
        scrubToTimeRef.current(target, true);
      }
    };
    window.addEventListener('pointerup', releaseScrub);
    window.addEventListener('pointercancel', releaseScrub);
    return () => {
      window.removeEventListener('pointerup', releaseScrub);
      window.removeEventListener('pointercancel', releaseScrub);
    };
  }, []);

  const accent = ACCENT_STYLES[deck.accentColor];
  const isIdleThrottled = deck.opacity === 0 && deck.audio.muted && !deck.audio.cueEnabled;

  // Reliably kick HTMLVideoElement playback (handles cross-window Shazam import + transient AbortError)
  const ensureVideoPlaying = (video: HTMLVideoElement | null, retriesLeft = 2) => {
    if (!video) return;
    const liveDeck = useVJStore.getState().decks[deckId];
    if (!liveDeck.isPlaying || !liveDeck.sourceUrl || liveDeck.sourceType === 'image') return;
    if (liveDeck.sourceUrl.startsWith('capture://')) return;
    audioEngine.attachDeckVideo(deckId, video);
    void audioEngine.resume();
    const p = video.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (retriesLeft > 0) {
          if (playRetryTimerRef.current) window.clearTimeout(playRetryTimerRef.current);
          playRetryTimerRef.current = window.setTimeout(() => {
            playRetryTimerRef.current = null;
            const curV = videoRef.current;
            if (curV && curV.paused) {
              ensureVideoPlaying(curV, retriesLeft - 1);
            }
          }, 260);
        }
      });
    }
  };

  // Keep HTMLVideoElement synchronized with store transport state & Web Audio Engine
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !deck.sourceUrl || isImage) return;
    if (deck.sourceUrl.startsWith('capture://')) {
      void window.luminaAPI?.controlWebpageCapture(
        deckId,
        deck.isPlaying ? 'play' : 'pause'
      );
      return;
    }
    if (deck.isPlaying) {
      ensureVideoPlaying(video, 2);
    } else {
      if (playRetryTimerRef.current) {
        window.clearTimeout(playRetryTimerRef.current);
        playRetryTimerRef.current = null;
      }
      video.pause();
    }
  }, [deck.isPlaying, deck.sourceUrl, deckId, isImage]);

  // Wake up background video immediately when opacity rises (e.g., switching D -> A on laptop GPUs)
  useEffect(() => {
    const video = videoRef.current;
    if (
      !video ||
      !deck.sourceUrl ||
      isImage ||
      deck.sourceUrl.startsWith('capture://') ||
      !deck.isPlaying ||
      deck.opacity <= 0.01
    ) {
      return;
    }
    if (video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      audioEngine.attachDeckVideo(deckId, video);
      void audioEngine.resume();
      video.play().catch(() => {});
    }
  }, [deck.opacity, deck.isPlaying, deck.sourceUrl, deckId, isImage]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.loop = deck.isLooping;
    if (deck.sourceUrl.startsWith('capture://')) {
      void window.luminaAPI?.controlWebpageCapture(deckId, 'loop', deck.isLooping);
    }
  }, [deck.isLooping, deck.sourceUrl, deckId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = deck.playbackRate;
    if (deck.sourceUrl.startsWith('capture://')) {
      void window.luminaAPI?.controlWebpageCapture(deckId, 'rate', deck.playbackRate);
    }
  }, [deck.playbackRate, deck.sourceUrl, deckId]);

  useEffect(() => {
    if (!deck.sourceUrl.startsWith('capture://')) return;
    void window.luminaAPI?.controlWebpageCapture(
      deckId,
      deck.audio.muted || blackout ? 'mute' : 'unmute'
    );
  }, [deck.audio.muted, blackout, deck.sourceUrl, deckId]);

  // Sync Deck volume fader directly to Webpage Capture (independent of A/B visual crossfader)
  useEffect(() => {
    if (!deck.sourceUrl.startsWith('capture://')) return;
    const effectiveVol = Math.max(0, Math.min(1, deck.audio.gain));
    void window.luminaAPI?.controlWebpageCapture(deckId, 'volume', effectiveVol);
  }, [deck.audio.gain, deck.sourceUrl, deckId]);

  // Sync live video timecode & duration from background webpage capture
  useEffect(() => {
    if (!deck.sourceUrl.startsWith('capture://')) return;
    let active = true;
    const poll = async () => {
      const info = await window.luminaAPI?.getWebpageCaptureTime(deckId);
      if (active && info) {
        setDeckTime(deckId, info.currentTime, info.duration);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [deck.sourceUrl, deckId, setDeckTime]);

  // Lightweight 320x180 @ 15fps preview renderer for zero-window offscreen webpage decks
  useEffect(() => {
    if (!isOffscreen) return;
    videoRegistry.ensureOffscreenListener();
    const canvas = offscreenCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const previewW = 320;
    const previewH = 180;
    const imgData = ctx.createImageData(previewW, previewH);
    const dst = imgData.data;
    let lastSeq = -1;

    const timer = setInterval(() => {
      const frame = videoRegistry.getOffscreenFrame(deckId);
      if (!frame || frame.seq === lastSeq) return;
      lastSeq = frame.seq;

      const src = frame.data;
      const srcW = frame.width;
      const srcH = frame.height;
      const scaleX = srcW / previewW;
      const scaleY = srcH / previewH;

      let dIdx = 0;
      for (let y = 0; y < previewH; y++) {
        const sy = Math.min(srcH - 1, Math.floor(y * scaleY));
        const rowOff = sy * srcW;
        for (let x = 0; x < previewW; x++) {
          const sx = Math.min(srcW - 1, Math.floor(x * scaleX));
          const sIdx = (rowOff + sx) * 4;
          // BGRA -> RGBA
          dst[dIdx] = src[sIdx + 2];
          dst[dIdx + 1] = src[sIdx + 1];
          dst[dIdx + 2] = src[sIdx];
          dst[dIdx + 3] = 255;
          dIdx += 4;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }, 66);

    return () => clearInterval(timer);
  }, [isOffscreen, deckId]);

  // Clean up object URL and timers on unmount
  useEffect(() => {
    return () => {
      if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
      if (playRetryTimerRef.current) window.clearTimeout(playRetryTimerRef.current);
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  const clearStallTimer = () => {
    if (stallTimerRef.current) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  };

  // Silent zero-drop stream auto-recovery for live VJ sets:
  // WebGL holds the last good frame while DeckPanel transparently reconnects (SSD cache / FFmpeg retry / yt-dlp re-resolve)
  const triggerSilentRecovery = async () => {
    if (recoveryInFlightRef.current) return;
    const video = videoRef.current;
    if (!video || !deck.sourceUrl || isImage || deck.sourceUrl.startsWith('capture://')) return;

    const attempt = recoveryAttemptRef.current + 1;
    recoveryAttemptRef.current = attempt;

    if (attempt > 3) {
      setLoadError('Video playback error (stream expired or network dropped). Try re-parsing.');
      return;
    }

    recoveryInFlightRef.current = true;
    clearStallTimer();
    const resumeAt = Math.max(0, seekOffsetRef.current + (Number.isFinite(video.currentTime) ? video.currentTime : 0));

    try {
      if (attempt <= 2 && isServerSeekable && !isNativeCachedRef.current) {
        const baseUrl = deck.sourceUrl
          .replace(/&start=[^&]*/i, '')
          .replace(/&seq=[^&]*/i, '')
          .replace(/&r=[^&]*/i, '');
        seekOffsetRef.current = resumeAt;
        pendingSeekRef.current = true;
        seekGraceUntilRef.current = Date.now() + 4000;
        video.src = `${baseUrl}&start=${resumeAt.toFixed(2)}&r=${attempt}`;
        video.load();
        if (deck.isPlaying) {
          audioEngine.attachDeckVideo(deckId, video);
          void audioEngine.resume();
          await video.play().catch(() => {});
        }
      } else if (isNativeCachedRef.current && video.currentSrc) {
        pendingNativeSeekTimeRef.current = resumeAt;
        pendingSeekRef.current = true;
        seekGraceUntilRef.current = Date.now() + 3000;
        video.load();
        if (deck.isPlaying) {
          audioEngine.attachDeckVideo(deckId, video);
          void audioEngine.resume();
          await video.play().catch(() => {});
        }
      } else if (originalOnlineUrlRef.current && window.luminaAPI?.resolveStreamUrl) {
        const fresh = await window.luminaAPI.resolveStreamUrl(originalOnlineUrlRef.current);
        if (useVJStore.getState().decks[deckId].sourceUrl !== deck.sourceUrl) return;
        seekOffsetRef.current = resumeAt;
        knownDurationRef.current = fresh.duration || knownDurationRef.current;
        const freshUrl =
          resumeAt > 1 && fresh.streamUrl.includes('/mux?')
            ? `${fresh.streamUrl}&start=${resumeAt.toFixed(2)}`
            : fresh.streamUrl;
        setDeckSource(deckId, fresh.provider, fresh.title, freshUrl, {
          isHls: fresh.isHls,
          duration: fresh.duration,
        });
      } else {
        video.load();
        if (deck.isPlaying) {
          await video.play().catch(() => {});
        }
      }
    } catch {
      if (attempt >= 3) {
        setLoadError('Video playback error (stream expired or network dropped). Try re-parsing.');
      }
    } finally {
      window.setTimeout(() => {
        recoveryInFlightRef.current = false;
      }, 900);
    }
  };

  const scheduleStallRecovery = () => {
    if (!deck.isPlaying || !deck.sourceUrl || isImage || deck.sourceUrl.startsWith('capture://')) {
      return;
    }
    clearStallTimer();
    const curV = videoRef.current;
    // Allow generous 10s grace during initial cold TLS/FFmpeg handshake so we NEVER abort
    // a healthy first load right before its first frame arrives; 5s once already playing.
    const graceMs =
      !curV || curV.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ? 10000 : 5000;
    stallTimerRef.current = window.setTimeout(() => {
      const v = videoRef.current;
      if (v && useVJStore.getState().decks[deckId].isPlaying && v.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
        void triggerSilentRecovery();
      }
    }, graceMs);
  };

  const loadLocalFile = async (file: File) => {
    setLoadError(null);
    originalOnlineUrlRef.current = null;
    recoveryAttemptRef.current = 0;
    recoveryInFlightRef.current = false;
    clearStallTimer();
    seekOffsetRef.current = 0;
    knownDurationRef.current = 0;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    const imgFile = isImageFileName(file.name);

    // In Electron, File objects expose `.path` so MKV/AVI/MOV/FLV can be routed through FFmpeg remuxer
    const nativePath = (file as File & { path?: string }).path;
    if (window.luminaAPI && nativePath) {
      try {
        const res = await window.luminaAPI.registerLocalVideo(nativePath);
        setDeckSource(
          deckId,
          imgFile ? 'image' : 'local',
          res.fileName,
          res.streamUrl,
          { needsRemux: imgFile ? false : res.needsRemux }
        );
        return;
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load local file');
        return;
      }
    }

    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setDeckSource(deckId, imgFile ? 'image' : 'local', file.name, url);
  };

  const handleOpenLocalClick = async () => {
    setLoadError(null);
    if (window.luminaAPI) {
      try {
        const res = await window.luminaAPI.openLocalVideoDialog();
        if (res) {
          seekOffsetRef.current = 0;
          knownDurationRef.current = 0;
          const imgFile = isImageFileName(res.fileName);
          setDeckSource(
            deckId,
            imgFile ? 'image' : 'local',
            res.fileName,
            res.streamUrl,
            { needsRemux: imgFile ? false : res.needsRemux }
          );
        }
        return;
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Failed to open file');
        return;
      }
    }
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void loadLocalFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void loadLocalFile(file);
    }
  };

  const resolveAndLoadUrl = async (
    targetUrl: string,
    overrideMeta?: { title?: string; artist?: string; artworkDataUrl?: string }
  ) => {
    const seq = ++resolveSeqRef.current;
    setLoadError(null);
    setFailedUrl(null);
    if (!window.luminaAPI) {
      setLoadError('Stream resolution requires Electron desktop runtime.');
      return;
    }

    recoveryInFlightRef.current = false;
    recoveryAttemptRef.current = 0;
    clearStallTimer();
    setIsResolving(true);
    try {
      const resolved = await window.luminaAPI.resolveStreamUrl(targetUrl);
      if (seq !== resolveSeqRef.current) return;
      originalOnlineUrlRef.current = targetUrl;
      recoveryAttemptRef.current = 0;
      recoveryInFlightRef.current = false;
      clearStallTimer();
      seekOffsetRef.current = 0;
      knownDurationRef.current = resolved.duration || 0;
      setDeckSource(deckId, resolved.provider, resolved.title, resolved.streamUrl, {
        isHls: resolved.isHls,
        duration: resolved.duration,
        nowPlayingMeta: {
          title: overrideMeta?.title || undefined,
          artist: overrideMeta?.artist || resolved.artist || undefined,
          artworkDataUrl: overrideMeta?.artworkDataUrl || resolved.thumbnail || null,
        },
      });
      setUrlInput('');
    } catch (err) {
      if (seq !== resolveSeqRef.current) return;
      const rawMsg = err instanceof Error ? err.message : 'Failed to resolve stream URL';
      const cleanedMsg = rawMsg
        .replace(/^Error invoking remote method '[^']+':\s*/i, '')
        .replace(/^Error:\s*/i, '')
        .trim();
      setLoadError(
        /deleted or geo-restricted/i.test(cleanedMsg)
          ? 'Bilibili video deleted or geo-restricted (try another candidate or Web Capture)'
          : cleanedMsg
      );
      setFailedUrl(targetUrl);
    } finally {
      if (seq === resolveSeqRef.current) {
        setIsResolving(false);
      }
    }
  };
  resolveAndLoadUrlRef.current = resolveAndLoadUrl;

  // Receive 1-click video imports from the floating Shazam Anisong window
  useEffect(() => {
    const unsub = window.luminaAPI?.onShazamImportToDeck((payload) => {
      if (payload.deckId !== deckId) return;
      setUrlInput(payload.url);
      void resolveAndLoadUrlRef.current(payload.url, payload.meta);
    });
    return () => {
      unsub?.();
    };
  }, [deckId]);

  const handleLoadUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    let trimmed = urlInput.trim();

    // Auto-read clipboard URL if the user clicks Parse without pasting first
    if (!trimmed && navigator.clipboard?.readText) {
      try {
        const clip = (await navigator.clipboard.readText()).trim();
        if (/^https?:\/\//i.test(clip)) {
          trimmed = clip;
          setUrlInput(clip);
        }
      } catch {
        // Ignore clipboard permission errors
      }
    }

    if (!trimmed) return;
    await resolveAndLoadUrl(trimmed);
  };

  const handleFallbackWebCapture = async () => {
    if (!failedUrl || !window.luminaAPI?.openWebpageCapture) return;
    setLoadError(null);
    setIsResolving(true);
    try {
      const res = await window.luminaAPI.openWebpageCapture(deckId, failedUrl);
      await handleSelectCapture(res.sourceId, res.title);
      setFailedUrl(null);
      setUrlInput('');
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to open webpage capture'
      );
    } finally {
      setIsResolving(false);
    }
  };

  const scrubToTimeRef = useRef<(nextTime: number, immediate?: boolean) => void>(() => {});

  const scrubToTime = (nextTime: number, immediate = false) => {
    const maxDur = Math.max(knownDurationRef.current, deck.duration);
    const clamped =
      maxDur > 0 ? Math.max(0, Math.min(maxDur, nextTime)) : Math.max(0, nextTime);
    latestScrubTargetRef.current = clamped;
    if (seekTimerRef.current) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }

    if (deck.sourceUrl.startsWith('capture://')) {
      setDeckTime(deckId, clamped);
      const fireCaptureSeek = () => {
        seekTimerRef.current = null;
        void window.luminaAPI?.controlWebpageCapture(deckId, 'seek', clamped);
      };
      if (immediate) {
        fireCaptureSeek();
      } else {
        seekTimerRef.current = window.setTimeout(fireCaptureSeek, 120);
      }
      return;
    }

    const v = videoRef.current;
    if (!v) {
      setDeckTime(deckId, clamped);
      return;
    }

    // 1. Native full-range MP4/WebM (local files OR DASH streams upgraded to SSD /mux-cache):
    //    Always seek via native HTTP 206 byte ranges — instant, zero FFmpeg reload, never snaps to 0:00.
    if (!isServerSeekable || isNativeCachedRef.current) {
      setDeckTime(deckId, clamped);
      pendingSeekRef.current = true;
      seekGraceUntilRef.current = Date.now() + 2000;

      // If still waiting for initial /mux-cache metadata after upgrading, just update the target time
      if (isNativeCachedRef.current && pendingNativeSeekTimeRef.current !== null) {
        pendingNativeSeekTimeRef.current = clamped;
        return;
      }

      const applyNativeSeek = () => {
        seekTimerRef.current = null;
        const video = videoRef.current;
        if (!video) return;
        const safeMax =
          Number.isFinite(video.duration) && video.duration > 0
            ? Math.max(0, video.duration - 0.05)
            : clamped;
        const target = Math.min(clamped, safeMax);
        try {
          video.currentTime = target;
        } catch {
          // Ignore transient InvalidStateError while loading
        }
      };

      // Remote /proxy streams debounce Range seeks lightly while dragging, commit 0ms on release
      if (deck.sourceUrl.includes('/proxy?') && !immediate) {
        seekTimerRef.current = window.setTimeout(applyNativeSeek, 100);
      } else {
        applyNativeSeek();
      }
      return;
    }

    // 2. Server-seekable fMP4 streams (/mux DASH before SSD cache completes, or local MKV/AVI remux):
    //    NEVER call `v.currentTime = rel` on an unseekable `200 OK` fragmented MP4 (Chromium snaps to 0:00).
    //    - If background SSD cache is already known ready -> upgrade immediately to native `/mux-cache` (0ms fetch)!
    //    - Commit at 0ms on pointer release (`immediate = true`), or 140ms debounce while actively dragging.
    setDeckTime(deckId, clamped);
    pendingSeekRef.current = true;
    seekGraceUntilRef.current = Date.now() + 4500;
    const reqSeq = ++seekSeqRef.current;
    const capturedSourceUrl = deck.sourceUrl;
    const capturedIsPlaying = deck.isPlaying;

    const executeServerSeek = () => {
      seekTimerRef.current = null;
      void (async () => {
        if (reqSeq !== seekSeqRef.current) return;
        const video = videoRef.current;
        if (!video) return;

        // Fast path: background poll already confirmed SSD `/mux-cache` is ready (zero extra HTTP fetch!)
        if (nativeCacheUrlRef.current) {
          upgradeToNativeCache(nativeCacheUrlRef.current, clamped, capturedIsPlaying);
          return;
        }

        // Otherwise do a 1ms localhost check to see if SSD `/mux-cache` just finished
        if (capturedSourceUrl.includes('/mux?')) {
          try {
            const parsed = new URL(capturedSourceUrl);
            const id = parsed.searchParams.get('id');
            if (id) {
              const statusUrl = `${parsed.origin}/mux-status?id=${encodeURIComponent(id)}`;
              const resp = await fetch(statusUrl, { cache: 'no-store' });
              if (reqSeq !== seekSeqRef.current) return;
              if (resp.ok) {
                const info = (await resp.json()) as {
                  cacheReady?: boolean;
                  cacheUrl?: string | null;
                };
                if (info.cacheReady && info.cacheUrl) {
                  upgradeToNativeCache(info.cacheUrl, clamped, capturedIsPlaying);
                  return;
                }
              }
            }
          } catch {
            // Fall through to FFmpeg server seek if status check fails
          }
        }

        if (reqSeq !== seekSeqRef.current) return;
        const baseUrl = capturedSourceUrl
          .replace(/&start=[^&]*/i, '')
          .replace(/&seq=[^&]*/i, '');
        seekOffsetRef.current = clamped;
        pendingSeekRef.current = true;
        seekGraceUntilRef.current = Date.now() + 4500;
        video.src = `${baseUrl}&start=${clamped.toFixed(2)}&seq=${reqSeq}`;
        video.load();
        if (capturedIsPlaying) {
          audioEngine.attachDeckVideo(deckId, video);
          void audioEngine.resume();
          video.play().catch(() => {});
        }
      })();
    };

    if (immediate) {
      executeServerSeek();
    } else {
      seekTimerRef.current = window.setTimeout(executeServerSeek, 140);
    }
  };
  scrubToTimeRef.current = scrubToTime;

  useEffect(() => {
    clocks.set(deckId, {
      source: deck.sourceUrl,
      time: () => seekOffsetRef.current + (videoRef.current?.currentTime || 0),
      busy: () => isScrubbingRef.current || !!videoRef.current?.seeking ||
        (pendingSeekRef.current && Date.now() < seekGraceUntilRef.current),
      seek: seconds => scrubToTimeRef.current(seconds, true),
    });
    return () => { clocks.delete(deckId); };
  }, [deckId, deck.sourceUrl]);

  // Bind relative MIDI jog-wheel scrubbing (e.g., Numark DJ2GO2 Touch CC 6)
  // Coalesce high-frequency platter ticks (~100Hz) so video seeking stays smooth & accurate
  useEffect(() => {
    let pendingTarget: number | null = null;
    let lastCommitMs = 0;
    let trailTimer: number | null = null;

    const commitJogSeek = () => {
      if (trailTimer !== null) {
        window.clearTimeout(trailTimer);
        trailTimer = null;
      }
      if (pendingTarget === null) return;
      const target = pendingTarget;
      pendingTarget = null;
      lastCommitMs = performance.now();
      scrubToTimeRef.current(target, false);
    };

    const unsub = midiManager.onScrub((targetDeck, deltaSeconds) => {
      if (targetDeck !== deckId) return;
      const curDeck = useVJStore.getState().decks[deckId];
      if (!curDeck.sourceUrl || curDeck.sourceType === 'image') return;
      const maxDur = Math.max(knownDurationRef.current, curDeck.duration);
      const baseTime = pendingTarget ?? curDeck.currentTime;
      const rawNext = baseTime + deltaSeconds;
      const nextTime =
        maxDur > 0 ? Math.max(0, Math.min(maxDur, rawNext)) : Math.max(0, rawNext);
      pendingTarget = nextTime;
      // Keep UI timeline immediately responsive
      setDeckTime(deckId, nextTime);

      const now = performance.now();
      if (now - lastCommitMs >= 36) {
        commitJogSeek();
      } else {
        if (trailTimer !== null) window.clearTimeout(trailTimer);
        trailTimer = window.setTimeout(commitJogSeek, 55);
      }
    });

    return () => {
      unsub();
      if (trailTimer !== null) window.clearTimeout(trailTimer);
    };
  }, [deckId, setDeckTime]);

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    scrubToTime(Number(e.target.value));
  };

  const handleSelectCapture = async (sourceId: string, label: string) => {
    setLoadError(null);
    if (sourceId.startsWith('offscreen:')) {
      attachmentRef.current?.destroy();
      videoRegistry.ensureOffscreenListener();
      setDeckSource(deckId, 'stream', label, `capture://${sourceId}`);
      return;
    }

    const video = videoRef.current;
    if (!video) return;

    try {
      attachmentRef.current?.destroy();
      const stream = await acquireDesktopCaptureStream(sourceId);
      video.srcObject = stream;
      await video.play();
      setDeckSource(deckId, 'stream', label, `capture://${sourceId}`);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to capture window stream'
      );
    }
  };

  const handleEject = () => {
    resolveSeqRef.current++;
    seekSeqRef.current++;
    if (seekTimerRef.current) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }
    isNativeCachedRef.current = false;
    nativeCacheUrlRef.current = null;
    pendingNativeSeekTimeRef.current = null;
    latestScrubTargetRef.current = null;
    pendingSeekRef.current = false;
    isScrubbingRef.current = false;
    setLoadError(null);
    originalOnlineUrlRef.current = null;
    recoveryAttemptRef.current = 0;
    recoveryInFlightRef.current = false;
    clearStallTimer();
    seekOffsetRef.current = 0;
    knownDurationRef.current = 0;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (deck.sourceUrl.startsWith('capture://')) {
      videoRegistry.clearOffscreenFrame(deckId);
      void window.luminaAPI?.closeWebpageCapture(deckId);
    }
    clearDeck(deckId);
  };

  return (
    <section
      className={`${
        hidden
          ? 'fixed -left-[9999px] top-0 w-[240px] h-[135px] opacity-0 pointer-events-none flex'
          : 'flex'
      } flex-col bg-studio-panel border border-studio-border rounded-lg overflow-hidden min-h-0`}
    >
      {/* Deck Header */}
      <div className="h-6 lg:h-7 px-1.5 lg:px-2.5 bg-studio-surface border-b border-studio-border flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span
            className={`px-1 lg:px-1.5 py-0.2 lg:py-0.5 rounded text-[10px] lg:text-[11px] font-mono font-bold border whitespace-nowrap shrink-0 ${accent.badge}`}
          >
            {t('deck.title', { id: deckId })}
          </span>
          <span className="text-[10px] lg:text-xs text-slate-300 truncate font-mono min-w-0">
            {deck.sourceLabel || '—'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {deck.sourceUrl.startsWith('capture://') && !isOffscreen && (
            <button
              type="button"
              onClick={() => void window.luminaAPI?.focusWebpageCapture(deckId)}
              className="p-0.5 rounded hover:bg-studio-hover text-slate-400 hover:text-neon-cyan transition-colors"
              title="Show Capture Window"
            >
              <ExternalLink className="w-3 h-3" />
            </button>
          )}
          {deck.sourceUrl && (
            <button
              type="button"
              onClick={handleEject}
              className="p-0.5 rounded hover:bg-studio-hover text-slate-400 hover:text-red-400 transition-colors"
              title="Eject / Free VRAM"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isIdleThrottled
                ? 'bg-slate-600'
                : deck.isPlaying && deck.opacity > 0
                ? accent.dot
                : 'bg-slate-500'
            }`}
          />
          <span className="hidden sm:inline text-[9px] lg:text-[10px] font-mono uppercase text-slate-400 whitespace-nowrap shrink-0">
            {isIdleThrottled
              ? t('deck.idleThrottled')
              : deck.isPlaying && deck.opacity > 0
              ? t('deck.live')
              : t('deck.standby')}
          </span>
        </div>
      </div>

      {/* Deck Body: Horizontal (2-Deck: crisp 16:9 video left + controls right, zero wasted sidebars)
          or Vertical (4-Deck: compact monitor top + guaranteed-visible controls/CUE bottom) */}
      <div
        className={`flex-1 min-h-0 flex ${
          isHorizontal ? 'flex-row' : 'flex-col'
        }`}
      >
      {/* Video Monitor / Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`relative bg-black flex items-center justify-center overflow-hidden transition-colors ${
          isHorizontal
            ? 'h-full aspect-video max-w-[44%] lg:max-w-[54%] xl:max-w-[60%] shrink-0 border-r border-studio-border'
            : 'flex-1 min-h-[60px] border-b border-studio-border'
        } ${
          isDragging ? `ring-2 ring-inset ${accent.ring} bg-studio-surface/60` : ''
        }`}
      >
        <video
          ref={videoRef}
          crossOrigin="anonymous"
          playsInline
          preload="auto"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (pendingNativeSeekTimeRef.current !== null) {
              const target = pendingNativeSeekTimeRef.current;
              pendingNativeSeekTimeRef.current = null;
              const safeMax =
                Number.isFinite(v.duration) && v.duration > 0
                  ? Math.max(0, v.duration - 0.05)
                  : target;
              try {
                v.currentTime = Math.min(target, safeMax);
              } catch {
                // Ignore
              }
            }
            const reportedDur =
              Number.isFinite(v.duration) && v.duration > 0
                ? seekOffsetRef.current + v.duration
                : 0;
            const bestDur = Math.max(knownDurationRef.current, reportedDur, deck.duration);
            if (!isScrubbingRef.current && !pendingSeekRef.current && bestDur > 0) {
              setDeckTime(deckId, seekOffsetRef.current + v.currentTime, bestDur);
            }
            if (deck.isPlaying) {
              ensureVideoPlaying(v, 2);
            }
          }}
          onSeeked={(e) => {
            if (
              pendingNativeSeekTimeRef.current !== null ||
              seekTimerRef.current !== null
            ) {
              return;
            }
            pendingSeekRef.current = false;
            if (isScrubbingRef.current) return;
            const v = e.currentTarget;
            const absTime = seekOffsetRef.current + v.currentTime;
            lastTimeEmitMsRef.current = performance.now();
            lastEmittedTimeRef.current = absTime;
            setDeckTime(deckId, absTime);
          }}
          onLoadedData={(e) => {
            clearStallTimer();
            const v = e.currentTarget;
            if (deck.isPlaying && v.paused) {
              ensureVideoPlaying(v, 2);
            }
          }}
          onCanPlay={(e) => {
            clearStallTimer();
            const v = e.currentTarget;
            if (deck.isPlaying && v.paused) {
              ensureVideoPlaying(v, 2);
            }
          }}
          onCanPlayThrough={(e) => {
            clearStallTimer();
            const v = e.currentTarget;
            if (deck.isPlaying && v.paused) {
              ensureVideoPlaying(v, 2);
            }
          }}
          onPlaying={() => {
            clearStallTimer();
            setLoadError(null);
            recoveryAttemptRef.current = 0;
            if (pendingNativeSeekTimeRef.current === null && !seekTimerRef.current) {
              pendingSeekRef.current = false;
            }
          }}
          onWaiting={() => {
            scheduleStallRecovery();
          }}
          onStalled={() => {
            scheduleStallRecovery();
          }}
          onTimeUpdate={(e) => {
            if (deck.sourceUrl.startsWith('capture://')) return;
            clearStallTimer();
            if (isScrubbingRef.current) return;
            const v = e.currentTarget;
            // Hold slider at target time while server-side FFmpeg seek or native /mux-cache upgrade is connecting
            if (pendingSeekRef.current) {
              if (Date.now() < seekGraceUntilRef.current) {
                return;
              }
              pendingSeekRef.current = false;
            }
            const reportedDur =
              Number.isFinite(v.duration) && v.duration > 0
                ? seekOffsetRef.current + v.duration
                : 0;
            const bestDur = Math.max(knownDurationRef.current, reportedDur, deck.duration);
            const absTime = seekOffsetRef.current + v.currentTime;
            const nowMs = performance.now();
            if (
              nowMs - lastTimeEmitMsRef.current < 220 &&
              bestDur === deck.duration
            ) {
              return;
            }
            if (
              Math.abs(absTime - lastEmittedTimeRef.current) < 0.1 &&
              bestDur === deck.duration
            ) {
              return;
            }
            lastTimeEmitMsRef.current = nowMs;
            lastEmittedTimeRef.current = absTime;
            setDeckTime(deckId, absTime, bestDur);
          }}
          onEnded={(e) => {
            if (isServerSeekable && !isNativeCachedRef.current && deck.isLooping) {
              // Seamless loop upgrade: if SSD cache finished while on-air, switch to native `/mux-cache` at 0:00!
              if (nativeCacheUrlRef.current) {
                upgradeToNativeCache(nativeCacheUrlRef.current, 0, true);
                return;
              }
              if (seekOffsetRef.current > 0) {
                const video = e.currentTarget;
                const baseUrl = deck.sourceUrl
                  .replace(/&start=[^&]*/i, '')
                  .replace(/&seq=[^&]*/i, '');
                seekOffsetRef.current = 0;
                video.src = baseUrl;
                video.load();
                video.play().catch(() => {});
              }
            }
          }}
          onError={(e) => {
            const v = e.currentTarget;
            if (
              !deck.sourceUrl ||
              isImage ||
              deck.sourceUrl.startsWith('capture://') ||
              !v.error ||
              !v.currentSrc
            ) {
              return;
            }
            void triggerSilentRecovery();
          }}
          className={`w-full h-full object-contain ${
            deck.sourceUrl && !isOffscreen && !isImage ? 'block' : 'hidden'
          }`}
        />

        {isImage && deck.sourceUrl && (
          <div
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
              const rect = e.currentTarget.getBoundingClientRect();
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              imgDragRef.current = {
                mode: 'move',
                startX: e.clientX,
                startY: e.clientY,
                origOffsetX: deck.transform.offsetX,
                origOffsetY: deck.transform.offsetY,
                origScale: deck.transform.scale,
                rectW: Math.max(1, rect.width),
                rectH: Math.max(1, rect.height),
              };
              setImgDragMode('move');
            }}
            onPointerMove={(e) => {
              const ds = imgDragRef.current;
              if (!ds) return;
              e.preventDefault();
              if (ds.mode === 'move') {
                const nextX = Math.max(
                  -1,
                  Math.min(1, ds.origOffsetX + (e.clientX - ds.startX) / ds.rectW)
                );
                const nextY = Math.max(
                  -1,
                  Math.min(1, ds.origOffsetY + (e.clientY - ds.startY) / ds.rectH)
                );
                setDeckTransform(deckId, {
                  offsetX: Math.round(nextX * 1000) / 1000,
                  offsetY: Math.round(nextY * 1000) / 1000,
                });
              } else {
                const delta =
                  (e.clientX - ds.startX) * 0.008 + (e.clientY - ds.startY) * 0.005;
                const nextScale = Math.max(0.1, Math.min(3, ds.origScale + delta));
                setDeckTransform(deckId, {
                  scale: Math.round(nextScale * 100) / 100,
                });
              }
            }}
            onPointerUp={(e) => {
              if (!imgDragRef.current) return;
              imgDragRef.current = null;
              setImgDragMode(null);
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // Ignore
              }
            }}
            onPointerCancel={() => {
              imgDragRef.current = null;
              setImgDragMode(null);
            }}
            onWheel={(e) => {
              const delta = e.deltaY < 0 ? 0.08 : -0.08;
              const nextScale = Math.max(
                0.1,
                Math.min(3, deck.transform.scale + delta)
              );
              setDeckTransform(deckId, {
                scale: Math.round(nextScale * 100) / 100,
              });
            }}
            onDoubleClick={() => resetDeckGeometry(deckId)}
            title={t('deck.imageDragHint')}
            style={{
              backgroundImage:
                'repeating-conic-gradient(#1f2937 0% 25%, #111827 0% 50%)',
              backgroundSize: '14px 14px',
            }}
            className={`group relative w-full h-full flex items-center justify-center overflow-hidden select-none ${
              imgDragMode === 'move' ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <img
              ref={imgRef}
              src={deck.sourceUrl}
              alt={deck.sourceLabel}
              crossOrigin="anonymous"
              draggable={false}
              style={{
                transform: `translate(${deck.transform.offsetX * 100}%, ${
                  deck.transform.offsetY * 100
                }%) rotate(${deck.transform.rotation}deg) scale(${deck.transform.scale})`,
                clipPath: `inset(${deck.crop.top * 100}% ${deck.crop.right * 100}% ${
                  deck.crop.bottom * 100
                }% ${deck.crop.left * 100}%)`,
              }}
              className="max-w-full max-h-full object-contain block pointer-events-none"
            />

            {/* Hover Controls: PNG Alpha badge, Scale +/-, Reset, Corner Resize Grip */}
            <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/75 border border-white/15 text-[9px] font-mono text-slate-200 opacity-80 group-hover:opacity-100 transition-opacity">
              <span className="text-neon-cyan font-bold">IMG</span>
              <span>{deck.transform.scale.toFixed(2)}x</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDeckTransform(deckId, {
                    scale: Math.max(0.1, Math.round((deck.transform.scale - 0.1) * 100) / 100),
                  });
                }}
                className="px-1 rounded hover:bg-white/20"
                title="-"
              >
                -
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDeckTransform(deckId, {
                    scale: Math.min(3, Math.round((deck.transform.scale + 0.1) * 100) / 100),
                  });
                }}
                className="px-1 rounded hover:bg-white/20"
                title="+"
              >
                +
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  resetDeckGeometry(deckId);
                }}
                className="p-0.5 rounded hover:bg-white/20 text-slate-300"
                title={t('deck.resetGeometry')}
              >
                <RotateCcw className="w-2.5 h-2.5" />
              </button>
            </div>

            <div
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const parent = e.currentTarget.parentElement;
                const rect = parent?.getBoundingClientRect();
                if (!parent || !rect) return;
                e.preventDefault();
                e.stopPropagation();
                parent.setPointerCapture(e.pointerId);
                imgDragRef.current = {
                  mode: 'scale',
                  startX: e.clientX,
                  startY: e.clientY,
                  origOffsetX: deck.transform.offsetX,
                  origOffsetY: deck.transform.offsetY,
                  origScale: deck.transform.scale,
                  rectW: Math.max(1, rect.width),
                  rectH: Math.max(1, rect.height),
                };
                setImgDragMode('scale');
              }}
              className="absolute bottom-1 right-1 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-0.5 opacity-60 group-hover:opacity-100"
              title={t('deck.imageScaleHandle')}
            >
              <span className="w-2.5 h-2.5 border-r-2 border-b-2 border-cyan-300 rounded-br-[2px]" />
            </div>
          </div>
        )}

        {isOffscreen && (
          <canvas
            ref={offscreenCanvasRef}
            width={320}
            height={180}
            className="w-full h-full object-contain block"
          />
        )}

        {isResolving && (
          <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 z-10">
            <Loader2 className="w-6 h-6 text-neon-cyan animate-spin" />
            <span className="text-xs font-mono text-neon-cyan">
              {t('deck.resolving')}
            </span>
          </div>
        )}

        {!deck.sourceUrl && !isResolving && (
          <div className="flex flex-col items-center justify-center gap-2 text-center px-4">
            <Upload className="w-6 h-6 text-slate-500" />
            <p className="text-xs text-slate-400">{t('deck.emptyDrop')}</p>
          </div>
        )}

        {loadError && (
          <div className="absolute bottom-1.5 left-1.5 right-1.5 px-2 py-1 rounded bg-red-950/90 border border-red-500/60 text-[10px] text-red-200 flex items-center justify-between gap-2 z-20">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
              <span className="truncate" title={loadError}>
                {loadError}
              </span>
            </div>
            {failedUrl && (
              <button
                type="button"
                onClick={() => void handleFallbackWebCapture()}
                className="px-2 py-0.5 rounded bg-neon-magenta/25 hover:bg-neon-magenta/40 border border-neon-magenta text-neon-magenta font-medium shrink-0"
              >
                {t('capture.startWebpage')}
              </button>
            )}
          </div>
        )}

        {/* Badges: Remux / Opacity */}
        <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
          {deck.needsRemux && (
            <span className="px-1.5 py-0.5 rounded bg-neon-amber/20 border border-neon-amber/50 text-[10px] font-mono text-neon-amber">
              {t('deck.remuxBadge')}
            </span>
          )}
          <span className="px-1.5 py-0.5 rounded bg-black/70 border border-white/10 text-[10px] font-mono text-slate-200">
            α {Math.round(deck.opacity * 100)}%
          </span>
        </div>
      </div>

      {/* Controls Column / Strip */}
      <div
        className={
          isHorizontal
            ? 'flex-1 min-w-0 min-h-0 flex flex-col justify-between bg-studio-panel overflow-y-auto'
            : 'shrink-0 flex flex-col bg-studio-panel overflow-y-auto max-h-[72%]'
        }
      >
      {/* Source Input Bar (Local + URL) */}
      <form
        onSubmit={handleLoadUrl}
        className="px-1.5 lg:px-2 py-1 bg-studio-bg/60 border-b border-studio-border flex items-center gap-1 shrink-0"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,image/*,.mkv,.avi,.mov,.flv"
          onChange={handleFileChange}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => void handleOpenLocalClick()}
          className="flex items-center gap-1 px-1.5 py-0.5 lg:py-1 rounded bg-studio-surface hover:bg-studio-hover border border-studio-border text-[10px] lg:text-[11px] text-slate-200 whitespace-nowrap shrink-0"
          title={t('deck.openFile')}
        >
          <FolderOpen className="w-3 h-3 text-neon-cyan shrink-0" />
          <span className={isHorizontal ? 'hidden lg:inline' : 'hidden 2xl:inline'}>
            {t('deck.openFile')}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setShowCaptureModal(true)}
          className="flex items-center gap-1 px-1.5 py-0.5 lg:py-1 rounded bg-studio-surface hover:bg-studio-hover border border-studio-border text-[10px] lg:text-[11px] text-neon-magenta whitespace-nowrap shrink-0"
          title={t('capture.button')}
        >
          <ScreenShare className="w-3 h-3 shrink-0" />
          <span className={isHorizontal ? 'hidden xl:inline' : 'hidden 2xl:inline'}>
            {t('capture.button')}
          </span>
        </button>

        <div className="relative flex-1 min-w-0">
          <Link2 className="w-3 h-3 text-slate-500 absolute left-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder={t('deck.urlPlaceholder')}
            className="w-full pl-5 pr-1.5 py-0.5 lg:py-1 rounded bg-studio-bg border border-studio-border text-[10px] lg:text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-neon-cyan/60"
          />
        </div>

        <button
          type="submit"
          className="px-1.5 lg:px-2 py-0.5 lg:py-1 rounded bg-studio-surface hover:bg-studio-hover border border-studio-border text-[10px] lg:text-[11px] font-medium text-neon-cyan whitespace-nowrap shrink-0"
        >
          {t('deck.loadUrl')}
        </button>
      </form>

      {/* Transport & Scrubbing Timeline */}
      <div
        className={`px-1.5 lg:px-2.5 py-1 lg:py-1.5 space-y-1 lg:space-y-1.5 bg-studio-panel ${
          isHorizontal ? 'flex-1 flex flex-col justify-center' : 'shrink-0'
        }`}
      >
        {/* Scrubbing Bar */}
        <div className="flex items-center gap-1.5">
          <span className="text-[9px] lg:text-[10px] font-mono text-slate-400 w-10 lg:w-12 shrink-0">
            {formatTimecode(deck.currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={deck.duration || 100}
            step={0.1}
            value={deck.currentTime}
            onPointerDown={() => {
              isScrubbingRef.current = true;
            }}
            onPointerUp={() => {
              isScrubbingRef.current = false;
              if (seekTimerRef.current !== null && latestScrubTargetRef.current !== null) {
                const target = latestScrubTargetRef.current;
                latestScrubTargetRef.current = null;
                scrubToTime(target, true);
              }
            }}
            onPointerCancel={() => {
              isScrubbingRef.current = false;
            }}
            onBlur={() => {
              isScrubbingRef.current = false;
            }}
            onChange={handleScrub}
            disabled={!deck.duration}
            className="vj-fader flex-1 min-w-0 disabled:opacity-40"
          />
          <span className="text-[9px] lg:text-[10px] font-mono text-slate-500 w-10 lg:w-12 text-right shrink-0">
            {formatTimecode(deck.duration)}
          </span>
        </div>

        {/* Transport Controls Row */}
        <div className="flex items-center justify-between gap-1 flex-nowrap min-w-0">
          <div className="flex items-center gap-0.5 lg:gap-1 shrink-0">
            <MidiLearnable target={`deck.${deckId}.play`} preferredMode="toggle">
              <button
                type="button"
                onClick={() => toggleDeckPlay(deckId)}
                className={`p-1 lg:p-1.5 rounded border transition-colors ${
                  deck.isPlaying
                    ? 'bg-neon-emerald/20 border-neon-emerald/50 text-neon-emerald'
                    : 'bg-studio-surface border-studio-border text-slate-200 hover:bg-studio-hover'
                }`}
                title={deck.isPlaying ? t('deck.pause') : t('deck.play')}
              >
                {deck.isPlaying ? (
                  <Pause className="w-3 h-3 lg:w-3.5 lg:h-3.5" />
                ) : (
                  <Play className="w-3 h-3 lg:w-3.5 lg:h-3.5" />
                )}
              </button>
            </MidiLearnable>

            <MidiLearnable target={`deck.${deckId}.loop`} preferredMode="toggle">
              <button
                type="button"
                onClick={() => toggleDeckLoop(deckId)}
                className={`p-1 lg:p-1.5 rounded border transition-colors ${
                  deck.isLooping
                    ? 'bg-neon-cyan/20 border-neon-cyan/50 text-neon-cyan'
                    : 'bg-studio-surface border-studio-border text-slate-400 hover:text-slate-200'
                }`}
                title={t('deck.loop')}
              >
                <Repeat className="w-3 h-3 lg:w-3.5 lg:h-3.5" />
              </button>
            </MidiLearnable>

            {/* Playback Rate (MIDI-Learnable via knob/fader CC or pad/button Note!) */}
            <MidiLearnable
              target={`deck.${deckId}.playbackRate`}
              className="shrink-0"
            >
              <select
                value={deck.playbackRate}
                onChange={(e) => setDeckPlaybackRate(deckId, Number(e.target.value))}
                className="h-6 lg:h-7 px-1 lg:px-1.5 rounded bg-studio-surface border border-studio-border text-[10px] lg:text-[11px] font-mono text-slate-200 focus:outline-none focus:border-neon-cyan/60"
                title={t('deck.speed')}
              >
                {PLAYBACK_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate.toFixed(2).replace(/\.00$/, '.0')}x
                  </option>
                ))}
              </select>
            </MidiLearnable>
          </div>

          {/* Blend Mode + Crop + FX (Always visible at quarter-screen 920x520+ in both 2-Deck & 4-Deck!) */}
          <div className="flex items-center gap-0.5 lg:gap-1 min-w-0">
            <select
              value={deck.blendMode}
              onChange={(e) =>
                setDeckBlendMode(deckId, e.target.value as BlendMode)
              }
              className="h-6 lg:h-7 px-1 lg:px-1.5 rounded bg-studio-surface border border-studio-border text-[10px] lg:text-[11px] text-slate-200 focus:outline-none focus:border-neon-cyan/60 min-w-0 max-w-[74px] lg:max-w-[110px]"
              title={t('deck.blendMode')}
            >
              {BLEND_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`blend.${mode}`)}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowGeometry((v) => !v)}
              className={`h-6 lg:h-7 px-1.5 lg:px-2 rounded border text-[10px] lg:text-[11px] flex items-center gap-1 transition-colors shrink-0 ${
                showGeometry
                  ? 'bg-neon-cyan/20 border-neon-cyan/60 text-neon-cyan'
                  : 'bg-studio-surface border-studio-border text-slate-300 hover:border-neon-cyan/50 hover:text-neon-cyan'
              }`}
              title={t('deck.cropTransform')}
            >
              <Crop className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={() => setShowFxEq((v) => !v)}
              className={`h-6 lg:h-7 px-1.5 lg:px-2 rounded border text-[10px] lg:text-[11px] flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                showFxEq
                  ? 'bg-neon-violet/20 border-neon-violet text-neon-violet'
                  : 'bg-studio-surface border-studio-border text-slate-300 hover:border-neon-violet/50 hover:text-neon-violet'
              }`}
              title={t('deck.fx')}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span className={isHorizontal ? 'hidden md:inline' : 'hidden xl:inline'}>
                {t('deck.fx')}
              </span>
            </button>
          </div>
        </div>

        {/* Opacity & Audio Cue Row (Responsive Flex: CUE button is ALWAYS visible & clickable even in 4-Deck at 640x400!) */}
        <div className="flex items-center gap-1 lg:gap-2 pt-1 border-t border-studio-border/60 min-w-0">
          {/* Opacity Fader */}
          <MidiLearnable
            target={`deck.${deckId}.opacity`}
            preferredMode="absolute"
            className="flex-1 min-w-[44px]"
          >
            <div className="flex items-center gap-1 min-w-0">
              <span
                className="text-[9px] lg:text-[10px] text-slate-400 shrink-0"
                title={t('deck.opacity')}
              >
                <span className={isHorizontal ? 'hidden lg:inline' : 'hidden 2xl:inline'}>
                  {t('deck.opacity')}
                </span>
                <span className={isHorizontal ? 'lg:hidden font-mono' : '2xl:hidden font-mono'}>
                  α
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={deck.opacity}
                onChange={(e) => setDeckOpacity(deckId, Number(e.target.value))}
                className="vj-fader flex-1 min-w-0"
              />
            </div>
          </MidiLearnable>

          {/* Audio Mute + Gain + CUE */}
          <div className="flex items-center gap-1 shrink-0">
            <MidiLearnable target={`deck.${deckId}.mute`} preferredMode="toggle">
              <button
                type="button"
                onClick={() => toggleDeckMute(deckId)}
                className={`p-1 rounded border shrink-0 ${
                  deck.audio.muted
                    ? 'bg-red-500/20 border-red-500/50 text-red-400'
                    : 'bg-studio-surface border-studio-border text-slate-300'
                }`}
                title={t('deck.mute')}
              >
                {deck.audio.muted ? (
                  <VolumeX className="w-3 h-3" />
                ) : (
                  <Volume2 className="w-3 h-3" />
                )}
              </button>
            </MidiLearnable>

            <MidiLearnable
              target={`deck.${deckId}.gain`}
              preferredMode="absolute"
              className="w-8 sm:w-10 lg:w-14 shrink-0"
            >
              <input
                type="range"
                min={0}
                max={1.25}
                step={0.01}
                value={deck.audio.gain}
                onChange={(e) => setDeckGain(deckId, Number(e.target.value))}
                className="vj-fader w-full"
                title={t('deck.volume')}
              />
            </MidiLearnable>

            <MidiLearnable
              target={`deck.${deckId}.cue`}
              preferredMode="toggle"
              className="shrink-0"
            >
              <button
                type="button"
                onClick={() => {
                  if (videoRef.current) {
                    audioEngine.attachDeckVideo(deckId, videoRef.current);
                  }
                  void audioEngine.resume();
                  toggleDeckCue(deckId);
                }}
                className={`flex items-center gap-0.5 lg:gap-1 px-1.5 lg:px-2 py-0.5 lg:py-1 rounded text-[9px] lg:text-[10px] font-mono font-bold border transition-all whitespace-nowrap shrink-0 ${
                  deck.audio.cueEnabled
                    ? 'bg-neon-amber/20 border-neon-amber text-neon-amber shadow-neon-amber'
                    : 'bg-studio-surface border-studio-border text-slate-400 hover:text-slate-200'
                }`}
                title={t('deck.cue')}
              >
                <Headphones className="w-3 h-3 shrink-0" />
                <span>CUE</span>
              </button>
            </MidiLearnable>
          </div>
        </div>

        {/* Collapsible Transform & Crop Drawer */}
        {showGeometry && (
          <div className="pt-2 border-t border-studio-border/80 space-y-2 text-[10px]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-neon-cyan">
                {t('deck.cropTransform')}
              </span>
              <button
                type="button"
                onClick={() => resetDeckGeometry(deckId)}
                className="flex items-center gap-1 text-slate-400 hover:text-slate-200"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>{t('deck.resetGeometry')}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              <MidiLearnable target={`deck.${deckId}.scale`} preferredMode="absolute">
                <label className="flex items-center gap-1.5">
                  <span className="text-slate-400 w-10 shrink-0">{t('deck.scale')}</span>
                  <input
                    type="range"
                    min={0.1}
                    max={3}
                    step={0.01}
                    value={deck.transform.scale}
                    onChange={(e) =>
                      setDeckTransform(deckId, { scale: Number(e.target.value) })
                    }
                    className="vj-fader flex-1"
                  />
                  <span className="font-mono text-slate-300 w-8 text-right">
                    {deck.transform.scale.toFixed(1)}x
                  </span>
                </label>
              </MidiLearnable>

              <MidiLearnable target={`deck.${deckId}.rotation`} preferredMode="absolute">
                <label className="flex items-center gap-1.5">
                  <span className="text-slate-400 w-10 shrink-0">{t('deck.rotation')}</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={deck.transform.rotation}
                    onChange={(e) =>
                      setDeckTransform(deckId, { rotation: Number(e.target.value) })
                    }
                    className="vj-fader flex-1"
                  />
                  <span className="font-mono text-slate-300 w-8 text-right">
                    {deck.transform.rotation}°
                  </span>
                </label>
              </MidiLearnable>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400 w-10 shrink-0">{t('deck.offsetX')}</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={deck.transform.offsetX}
                  onChange={(e) =>
                    setDeckTransform(deckId, { offsetX: Number(e.target.value) })
                  }
                  className="vj-fader flex-1"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400 w-10 shrink-0">{t('deck.offsetY')}</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={deck.transform.offsetY}
                  onChange={(e) =>
                    setDeckTransform(deckId, { offsetY: Number(e.target.value) })
                  }
                  className="vj-fader flex-1"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400 w-10 shrink-0">{t('deck.cropLeft')}</span>
                <input
                  type="range"
                  min={0}
                  max={0.45}
                  step={0.01}
                  value={deck.crop.left}
                  onChange={(e) =>
                    setDeckCrop(deckId, { left: Number(e.target.value) })
                  }
                  className="vj-fader flex-1"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400 w-10 shrink-0">{t('deck.cropRight')}</span>
                <input
                  type="range"
                  min={0}
                  max={0.45}
                  step={0.01}
                  value={deck.crop.right}
                  onChange={(e) =>
                    setDeckCrop(deckId, { right: Number(e.target.value) })
                  }
                  className="vj-fader flex-1"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400 w-10 shrink-0">{t('deck.cropTop')}</span>
                <input
                  type="range"
                  min={0}
                  max={0.45}
                  step={0.01}
                  value={deck.crop.top}
                  onChange={(e) =>
                    setDeckCrop(deckId, { top: Number(e.target.value) })
                  }
                  className="vj-fader flex-1"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400 w-10 shrink-0">{t('deck.cropBottom')}</span>
                <input
                  type="range"
                  min={0}
                  max={0.45}
                  step={0.01}
                  value={deck.crop.bottom}
                  onChange={(e) =>
                    setDeckCrop(deckId, { bottom: Number(e.target.value) })
                  }
                  className="vj-fader flex-1"
                />
              </label>
            </div>
          </div>
        )}

        {/* Collapsible Deck Visual FX Drawer */}
        {showFxEq && (
          <div className="pt-2 border-t border-studio-border/80 space-y-2.5 text-[10px]">
            {/* Deck Visual FX */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-neon-violet">
                  {t('deck.fx')}
                </span>
                <button
                  type="button"
                  onClick={() => resetDeckFilters(deckId)}
                  className="flex items-center gap-1 text-slate-400 hover:text-slate-200"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>{t('master.resetFx')}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                {(
                  ['rgbSplit', 'kaleidoscope', 'sobelEdge', 'mosaic', 'strobe'] as const
                ).map((fxKey) => (
                  <MidiLearnable key={fxKey} target={`deck.${deckId}.fx.${fxKey}`}>
                    <label className="flex items-center gap-1.5">
                      <span className="text-slate-400 w-14 shrink-0 truncate">
                        {t(`filters.${fxKey}`)}
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={deck.filters[fxKey]}
                        onChange={(e) =>
                          setDeckFilter(deckId, fxKey, Number(e.target.value))
                        }
                        className="vj-fader flex-1"
                      />
                    </label>
                  </MidiLearnable>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    setDeckFilter(deckId, 'invert', !deck.filters.invert)
                  }
                  className={`py-1 rounded border font-medium transition-colors ${
                    deck.filters.invert
                      ? 'bg-neon-magenta/20 border-neon-magenta text-neon-magenta'
                      : 'bg-studio-surface border-studio-border text-slate-300'
                  }`}
                >
                  {t('filters.invert')}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <label className="space-y-0.5">
                  <span className="text-slate-400 block">{t('filters.hue')}</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={deck.filters.hue}
                    onChange={(e) =>
                      setDeckFilter(deckId, 'hue', Number(e.target.value))
                    }
                    className="vj-fader w-full"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-400 block">{t('filters.saturation')}</span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.02}
                    value={deck.filters.saturation}
                    onChange={(e) =>
                      setDeckFilter(deckId, 'saturation', Number(e.target.value))
                    }
                    className="vj-fader w-full"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-400 block">{t('filters.contrast')}</span>
                  <input
                    type="range"
                    min={0.2}
                    max={2}
                    step={0.02}
                    value={deck.filters.contrast}
                    onChange={(e) =>
                      setDeckFilter(deckId, 'contrast', Number(e.target.value))
                    }
                    className="vj-fader w-full"
                  />
                </label>
              </div>
            </div>
          </div>
        )}
      </div>
      </div>
      </div>

      {showCaptureModal && (
        <CaptureSourceModal
          deckId={deckId}
          onClose={() => setShowCaptureModal(false)}
          onSelectSource={(sourceId, label) =>
            void handleSelectCapture(sourceId, label)
          }
        />
      )}
    </section>
  );
};
