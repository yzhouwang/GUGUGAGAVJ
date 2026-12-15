import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Radio, FolderOpen, RotateCw, Bookmark, Trash2 } from 'lucide-react';
import { useDjay, settings, startDjay, stopDjay, mapSong, retry } from '../../djay/automation';
import { ids, songKey } from '../../djay/model';
import type { Mapping } from '../../djay/select';

const button = 'rounded-md px-2.5 py-1.5 bg-studio-surface text-slate-200 hover:text-neon-cyan disabled:opacity-50 disabled:cursor-default inline-flex items-center justify-center gap-1.5 whitespace-nowrap';
const field = 'bg-studio-bg border border-studio-border text-slate-100 rounded-md py-1.5 px-2 min-w-0 focus:outline-neon-cyan';
const filename = (path: string) => path.split(/[\\/]/).pop();

function Offset({ song, value }: { song: string; value: number }) {
  const { t } = useTranslation();
  return <label className="flex items-center gap-1 text-slate-400 whitespace-nowrap" title={t('djay.offsetHelp')}>
    {t('djay.offset')}
    <input aria-label={t('djay.offset')} type="number" step="0.1" min="-3600" max="3600"
      className={field + ' w-20 font-mono'} defaultValue={value}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={e => {
        const offset = Math.min(3600, Math.max(-3600, Number(e.currentTarget.value) || 0));
        e.currentTarget.value = String(offset);
        if (offset !== value) mapSong(song, { offset }, false);
      }} />s
  </label>;
}

