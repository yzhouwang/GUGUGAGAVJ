import { useVJStore } from '../store/useVJStore';
import type { DeckId } from '../types/vj';

export interface AudioOutputDevice {
  deviceId: string;
  label: string;
}

interface DeckAudioStrip {
  source: MediaElementAudioSourceNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  channelGain: GainNode;
  mainSend: GainNode;
  cueSend: GainNode;
}

type SinkCapableAudioContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

type SinkCapableAudioElement = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

/**
 * Multi-deck Web Audio API Mixer with 3-Band EQ and Multi-Soundcard CUE Monitoring.
 *
 * Architecture:
 * - Single low-overhead AudioContext for Main PA output (`masterCtx.setSinkId`)
 * - Dedicated CUE bus via `createMediaStreamDestination()` -> offscreen `<audio>`
 *   element routed to a separate Headphone soundcard (`cueAudioEl.setSinkId`)
 * - Allows VJs to pre-listen (CUE) to any deck in headphones even while muted on stage.
 */
class VJAudioEngine {
  private ctx: SinkCapableAudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;
  private cueGain: GainNode | null = null;
  private cueDest: MediaStreamAudioDestinationNode | null = null;
  private cueAudioEl: SinkCapableAudioElement | null = null;

  private strips = new Map<DeckId, DeckAudioStrip>();
  private boundElements = new WeakSet<HTMLVideoElement>();
  private unsubscribeStore: (() => void) | null = null;

  private mainDeviceId = 'default';
  private cueDeviceId = 'default';
  private cueVolume = 0.85;

  private ensureInitialized(): SinkCapableAudioContext {
    if (this.ctx) return this.ctx;

    const ctx = new AudioContext({ latencyHint: 'interactive' }) as SinkCapableAudioContext;
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 1.0;
    this.masterAnalyser = ctx.createAnalyser();
    this.masterAnalyser.fftSize = 256;
    this.masterAnalyser.smoothingTimeConstant = 0.6;
    this.freqBins = new Uint8Array(new ArrayBuffer(this.masterAnalyser.frequencyBinCount));
    this.masterGain.connect(this.masterAnalyser);
    this.masterAnalyser.connect(ctx.destination);

    this.cueGain = ctx.createGain();
    this.cueGain.gain.value = this.cueVolume;
    this.cueDest = ctx.createMediaStreamDestination();
    this.cueGain.connect(this.cueDest);

    const cueEl = document.createElement('audio') as SinkCapableAudioElement;
    cueEl.autoplay = true;
    cueEl.srcObject = this.cueDest.stream;
    this.cueAudioEl = cueEl;

    let prevState = useVJStore.getState();
    this.unsubscribeStore = useVJStore.subscribe((nextState) => {
      const pm = prevState.master;
      const nm = nextState.master;
      const masterAudioChanged =
        pm.blackout !== nm.blackout ||
        pm.outputSource !== nm.outputSource ||
        pm.layoutMode !== nm.layoutMode ||
        pm.crossfader !== nm.crossfader ||
        pm.crossfaderLeft !== nm.crossfaderLeft ||
        pm.crossfaderRight !== nm.crossfaderRight;

      if (masterAudioChanged) {
        prevState = nextState;
        this.syncAllDecks();
        return;
      }

      for (const deckId of this.strips.keys()) {
        const pd = prevState.decks[deckId];
        const nd = nextState.decks[deckId];
        if (pd.audio !== nd.audio || pd.opacity !== nd.opacity) {
          this.syncDeck(deckId);
        }
      }
      prevState = nextState;
    });

    return ctx;
  }

  async resume(): Promise<void> {
    const ctx = this.ensureInitialized();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (this.cueAudioEl && this.cueAudioEl.paused) {
      this.cueAudioEl.play().catch(() => {});
    }
  }

  attachDeckVideo(deckId: DeckId, video: HTMLVideoElement): void {
    if (this.boundElements.has(video)) return;

    const ctx = this.ensureInitialized();
    // Keep HTMLVideoElement unmuted at 1.0 because Web Audio owns gain/mute/routing
    video.muted = false;
    video.volume = 1.0;

    const source = ctx.createMediaElementSource(video);
    const eqLow = ctx.createBiquadFilter();
    eqLow.type = 'lowshelf';
    eqLow.frequency.value = 250;

    const eqMid = ctx.createBiquadFilter();
    eqMid.type = 'peaking';
    eqMid.frequency.value = 1000;
    eqMid.Q.value = 1.0;

    const eqHigh = ctx.createBiquadFilter();
    eqHigh.type = 'highshelf';
    eqHigh.frequency.value = 4000;

    const channelGain = ctx.createGain();
    const mainSend = ctx.createGain();
    const cueSend = ctx.createGain();

    // GainNodes start at unity. Never leak the first audio samples of muted clips.
    mainSend.gain.value = 0;
    cueSend.gain.value = 0;
    source.connect(eqLow);
    eqLow.connect(eqMid);
    eqMid.connect(eqHigh);
    eqHigh.connect(channelGain);

    channelGain.connect(mainSend);
    channelGain.connect(cueSend);

    if (this.masterGain) mainSend.connect(this.masterGain);
    if (this.cueGain) cueSend.connect(this.cueGain);

    this.strips.set(deckId, {
      source,
      eqLow,
      eqMid,
      eqHigh,
      channelGain,
      mainSend,
      cueSend,
    });
    this.boundElements.add(video);

    this.syncDeck(deckId);
  }

