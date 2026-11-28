import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const rate = 48000;
const peak = 4096;
const framesPerChunk = rate / 50;
const maximumBeep = rate / 10;
const ramp = rate / 200;

export function frameCount({ sound, loop, seconds, endAt }, now = Date.now()) {
  const single = loop ? Infinity : sound === 'beep' ? maximumBeep : rate;
  const duration = seconds > 0 ? seconds * rate : Infinity;
  const remaining = endAt == null ? Infinity : Math.max(0, Math.floor((endAt - now) * rate / 1000));
  return Math.min(single, duration, remaining);
}

export function renderPcm({ sound, volume, muted }, start, frames) {
  const pcm = Buffer.alloc(frames * 4);
  if (muted || volume === 0) return pcm;
  const amplitude = peak * volume / 100;
  for (let i = 0; i < frames; i++) {
    const index = start + i;
    const position = index % rate;
    let envelope = 1;
    let frequency = sound === 'tone' ? 440 : 660;
    if (sound === 'beep') {
      if (position >= maximumBeep) continue;
      envelope = Math.min(1, position / ramp, (maximumBeep - position) / ramp);
    } else if (sound === 'alarm') {
      const section = index % (rate / 2);
      frequency = index % rate < rate / 2 ? 880 : 1320;
      envelope = Math.min(1, section / ramp, (rate / 2 - section) / ramp);
    }
    const value = Math.round(amplitude * envelope * Math.sin(2 * Math.PI * frequency * position / rate));
    pcm.writeInt16LE(value, i * 4);
    pcm.writeInt16LE(value, i * 4 + 2);
  }
  return pcm;
}

function loadAlsa() {
  if (process.platform !== 'linux' || !['arm64', 'x64'].includes(process.arch)) {
    throw new Error('La sortie ALSA est disponible sous Linux amd64 et arm64.');
  }
  const folder = new URL(`./native/linux-${process.arch}/`, import.meta.url);
  process.env.ALSA_CONFIG_DIR ??= fileURLToPath(new URL('alsa', folder));
  return require(fileURLToPath(new URL('alsa.node', folder)));
}

async function play(alsa, settings) {
  const pcm = alsa.open(settings.device);
  const total = frameCount(settings);
  for (let frame = 0; frame < total;) {
    if (settings.endAt != null && Date.now() >= settings.endAt) break;
    const start = performance.now();
    const frames = Math.min(framesPerChunk, total - frame);
    alsa.write(pcm, renderPcm(settings, frame, frames));
    if (frame === 0) process.stdout.write('ready\n');
    frame += frames;
    // ALSA virtual devices may accept samples immediately. Keep real time
    // so they cannot turn an unlimited profile into a busy loop.
    const remaining = frames * 1000 / rate - (performance.now() - start);
    if (remaining > 1) await sleep(Math.round(remaining));
  }
  alsa.drain(pcm);
}

async function main([command, ...args]) {
  const alsa = loadAlsa();
  if (command === 'play') await play(alsa, JSON.parse(args[0]));
  else if (command === 'outputs') process.stdout.write(JSON.stringify(alsa.outputs()));
  else if (command === 'mixer') process.stdout.write(JSON.stringify(alsa.mixer(args[0], Number(args[1]), Number(args[2]))));
  else throw new Error('Commande ALSA invalide.');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