function DjayDialog({ close }: { close: () => void }) {
  const { t } = useTranslation();
  const { status, frame, slots, prefs, error } = useDjay();
  const [library, setLibrary] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [notice, setNotice] = useState('');
  const running = status !== 'off' && status !== 'error';
  const songs = Object.entries(prefs.songs);
  const valid = Number.isInteger(prefs.port) && prefs.port >= 1024 && prefs.port <= 65535;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  async function pickFile(key?: string) {
    setNotice('');
    try {
      const media = await window.luminaAPI?.openLocalVideoDialog();
      if (!media) return;
      if (!/\.(mp4|webm|mov|m4v|mkv|avi|flv|ts|ogg|ogv)$/i.test(media.fileName)) {
        setNotice(t('djay.invalid'));
        return;
      }
      if (key) mapSong(key, { file: media.filePath, url: undefined });
      else settings({ fallback: media.filePath });
    } catch { setNotice(t('djay.invalid')); }
  }

  const mapped = (key: string, mapping: Mapping) => {
    const [name, by] = JSON.parse(key);
    return <div key={key} className="flex gap-2 items-center py-2 border-b border-studio-border">
      <div className="flex-1 min-w-0">
        <div className="truncate font-semibold">{name} {by && ' · ' + by}</div>
        <div className="text-slate-400 truncate" title={mapping.file || mapping.url}>
          {mapping.file ? filename(mapping.file) : mapping.url || t('djay.offset')}
        </div>
      </div>
      <Offset key={key + mapping.offset} song={key} value={mapping.offset} />
      <button className={button} title={t('djay.local')} onClick={() => void pickFile(key)}><FolderOpen size={15}/></button>
      <button className={button} title={t('djay.forget')} onClick={() => mapSong(key, null)}><Trash2 size={15}/></button>
    </div>;
  };

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-5"
    onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <section role="dialog" aria-label="djay Pro OSC" aria-modal="true"
      className="bg-studio-panel text-slate-200 rounded-2xl border border-studio-border p-5 w-[660px] max-w-full max-h-full overflow-y-auto text-xs space-y-4 select-text">
      <div className="flex items-center gap-3">
        <Radio size={20} className="text-neon-cyan"/>
        <h2 className="font-bold text-base">djay Pro · Auto VJ</h2>
        <span role="status" className={'font-semibold ' + (status === 'live' ? 'text-neon-emerald' : 'text-neon-amber')}>{t('djay.' + status)}</span>
        <button aria-label="Close" className={button + ' ml-auto'} onClick={close}><X size={16}/></button>
      </div>
      <div className="rounded-xl bg-studio-bg p-3 space-y-2.5">
        <div className="flex gap-2 items-center">
          <span className="font-mono text-sm">127.0.0.1</span>
          <span className="text-slate-400">UDP</span>
          <input className={field + ' w-24 font-mono'} type="number" min="1024" max="65535" disabled={running}
            aria-label="OSC port" value={prefs.port || ''} onChange={e => settings({ port: Number(e.target.value) })}/>
          <button className={button + ' ml-auto border border-neon-cyan text-neon-cyan font-bold'} disabled={status === 'starting' || !valid}
            onClick={() => running ? stopDjay() : void startDjay()}>{t(running ? 'djay.stop' : 'djay.start')}</button>
        </div>
        <div className="text-slate-300 leading-relaxed">{t('djay.guide')}</div>
        {status === 'live' && !ids.some(id => frame.decks[id].title) &&
          <p className="font-semibold text-neon-amber">{t('djay.refresh')}</p>}
        {(error || !valid) && <div role="alert" className="text-neon-amber break-words">{error || 'UDP 1024–65535'}</div>}
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={prefs.online} onChange={e => settings({ online: e.target.checked })} />
          {t('djay.online')}
        </label>
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-slate-400">{t('djay.backup')}</span>
          <button className={button + ' min-w-0'} onClick={() => void pickFile()}>
            <FolderOpen size={14} className="shrink-0"/><span className="truncate">{filename(prefs.fallback) || t('djay.local')}</span>
          </button>
          {prefs.fallback && <button className={button} title={t('djay.forget')} onClick={() => settings({ fallback: '' })}><X size={14}/></button>}
        </div>
      </div>
      <div className="flex border-b border-studio-border gap-5">
        {[false, true].map(lib => <button key={String(lib)} onClick={() => setLibrary(lib)}
          className={'font-semibold pb-2 border-b-2 ' + (library === lib ? 'border-neon-cyan text-neon-cyan' : 'border-transparent text-slate-400')}>
          {lib ? t('djay.library') + ' (' + songs.length + ')' : t('djay.decks')}
        </button>)}
        {!library && <span className="ml-auto text-slate-400 font-mono">A/C ─ {Math.round(frame.crossfader * 100)}% ─ B/D</span>}
      </div>
      {notice && <p className="text-neon-amber">{notice}</p>}
      {library ? <div>
        <div className="flex gap-2 mb-2">
          <input type="text" className={field + ' flex-1'} placeholder={t('djay.title')} value={title} onChange={e => setTitle(e.target.value)}/>
          <input type="text" className={field + ' flex-1'} placeholder={t('djay.artist')} value={artist} onChange={e => setArtist(e.target.value)}/>
          <button disabled={!title.trim()} className={button} onClick={() => void pickFile(songKey({ title, artist }))}>
            <FolderOpen size={14}/>{t('djay.local')}
          </button>
        </div>
        {songs.map(([key, mapping]) => mapped(key, mapping))}
      </div> : <div className="space-y-2">
        {ids.map((id, i) => {
          const deck = frame.decks[id];
          const slot = slots[id];
          const key = songKey(deck);
          const mapping = prefs.songs[key];
          const url = slot.stage === 'ready' && slot.choice?.url;
          return <div key={id} className="flex items-center gap-2 p-2 rounded-lg bg-studio-bg">
            <span className={'shrink-0 font-mono font-bold ' + (deck.playing ? 'text-neon-emerald' : 'text-slate-400')}>{i + 1} → {id}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold" title={deck.title}>{deck.title || t('djay.idle')}{deck.artist && ' · ' + deck.artist}</div>
              {key && <div className="truncate text-slate-400 font-mono">{deck.playing ? '▶' : 'Ⅱ'} {(deck.time ?? 0).toFixed(1)}s · {deck.bpm.toFixed(1)} BPM · {Math.round(deck.line * 100)}%</div>}
              {key && <div className={'truncate ' + (slot.stage === 'miss' ? 'text-neon-amber' : 'text-neon-cyan')} title={slot.label}>
                {t('djay.' + slot.stage)} {slot.label && ' · ' + slot.label}
              </div>}
            </div>
            {key && <>
              <Offset key={key + (mapping?.offset || 0)} song={key} value={mapping?.offset || 0}/>
              <button className={button} title={t('djay.local')} onClick={() => void pickFile(key)}><FolderOpen size={14}/></button>
              {url && <button className={button} title={t('djay.pin')} onClick={() => mapSong(key, { url, file: undefined }, false)}>
                <Bookmark size={14} fill={url === mapping?.url ? 'currentColor' : 'none'}/>
              </button>}
              <button className={button} title={t('djay.retry')} onClick={() => retry(id)}><RotateCw size={14}/></button>
            </>}
          </div>;
        })}
      </div>}
      <p className="text-slate-400 leading-relaxed">{t('djay.offsetHelp')}</p>
    </section>
  </div>;
}

export function DjayPanel() {
  const [open, setOpen] = useState(false);
  const status = useDjay(s => s.status);
  return <>
    <button className={'inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs font-semibold ' +
      (status === 'live' ? 'text-neon-emerald border-neon-emerald' : status === 'off' ? 'border-studio-border text-slate-200' : 'border-neon-amber text-neon-amber')}
      title="djay Pro OSC" onClick={() => setOpen(true)}>
      <Radio size={14}/>djay
    </button>
    {open && <DjayDialog close={() => setOpen(false)} />}
  </>;
}
