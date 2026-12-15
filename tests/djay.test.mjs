import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createSocket } from 'node:dgram';
import { packet, bundle } from './osc.cjs';
import { readPacket, decodeText, DjayReceiver } from '../electron/services/djayOsc.ts';
import { mixPair, transport, emptyFrame, emptyDeck, songKey } from '../src/djay/model.ts';
import { choices } from '../src/djay/select.ts';

test('OSC scalars, nested bundles, mixer values and unloading', () => {
  const frame = emptyFrame();
  const d = (field, value, type) => packet('turntable3/' + field, value, type);
  const data = bundle(d('song/title', '光'), d('song/artist', 'Aria'),
    d('song/bpm', 120), d('song/album', 'Test'), d('playback/bpm', 126),
    bundle(d('playback/time', 12.25, 'd'), d('playback/playing', 1, 'T'), d('playback/beat', 2, 'i')),
    packet('mixer/crossfader', 0.25), packet('mixer/turntable3/lineFader', 0.5));
  assert.ok(readPacket(data, frame));
  assert.deepEqual(frame.decks.C, { title: '光', artist: 'Aria', album: 'Test', baseBpm: 120,
    bpm: 126, playing: true, beat: 2, time: 12.25, line: 0.5, revision: 0 });
  assert.equal(frame.crossfader, 0.25);
  readPacket(d('song/loaded', 0, 'i'), frame);
  assert.deepEqual(frame.decks.C, { ...emptyDeck(), revision: 1, line: 0.5 });
});

test('UTF-8, escaped Japanese metadata, consistent mapping keys', () => {
  const title = '音楽の夜';
  assert.equal(decodeText(String.raw`A\u97f3\u697D\u306e\u591c \ud83c\udfb6`), 'A音楽の夜 🎶');
  const frame = emptyFrame();
  readPacket(packet('turntable2/song/title', '\\u30c6\\u30b9\\u30c8'), frame);
  assert.equal(frame.decks.B.title, 'テスト');
  for (const base of [8, 10]) {
    const escaped = [...Buffer.from(title)].map(n => '\\' + n.toString(base).padStart(3, '0')).join('');
    assert.equal(decodeText(escaped), title);
  }
  assert.equal(songKey({ title: ' Ａ   Ｂ ', artist: 'Band' }), songKey({ title: 'a b', artist: 'band' }));
  assert.notEqual(songKey({ title, artist: 'A' }), songKey({ title, artist: 'B' }));
});

test('invalid, truncated or irrelevant OSC is inert', () => {
  const frame = emptyFrame();
  const valid = packet('turntable1/song/title', 'a test');
  for (let i = 0; i < valid.length; i++) assert.equal(readPacket(valid.subarray(0, i), frame), false);
  for (const malformed of [
    packet('turntable5/song/title', 'X'), packet('mixer/crossfader', NaN),
    packet('turntable1/song/title', 1), packet('turntable2/playback/time', Infinity),
    packet('turntable1/playback/playing', 'not a bool'), packet('turntable1/song/path', '/etc'),
    Buffer.alloc(512), Buffer.concat([bundle(), Buffer.from([255,255,255,255])])
  ]) assert.equal(readPacket(malformed, frame), false);
  assert.deepEqual(frame, emptyFrame());
});

test('mix selects ready playing decks, including channel faders and decks 3/4', () => {
  const frame = emptyFrame();
  for (const d of Object.values(frame.decks)) d.playing = true;
  frame.crossfader = 0.75;
  assert.deepEqual(mixPair(frame, ['A','B']), { left: 'A', right: 'B', value: 0.75 });
  frame.decks.B.line = 0;
  assert.equal(mixPair(frame, ['A','B']).value, 0);
  frame.decks.A.playing = false;
  assert.equal(mixPair(frame, ['A','B']), null);
  assert.deepEqual(mixPair(frame, ['A','B','C','D']), { left: 'C', right: 'D', value: 0.75 });
});

test('tempo changes, pause, early and late offsets, and short looping clips', () => {
  const song = { ...emptyDeck(), playing: true, bpm: 126, baseBpm: 120, time: 184 };
  assert.deepEqual(transport(song, 2, 90), { playing: true, rate: 1.05, target: 6 });
  song.time = 3;
  assert.deepEqual(transport(song, -4, 90), { playing: false, rate: 1.05, target: 0 });
  song.playing = false;
  assert.equal(transport(song, 2, 90).playing, false);
});

test('local first, no network on local success or offline, pinned then ranked then fallback', async () => {
  let searches = 0;
  const video = id => 'https://www.youtube.com/watch?v=' + id;
  const api = { async searchAnisongVideos() {
    searches++;
    return [{url:video('a'),score:2}, {url:'file:///etc',score:10},
      {url:video('b'),score:4}, {url:video('b'),score:3}];
  }};
  const song = { ...emptyDeck(), title: 'Test' };
  const first = choices(api, song, {file:'test'}, true, 'loop');
  assert.deepEqual((await first.next()).value, {file:'test'});
  await first.return();
  assert.deepEqual(await Array.fromAsync(choices(api, song, {url:video('a')}, false, 'loop')),
    [{file:'loop', fallback:true}]);
  assert.equal(searches, 0);
  assert.deepEqual(await Array.fromAsync(choices(api, song, {url:video('pinned')}, true, 'loop')),
    [{url:video('pinned')}, {url:video('b')}, {url:video('a')}, {file:'loop', fallback:true}]);
  assert.equal(searches, 1);
});

test('real loopback receiver publishes a packet burst, reports busy port, and releases it', {timeout:5000}, async t => {
  const sender = createSocket('udp4'), receiver = new DjayReceiver(), other = new DjayReceiver();
  sender.bind(0, '127.0.0.1');
  await once(sender, 'listening');
  t.after(() => { receiver.stop(); other.stop(); sender.close(); });
  const port = sender.address().port;
  await assert.rejects(other.start(port, () => {}), /EADDRINUSE/);
  await assert.rejects(other.start(65536, () => {}), /Invalid/);
  const temp = createSocket('udp4');
  temp.bind(0, '127.0.0.1');
  await once(temp, 'listening');
  const free = temp.address().port;
  temp.close();
  const {promise, resolve} = Promise.withResolvers();
  await receiver.start(free, resolve);
  sender.send(bundle(packet('turntable1/song/title','Intro'),packet('turntable1/playback/time',8)),free,'127.0.0.1');
  const result = await promise;
  assert.equal(result.decks.A.title, 'Intro');
  assert.equal(result.decks.A.time, 8);
  receiver.stop();
  await other.start(free, () => {});
});
