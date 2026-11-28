import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const pcm = fileURLToPath(new URL('./pcm.js', import.meta.url));

async function query(...args) {
  const { stdout } = await exec(process.execPath, [pcm, ...args], { timeout: 2500, maxBuffer: 65536 });
  return JSON.parse(stdout);
}

export async function discoverOutputs() {
  try {
    const entries = await query('outputs');
    return { outputs: entries.map(({ device, card, pcm }) => ({
      device, name: card === pcm ? card : `${card} · ${pcm}`,
    })), error: null };
  } catch {
    return { outputs: [], error: 'Impossible de lister les sorties ALSA.' };
  }
}

function controlDevice(output) {
  if (output === 'default' || output === 'sysdefault') return 'default';
  const card = /(?:^|[:,])CARD=([a-zA-Z0-9_-]+)(?:,|$)/.exec(output)?.[1]
    ?? /^(?:plug)?hw:([a-zA-Z0-9_-]+)(?:,|$)/.exec(output)?.[1];
  return card ? 'hw:' + card : null;
}

async function master(output, volume = -1, mute = -1) {
  const device = controlDevice(output);
  if (!device) throw new Error('La sortie sélectionnée n’expose pas de mixeur Master.');
  return query('mixer', device, String(volume), String(mute));
}

export async function outputVolume(output) {
  try { return await master(output); }
  catch { return null; }
}

export async function setOutputVolume(output, volume) {
  if (!Number.isInteger(volume) || volume < 0 || volume > 100) throw new Error('Choisis un volume de sortie entre 0 et 100 %.');
  try { return await master(output, volume, Number(volume === 0)); }
  catch (error) {
    throw new Error('Impossible de régler le mixeur Master de la sortie audio.', { cause: error });
  }
}

export async function setOutputMute(output, muted) {
  try { return await master(output, -1, Number(muted)); }
  catch (error) {
    throw new Error('Impossible de régler le mixeur Master de la sortie audio.', { cause: error });
  }
}