  private syncAllDecks(): void {
    for (const deckId of this.strips.keys()) {
      this.syncDeck(deckId);
    }
  }

  private syncDeck(deckId: DeckId): void {
    const strip = this.strips.get(deckId);
    if (!strip || !this.ctx) return;

    const { decks, master } = useVJStore.getState();
    const deck = decks[deckId];
    const now = this.ctx.currentTime;
    const tc = 0.015; // 15ms smooth de-zipper time constant

    strip.eqLow.gain.setTargetAtTime(deck.audio.eqLow, now, tc);
    strip.eqMid.gain.setTargetAtTime(deck.audio.eqMid, now, tc);
    strip.eqHigh.gain.setTargetAtTime(deck.audio.eqHigh, now, tc);
    strip.channelGain.gain.setTargetAtTime(deck.audio.gain, now, tc);

    // Crossfader equal-power audio weight for ANY active Deck pair (A/B/C/D <-> A/B/C/D)
    let xfadeWeight = 1.0;
    if (master.outputSource !== 'PGM') {
      xfadeWeight = deckId === master.outputSource ? 1.0 : 0.0;
    } else if (master.layoutMode === 'mix') {
      if (deckId === master.crossfaderLeft && deckId === master.crossfaderRight) {
        xfadeWeight = 1.0;
      } else if (deckId === master.crossfaderLeft) {
        xfadeWeight = Math.cos(master.crossfader * Math.PI * 0.5);
      } else if (deckId === master.crossfaderRight) {
        xfadeWeight = Math.sin(master.crossfader * Math.PI * 0.5);
      } else {
        // Non-crossfader overlay decks scale audio by visual opacity (0% = silent on PA, CUE still works)
        xfadeWeight = deck.opacity;
      }
    }

    const mainTarget = deck.audio.muted || master.blackout ? 0 : xfadeWeight;
    const cueTarget = deck.audio.cueEnabled ? 1 : 0;

    if (deck.djay && deck.audio.muted && !deck.audio.cueEnabled) {
      for (const send of [strip.mainSend, strip.cueSend]) {
        send.gain.cancelScheduledValues(now);
        send.gain.setValueAtTime(0, now);
      }
      return;
    }
    strip.mainSend.gain.setTargetAtTime(mainTarget, now, tc);
    strip.cueSend.gain.setTargetAtTime(cueTarget, now, tc);
  }

  async listOutputDevices(): Promise<AudioOutputDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audiooutput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Audio Output ${idx + 1}`,
      }));
  }

  async setMainOutputDevice(deviceId: string): Promise<void> {
    this.mainDeviceId = deviceId;
    const ctx = this.ensureInitialized();
    if (typeof ctx.setSinkId === 'function') {
      await ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
    }
  }

  async setCueOutputDevice(deviceId: string): Promise<void> {
    this.cueDeviceId = deviceId;
    this.ensureInitialized();
    if (this.cueAudioEl && typeof this.cueAudioEl.setSinkId === 'function') {
      await this.cueAudioEl.setSinkId(deviceId);
    }
  }

  setCueVolume(volume: number): void {
    this.cueVolume = Math.max(0, Math.min(1.5, volume));
    if (this.cueGain && this.ctx) {
      this.cueGain.gain.setTargetAtTime(this.cueVolume, this.ctx.currentTime, 0.015);
    }
  }

  /**
   * Returns normalized low-frequency energy (0..1) from the master mix bus
   * for fallback real-time BPM / beat detection when Pro DJ Link is offline.
   */
  getMasterBassEnergy(): number {
    if (!this.masterAnalyser || !this.freqBins || !this.ctx || this.ctx.state !== 'running') {
      return 0;
    }
    this.masterAnalyser.getByteFrequencyData(this.freqBins);
    // Low bins (~0..350Hz at 48kHz / 256 FFT -> bins 0..3)
    let sum = 0;
    const count = Math.min(4, this.freqBins.length);
    for (let i = 0; i < count; i++) {
      sum += this.freqBins[i];
    }
    return sum / (count * 255);
  }

  getRoutingState(): { mainDeviceId: string; cueDeviceId: string; cueVolume: number } {
    return {
      mainDeviceId: this.mainDeviceId,
      cueDeviceId: this.cueDeviceId,
      cueVolume: this.cueVolume,
    };
  }

  destroy(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    for (const strip of this.strips.values()) {
      strip.source.disconnect();
      strip.eqLow.disconnect();
      strip.eqMid.disconnect();
      strip.eqHigh.disconnect();
      strip.channelGain.disconnect();
      strip.mainSend.disconnect();
      strip.cueSend.disconnect();
    }
    this.strips.clear();
    if (this.cueAudioEl) {
      this.cueAudioEl.pause();
      this.cueAudioEl.srcObject = null;
      this.cueAudioEl = null;
    }
    void this.ctx?.close();
    this.ctx = null;
  }
}

export const audioEngine = new VJAudioEngine();
