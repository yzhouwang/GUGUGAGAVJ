import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Cpu,
  Globe,
  Grid2x2,
  Columns2,
  MonitorUp,
  Zap,
  Leaf,
  Sun,
  Moon,
  ChevronDown,
  Disc3,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useVJStore } from '../../store/useVJStore';
import { setAppLocale } from '../../i18n';
import { useTheme } from '../../utils/theme';
import { trackSenseManager } from '../../engine/TrackSenseManager';
import { AudioRoutingPopover } from './AudioRoutingPopover';
import { StreamAuthPopover } from './StreamAuthPopover';
import { MidiPopover } from './MidiPopover';
import { DjayPanel } from './DjayPanel';
import { ProLinkPopover } from './ProLinkPopover';
import type { DisplayInfo } from '../../../electron/preload';
import type { OutputSource, SupportedLocale } from '../../types/vj';

const OUTPUT_SOURCES: OutputSource[] = ['PGM', 'A', 'B', 'C', 'D'];

const LOCALES: { code: SupportedLocale; label: string }[] = [
  { code: 'zh-CN', label: '中文' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'en-US', label: 'EN' },
];

const TelemetryHud: React.FC = () => {
  const fps = useVJStore((s) => s.master.fps);
  const [metrics, setMetrics] = useState<{ cpuPercent: number; memoryMb: number } | null>(
    null
  );

  useEffect(() => {
    if (!window.luminaAPI?.getAppMetrics) return;
    let active = true;
    const poll = async () => {
      // Skip Windows kernel working-set scan when the 2xl HUD is hidden or window minimized
      if (document.hidden || window.innerWidth < 1536) return;
      try {
        const m = await window.luminaAPI?.getAppMetrics();
        if (active && m) setMetrics(m);
      } catch {
        // Ignore transient metric read error
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <div className="hidden 2xl:flex items-center gap-1.5 px-2 py-1 rounded bg-studio-bg border border-studio-border text-[11px] font-mono text-slate-400 whitespace-nowrap shrink-0">
      <Cpu className="w-3.5 h-3.5 text-neon-cyan shrink-0" />
      <span className="text-slate-200">{fps} FPS</span>
      {metrics && (
        <>
          <span className="text-slate-600">|</span>
          <span
            className={
              metrics.cpuPercent > 30 ? 'text-neon-amber' : 'text-neon-emerald'
            }
          >
            {metrics.cpuPercent.toFixed(0)}% CPU
          </span>
          <span className="text-slate-600">|</span>
          <span
            className={metrics.memoryMb > 750 ? 'text-red-400' : 'text-slate-300'}
          >
            {metrics.memoryMb} MB
          </span>
        </>
      )}
    </div>
  );
};

export const TopToolbar: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { theme, toggleTheme } = useTheme();
  const viewMode = useVJStore((s) => s.viewMode);
  const setViewMode = useVJStore((s) => s.setViewMode);
  const master = useVJStore(
    useShallow((s) => ({
      qualityPreset: s.master.qualityPreset,
      outputWindowOpen: s.master.outputWindowOpen,
      outputSource: s.master.outputSource,
    }))
  );
  const setQualityPreset = useVJStore((s) => s.setQualityPreset);
  const setOutputWindowOpen = useVJStore((s) => s.setOutputWindowOpen);
  const setOutputSource = useVJStore((s) => s.setOutputSource);

  const [showOutputMenu, setShowOutputMenu] = useState(false);
  const [shazamOpen, setShazamOpen] = useState(false);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [selectedDisplayId, setSelectedDisplayId] = useState<number | undefined>(
    undefined
  );

  useEffect(() => {
    const unsubscribe = window.luminaAPI?.onOutputStatusChanged((isOpen) => {
      setOutputWindowOpen(isOpen);
    });
    const unsubShazam = window.luminaAPI?.onShazamWindowStatus((isOpen) => {
      setShazamOpen(isOpen);
    });
    return () => {
      unsubscribe?.();
      unsubShazam?.();
    };
  }, [setOutputWindowOpen]);

  const handleToggleProjector = async () => {
    if (window.luminaAPI) {
      const isOpen = await window.luminaAPI.toggleOutputWindow(selectedDisplayId);
      setOutputWindowOpen(isOpen);
    } else {
      setOutputWindowOpen(!master.outputWindowOpen);
    }
  };

  const handleOpenOutputMenu = async () => {
    const next = !showOutputMenu;
    setShowOutputMenu(next);
    if (next && window.luminaAPI?.getDisplays) {
      const list = await window.luminaAPI.getDisplays();
      setDisplays(list);
    }
  };

  return (
    <header className="h-10 lg:h-12 shrink-0 bg-studio-panel border-b border-studio-border px-2 lg:px-2.5 flex items-center justify-between gap-1 lg:gap-2 select-none overflow-visible">
      {/* Brand & Version */}
      <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
        <img
          src="./app-icon.png"
          alt="GUGUGAGAVJ"
          className="w-6 h-6 lg:w-7 lg:h-7 rounded-lg object-cover shadow-neon-cyan border border-studio-border shrink-0"
        />
        <div className="flex flex-col justify-center leading-tight">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="font-bold tracking-wide text-xs lg:text-sm text-white whitespace-nowrap">
              {t('app.title')}
            </span>
            <span className="hidden xl:inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-studio-surface border border-studio-border text-neon-cyan whitespace-nowrap shrink-0">
              {t('app.phaseBadge')}
            </span>
          </div>
          <span className="hidden 2xl:block text-[10px] text-slate-400 leading-none mt-0.5 whitespace-nowrap">
            {t('app.subtitle')}
          </span>
        </div>
      </div>

      {/* Center: 2-Deck / 4-Deck Switcher */}
      <div className="flex items-center bg-studio-bg p-0.5 rounded-md border border-studio-border shrink-0">
        <button
          type="button"
          onClick={() => setViewMode('2-deck')}
          className={`flex items-center gap-1 px-1.5 lg:px-2 py-0.5 lg:py-1 rounded text-[11px] lg:text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            viewMode === '2-deck'
              ? 'bg-neon-cyan/20 text-neon-cyan border border-neon-cyan/40 shadow-neon-cyan'
              : 'text-slate-400 hover:text-slate-200 border border-transparent'
          }`}
          title={t('toolbar.view2Deck')}
        >
          <Columns2 className="w-3.5 h-3.5 shrink-0" />
          <span>{t('toolbar.view2Deck')}</span>
        </button>
        <button
          type="button"
          onClick={() => setViewMode('4-deck')}
          className={`flex items-center gap-1 px-1.5 lg:px-2 py-0.5 lg:py-1 rounded text-[11px] lg:text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            viewMode === '4-deck'
              ? 'bg-neon-magenta/20 text-neon-magenta border border-neon-magenta/40 shadow-neon-magenta'
              : 'text-slate-400 hover:text-slate-200 border border-transparent'
          }`}
          title={t('toolbar.view4Deck')}
        >
          <Grid2x2 className="w-3.5 h-3.5 shrink-0" />
          <span>{t('toolbar.view4Deck')}</span>
        </button>
      </div>

      {/* Right: Quality, Telemetry, Pro DJ Link, Shazam, MIDI, Cookies, Audio, Output, Theme, Language */}
      <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
        {/* Quality Toggle */}
        <button
          type="button"
          onClick={() =>
            setQualityPreset(
              master.qualityPreset === 'performance' ? 'eco' : 'performance'
            )
          }
          className={`flex items-center gap-1 px-1.5 lg:px-2 py-1 rounded text-[11px] lg:text-xs font-mono border transition-colors whitespace-nowrap shrink-0 ${
            master.qualityPreset === 'performance'
              ? 'bg-studio-surface border-neon-emerald/40 text-neon-emerald'
              : 'bg-studio-surface border-neon-amber/40 text-neon-amber'
          }`}
          title="1080p30 / 720p30"
        >
          {master.qualityPreset === 'performance' ? (
            <Zap className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Leaf className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="hidden lg:inline">
            {master.qualityPreset === 'performance'
              ? t('toolbar.qualityPerformance')
              : t('toolbar.qualityEco')}
          </span>
        </button>

        {/* Live Performance Telemetry HUD (FPS / CPU / RAM) - isolated so TopToolbar never re-renders on FPS ticks */}
        <TelemetryHud />

        {/* Pioneer DJ / AlphaTheta Pro DJ Link Status & Monitor */}
        <DjayPanel />
        <ProLinkPopover />

        {/* Floating Anisong Shazam Trigger (manual launch only) */}
        <button
          type="button"
          onClick={() => void window.luminaAPI?.toggleShazamWindow()}
          className={`flex items-center gap-1 px-1.5 lg:px-2 py-1 rounded text-[11px] lg:text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
            shazamOpen
              ? 'bg-neon-magenta/20 border-neon-magenta text-neon-magenta shadow-neon-magenta'
              : 'bg-studio-surface border-studio-border text-slate-200 hover:border-neon-magenta/50 hover:text-neon-magenta'
          }`}
          title={t('shazam.windowTitle')}
        >
          <Disc3 className="w-3.5 h-3.5 shrink-0" />
          <span>{t('shazam.toolbarBtn')}</span>
        </button>

        {/* Web MIDI Hardware Controller + MIDI Learn */}
        <MidiPopover />

        {/* Stream Cookies Authentication */}
        <StreamAuthPopover />

        {/* Audio Multi-Soundcard CUE Routing */}
        <AudioRoutingPopover />

        {/* External Projector Output Split Button + Integrated Output Source Selector */}
        <div className="relative flex items-center shrink-0">
          <button
            type="button"
            onClick={handleToggleProjector}
            className={`flex items-center gap-1 px-1.5 lg:px-2 py-1 rounded-l text-[11px] lg:text-xs font-semibold border transition-all whitespace-nowrap shrink-0 ${
              master.outputWindowOpen
                ? 'bg-neon-emerald/20 border-neon-emerald text-neon-emerald shadow-neon-emerald'
                : 'bg-studio-surface border-studio-border text-slate-200 hover:border-neon-cyan/50 hover:text-neon-cyan'
            }`}
            title={
              master.outputWindowOpen
                ? t('toolbar.projectorOpen')
                : t('toolbar.projectorClosed')
            }
          >
            <MonitorUp className="w-3.5 h-3.5 shrink-0" />
            <span>
              {master.outputWindowOpen
                ? t('toolbar.projectorOpen')
                : t('toolbar.projectorClosed')}
            </span>
            {master.outputSource !== 'PGM' && (
              <span className="text-[10px] font-mono px-1 rounded bg-neon-amber/20 text-neon-amber">
                {master.outputSource}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleOpenOutputMenu()}
            className={`px-1 py-1 rounded-r border-y border-r transition-colors shrink-0 ${
              showOutputMenu
                ? 'bg-neon-cyan/20 border-neon-cyan text-neon-cyan'
                : 'bg-studio-surface border-studio-border text-slate-300 hover:text-neon-cyan'
            }`}
            title={t('toolbar.outputSourceTitle')}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {showOutputMenu && (
            <div className="absolute right-0 top-full mt-2 w-64 bg-studio-panel border border-studio-border rounded-lg shadow-2xl p-3 space-y-3 z-50">
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-white">
                  {t('toolbar.outputSourceTitle')}
                </div>
                <div className="grid grid-cols-5 gap-1 bg-studio-bg p-1 rounded">
                  {OUTPUT_SOURCES.map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setOutputSource(src)}
                      className={`py-1 rounded text-[10px] font-mono font-bold transition-colors ${
                        master.outputSource === src
                          ? 'bg-neon-cyan/20 text-neon-cyan border border-neon-cyan/60'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>
              </div>

              {displays.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] text-slate-400">
                    {t('toolbar.targetDisplay')}
                  </div>
                  <select
                    value={selectedDisplayId ?? ''}
                    onChange={(e) =>
                      setSelectedDisplayId(
                        e.target.value ? Number(e.target.value) : undefined
                      )
                    }
                    className="w-full h-7 px-2 rounded bg-studio-bg border border-studio-border text-[11px] text-slate-200 focus:outline-none focus:border-neon-cyan"
                  >
                    <option value="">{t('toolbar.autoDisplay')}</option>
                    {displays.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label} ({d.width}×{d.height})
                        {d.primary ? ' ★' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Dark / Light Neumorphism Theme Toggle */}
        <button
          type="button"
          onClick={() => {
            toggleTheme();
            window.setTimeout(() => trackSenseManager.notifyThemeChanged(), 20);
          }}
          className="p-1.5 rounded-lg bg-studio-surface text-slate-200 hover:text-neon-amber transition-colors shrink-0"
          title={
            theme === 'dark' ? t('toolbar.switchLight') : t('toolbar.switchDark')
          }
        >
          {theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5 text-neon-amber" />
          ) : (
            <Moon className="w-3.5 h-3.5 text-neon-violet" />
          )}
        </button>

        {/* Trilingual Switcher */}
        <div className="flex items-center bg-studio-bg p-0.5 rounded border border-studio-border shrink-0">
          <Globe className="w-3.5 h-3.5 text-slate-400 mx-1 shrink-0 hidden xl:block" />
          {LOCALES.map((loc) => {
            const active = i18n.language === loc.code;
            const shortLabel =
              loc.code === 'zh-CN' ? '中' : loc.code === 'ja-JP' ? '日' : 'EN';
            return (
              <button
                key={loc.code}
                type="button"
                onClick={() => setAppLocale(loc.code)}
                className={`px-1 lg:px-1.5 py-0.5 rounded text-[10px] lg:text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-studio-surface text-white border border-studio-border'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
                title={loc.label}
              >
                <span className="hidden lg:inline">{loc.label}</span>
                <span className="lg:hidden">{shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
};
