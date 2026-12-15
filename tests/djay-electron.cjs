// Run after npm run build. Isolated Electron profile, generated test clips,
// real loopback OSC, renderer, local HTTP media server and Chromium playback.
const { app, BrowserWindow, ipcMain } = require('electron');
const { once } = require('node:events');
const { createSocket } = require('node:dgram');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const assert = require('node:assert/strict');
const { packet, bundle } = require('./osc.cjs');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'djay-vj-test-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('lang', 'en-US');
app.commandLine.appendSwitch('mute-audio');
app.on('browser-window-created', (_, win) => win.hide());
require('../dist-electron/main.js');

async function test() {
  const sender = createSocket('udp4');
  sender.bind(0, '127.0.0.1');
  await once(sender, 'listening');
  const port = sender.address().port;
  sender.close();
  const socket = createSocket('udp4');
  const send = (...messages) => socket.send(bundle(...messages), port, '127.0.0.1');
  const clip = path.join(profile, 'test.webm');
  execFileSync(process.env.FFMPEG || 'ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i',
    'testsrc2=size=320x180:rate=15:duration=12', '-c:v', 'libvpx', '-deadline', 'realtime', clip]);
  const prefs = { online: false, port, fallback: clip, songs: {
    '["intro","artist"]': { file: clip, offset: 1 },
    '["next","artist"]': { file: clip, offset: 0 },
  }};
  const w = BrowserWindow.getAllWindows()[0];
  const js = code => w.webContents.executeJavaScript(code);
  const until = async (expr, name, timeout = 7000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await js(expr)) { console.log('PASS', name); return; }
      await sleep(80);
    }
    throw new Error(name + ': ' + await js('document.querySelector("[role=dialog]")?.innerText || document.body.innerText.slice(0,500)'));
  };
  await until('!!document.querySelector("header")', 'main window');
  await js('localStorage.setItem("lumina-vj-locale","en-US");localStorage.setItem("djay-osc-v1",' + JSON.stringify(JSON.stringify(prefs)) + ')');
  const loaded = once(w.webContents, 'did-finish-load');
  w.reload();
  await loaded;
  await until('!!document.querySelector("button[title=\\"djay Pro OSC\\"]")', 'OSC panel mounted');
  await js('document.querySelector("button[title=\\"djay Pro OSC\\"]").click()');
  const click = label => js('[...document.querySelectorAll("button")].find(b => b.textContent === "' + label + '").click()');
  await click('Start Auto VJ');
  const includes = label => 'document.querySelector("[role=dialog]").innerText.includes("' + label + '")';
  await until(includes('Waiting for djay'), 'listening');
  const msg = (deck, field, value) => packet('turntable' + deck + '/' + field, value);
  const track = (deck, title, playing, time) => [
    msg(deck, 'song/loaded', 1), msg(deck, 'song/title', title), msg(deck, 'song/artist', 'Artist'),
    msg(deck, 'playback/playing', playing), msg(deck, 'song/bpm', 120),
    msg(deck, 'playback/bpm', 126), msg(deck, 'playback/time', time),
  ];
  const cross = v => packet('mixer/crossfader', v);
  send(...track(1, 'Intro', 0, 3), ...track(2, 'Next', 0, 2), cross(0));
  const keepAlive = setInterval(() => send(msg(4, 'playback/time', 0)), 100);
  const videos = 'document.querySelectorAll("main video")';
  const a = videos + '[0]';
  const b = videos + '[1]';
  await until(a + '.readyState >= 2 && ' + b + '.readyState >= 2 && Math.abs(' + a + '.currentTime-4)<0.1 && ' + a + '.paused', 'two paused clips, local assignment, +1 s offset');
  assert.equal(await js(a + '.playbackRate'), 1.05);
  await until('document.querySelectorAll("button[title=Mute] svg.lucide-volume-x").length >= 2', 'both decks muted');
  const fader = 'Number(document.querySelector(".vj-crossfader").value)';
  send(msg(1, 'playback/playing', 1), msg(2, 'playback/playing', 1), cross(.75));
  await until('!' + a + '.paused && !' + b + '.paused && ' + fader + '===0.75', 'play and crossfade');
  send(packet('mixer/turntable2/lineFader', 0));
  await until(fader + '===0', 'line fader override');
  send(msg(1,'playback/playing',0), msg(1,'playback/time',18));
  await until(a + '.paused && Math.abs(' + a + '.currentTime-7)<0.1', 'pause, seek and wrap at clip duration');
  send(...track(3, 'No saved match', 1, 2));
  await until(includes('Fallback loop · test.webm'), 'offline fallback');
  await until('document.body.innerText.includes("C ↔ D")', 'third deck reaches program');
  send(msg(3,'song/loaded',0));
  await until('!' + includes('No saved match'), 'unload and cancel');
  if (process.env.DJAY_TEST_ONLINE === '1') {
    await js('document.querySelector("[role=dialog] input[type=checkbox]").click()');
    send(...track(2, 'アイドル', 0, 1), msg(2, 'song/artist', 'YOASOBI'));
    await until('document.querySelector("[role=dialog] button[title=\\"Save this match\\"]") !== null && ' + b + '.readyState>=2', 'online search and live stream decode', 140000);
    const start = Date.now();
    const run = setInterval(() => send(msg(2, 'playback/time', 1 + (Date.now() - start) / 1000)), 50);
    send(msg(2, 'playback/playing', 1), packet('mixer/turntable2/lineFader', 1), cross(1));
    await until('!' + b + '.paused && ' + b + '.currentTime > 1.2 && ' + fader + '===1', 'online playback and switching to B', 15000);
    clearInterval(run);
    clearInterval(keepAlive);
    socket.close();
    return;
  }
  const searched = [];
  ipcMain.removeHandler('shazam:search-videos');
  ipcMain.handle('shazam:search-videos', async (_, title) => {
    searched.push(title);
    if (title === 'Transient' && searched.filter(s => s === title).length === 1) return [];
    if (title === 'Delayed') await sleep(1600);
    return [ {score:9,url:'https://www.youtube.com/watch?v=' + title} ];
  });
  // Substitute only remote service responses. The renderer still chooses the
  // candidate, calls the resolver, and plays a real clip via the media server.
  const src = await js(a + '.src');
  ipcMain.removeHandler('media:resolve-url');
  ipcMain.handle('media:resolve-url', (_, url) => ({
    provider:'youtube', title:'Matched ' + url.split('=').pop(), streamUrl:src, duration:12
  }));
  await js('document.querySelector("[role=dialog] input[type=checkbox]").click()');
  send(...track(2, 'Delayed', 0, 1));
  for (let i=0; i<40 && !searched.includes('Delayed'); i++) await sleep(80);
  assert.ok(searched.includes('Delayed'));
  send(...track(2, 'Current', 0, 3));
  await until(includes('Ready · Matched Current'), 'auto-search and load with simulated online provider');
  await sleep(1500);
  assert.equal(await js(includes('Matched Delayed')), false);
  assert.equal(searched.filter(s => s==='Current').length, 1);
  console.log('PASS delayed result discarded and searches deduplicated');
  send(...track(2, 'Transient', 0, 1));
  await until(includes('Fallback loop · test.webm'), 'temporary search failure uses a local clip');
  await until(includes('Ready · Matched Transient'), 'bounded retry replaces fallback automatically', 12000);
  assert.equal(searched.filter(s => s === 'Transient').length, 2);
  clearInterval(keepAlive);
  await until(includes('Signal lost'), 'sender timeout');
  send(msg(1,'playback/time',1));
  await until(includes('Receiving OSC'), 'signal recovery');
  send(...track(2, 'Delayed', 0, 1));
  await until(includes('Finding video'), 'request in progress at stop');
  await click('Stop Auto VJ');
  await until(includes('Start Auto VJ'), 'stop and return to manual');
  await sleep(1800);
  assert.equal(await js('document.body.innerText.includes("Matched Delayed")'), false);
  console.log('PASS no late load after stop');
  socket.close();
}

setTimeout(() => { console.error('Timed out'); app.exit(1); }, process.env.DJAY_TEST_ONLINE === '1' ? 165000 : 50000);
app.whenReady().then(async () => {
  while (!BrowserWindow.getAllWindows().length) await sleep(50);
  await test();
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });
