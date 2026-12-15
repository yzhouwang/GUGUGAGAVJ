import { createSocket, type Socket } from 'node:dgram';
import { emptyDeck, emptyFrame, ids, type DjayFrame } from '../../src/djay/model.ts';

// djay Pro 6.0.2 on macOS sends UTF-16 \uXXXX escapes, including surrogate
// pairs. Also accept older escaped byte triplets and plain OSC UTF-8.
export function decodeText(value: string): string {
  return value.replace(/\\u([0-9a-fA-F]{4})|(?:\\\d{3})+/g, (run, unit) => {
    if (unit) return String.fromCharCode(parseInt(unit, 16));
    const parts = run.split('\\').slice(1);
    for (const base of [8, 10]) {
      if (base === 8 && /[89]/.test(run)) continue;
      const bytes = parts.map(s => parseInt(s, base));
      if (bytes.some(b => b > 255 || b < 32)) continue;
      const text = Buffer.from(bytes).toString('utf8');
      if (!text.includes('\uFFFD')) return text;
    }
    return run;
  }).trim();
}

function apply(frame: DjayFrame, address: string, value: string | number): boolean {
  if (typeof value === 'number' && !Number.isFinite(value)) return false;
  if (address === '/djay/mixer/crossfader' && typeof value === 'number') {
    frame.crossfader = Math.min(1, Math.max(0, value));
    return true;
  }
  const match = /^\/djay\/(mixer\/)?turntable([1-4])\/(.+)$/.exec(address);
  if (!match) return false;
  const id = ids[Number(match[2]) - 1];
  const deck = frame.decks[id];
  const field = match[3];
  if (match[1]) {
    if (typeof value !== 'number' || !['lineFader', 'externalLineFader'].includes(field)) return false;
    deck.line = Math.min(1, Math.max(0, value));
    return true;
  }
  if (typeof value === 'string') {
    const text = decodeText(value);
    switch (field) {
      case 'song/title': deck.title = text; break;
      case 'song/artist': deck.artist = text; break;
      case 'song/album': deck.album = text; break;
      default: return false;
    }
    return true;
  }
  switch (field) {
    case 'song/loaded':
      if (!value) frame.decks[id] = { ...emptyDeck(), line: deck.line, revision: deck.revision + 1 };
      break;
    case 'song/bpm': deck.baseBpm = Math.max(0, value); break;
    case 'playback/bpm': deck.bpm = Math.max(0, value); break;
    case 'playback/time': deck.time = value; break;
    case 'playback/playing': deck.playing = value > 0; break;
    case 'playback/beat': deck.beat = value; break;
    default: return false;
  }
  return true;
}

// OSC 1.0 scalar messages and bounded nested bundles. Ignore unrelated messages,
// including high-frequency level meters. No OSC value is a file name or URL.
export function readPacket(packet: Buffer, frame: DjayFrame, depth = 0): boolean {
  if (packet.length < 8 || packet.length % 4 || depth > 6) return false;
  if (packet.toString('ascii', 0, 8) === '#bundle\0') {
    let changed = false;
    for (let pos = 16; pos + 4 <= packet.length;) {
      const size = packet.readUInt32BE(pos);
      pos += 4;
      if (!size || size % 4 || pos + size > packet.length) break;
      changed = readPacket(packet.subarray(pos, pos + size), frame, depth + 1) || changed;
      pos += size;
    }
    return changed;
  }
  const end = packet.indexOf(0);
  const tag = (end + 4) & ~3;
  if (end < 1 || end > 96 || tag + 4 > packet.length || packet[tag] !== 44 || packet[tag + 2]) return false;
  const address = packet.toString('utf8', 0, end);
  const data = tag + 4;
  const type = String.fromCharCode(packet[tag + 1]);
  if (type === 'T' || type === 'F') return apply(frame, address, Number(type === 'T'));
  if (data + 4 > packet.length) return false;
  if (type === 's') {
    const stop = packet.indexOf(0, data);
    return stop >= data && stop - data <= 4096 && apply(frame, address, packet.toString('utf8', data, stop));
  }
  if (type === 'i') return apply(frame, address, packet.readInt32BE(data));
  if (type === 'f') return apply(frame, address, packet.readFloatBE(data));
  if (type === 'd' && data + 8 <= packet.length) return apply(frame, address, packet.readDoubleBE(data));
  return false;
}

export class DjayReceiver {
  private socket?: Socket;
  private timer?: NodeJS.Timeout;

  async start(port: number, publish: (frame: DjayFrame | null) => void): Promise<void> {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid OSC port');
    if (this.socket) throw new Error('OSC is already running');
    const socket = this.socket = createSocket('udp4');
    const frame = emptyFrame();
    let dirty = false;
    socket.on('message', packet => {
      if (readPacket(packet, frame)) dirty = true;
    });
    await new Promise<void>((resolve, reject) => {
      let live = false;
      socket.on('error', err => {
        if (this.socket === socket) this.stop();
        if (live) publish(null);
        else reject(err);
      });
      socket.once('close', () => { if (!live) reject(new Error('OSC stopped')); });
      socket.bind(port, '127.0.0.1', () => {
        if (this.socket !== socket) return;
        live = true;
        this.timer = setInterval(() => {
          if (dirty) publish(frame);
          dirty = false;
        }, 33);
        resolve();
      });
    });
  }

  stop() {
    clearInterval(this.timer);
    this.socket?.close();
    this.socket = undefined;
  }
}
