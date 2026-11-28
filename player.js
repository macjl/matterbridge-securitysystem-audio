import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const pcm = fileURLToPath(new URL('./pcm.js', import.meta.url));

export const sounds = [
  { id: 'beep', name: 'Bip bref toutes les secondes' },
  { id: 'tone', name: 'Tonalité douce' },
  { id: 'alarm', name: 'Sirène' },
];

export const defaults = { sound: 'beep', loop: true, seconds: 10, volume: 25, muted: false, device: 'default' };

export function validateSettings(value) {
  return value && sounds.some(({ id }) => id === value.sound)
    && typeof value.loop === 'boolean' && typeof value.muted === 'boolean'
    && Number.isInteger(value.seconds) && value.seconds >= 0 && value.seconds <= 3600
    && Number.isInteger(value.volume) && value.volume >= 0 && value.volume <= 100
    && typeof value.device === 'string' && /^[a-zA-Z0-9_:,.=-]{1,120}$/.test(value.device);
}

export class Player {
  state = 'stopped';
  error = null;
  child;
  queue = Promise.resolve();
  closed = false;
  revision = 0;

  constructor(settings, changed = () => {}) {
    this.settings = settings;
    this.changed = changed;
  }

  run(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  play() {
    return this.run(async () => {
      if (this.closed) throw new Error('Le lecteur est arrêté.');
      if (this.child && this.state === 'paused') {
        this.child.kill('SIGCONT');
        this.state = 'playing';
        this.changed();
      } else if (!this.child) await this.launch();
    });
  }

  pause() {
    return this.run(() => {
      if (this.child && this.state === 'playing') {
        this.child.kill('SIGSTOP');
        this.state = 'paused';
        this.changed();
      }
    });
  }

  stop() {
    return this.run(async () => {
      await this.terminate();
      this.state = 'stopped';
      this.changed();
    });
  }

  configure(settings) {
    if (!validateSettings(settings)) return Promise.reject(new Error('Réglages audio invalides.'));
    return this.run(async () => {
      if (Object.keys(defaults).every((key) => settings[key] === this.settings[key])) return;
      const state = this.state;
      const restart = Boolean(this.child);
      if (restart) await this.terminate();
      this.settings = { ...settings };
      if (restart) {
        await this.launch();
        if (state === 'paused' && this.child) {
          this.child.kill('SIGSTOP');
          this.state = 'paused';
        }
      }
      this.changed();
    });
  }

  replace(settings, play = true, endAt = null) {
    if (!validateSettings(settings)) return Promise.reject(new Error('Réglages audio invalides.'));
    return this.run(async () => {
      if (this.closed) throw new Error('Le lecteur est arrêté.');
      await this.terminate();
      this.settings = { ...settings };
      this.endAt = endAt;
      this.state = 'stopped';
      this.error = null;
      this.changed();
      if (play) await this.launch();
    });
  }

  async launch() {
    if (this.endAt != null && this.endAt <= Date.now()) return;
    this.error = null;
    const child = spawn(process.execPath, [pcm, 'play', JSON.stringify({ ...this.settings, endAt: this.endAt })],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    const revision = ++this.revision;
    this.child = child;
    let stderr = '';
    let failure;
    let started = false;
    let confirm;
    let reject;
    const ready = new Promise((resolve, fail) => { confirm = resolve; reject = fail; });
    let progress = '';
    child.stdout.on('data', (chunk) => {
      progress = (progress + chunk).slice(-2000);
      if (!started && progress.includes('ready\n')) {
        started = true;
        confirm();
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-1000); });
    const closed = new Promise((resolve) => {
      child.once('error', (error) => { failure = error.message; reject(error); });
      child.once('close', (code, signal) => {
        if (!started) reject(new Error(failure || stderr.trim() || 'La sortie ALSA est arrêtée avant la lecture.'));
        if (this.child === child && this.revision === revision) {
          this.child = undefined;
          this.state = 'stopped';
          if (failure || (code !== 0 && !signal)) this.error = failure || stderr.trim() || `Sortie ALSA : code ${code}`;
          this.changed();
        }
        resolve();
      });
    });
    child.closed = closed;
    // Acknowledge Play only after the PCM stream has accepted audio.
    const timeout = setTimeout(() => reject(new Error('La sortie audio ne démarre pas (5 s).')), 5000);
    try { await ready; }
    catch (error) {
      this.error = error.message;
      await this.terminate();
      this.state = 'stopped';
      this.changed();
      throw error;
    } finally { clearTimeout(timeout); }
    if (this.child === child) this.state = 'playing';
    this.changed();
  }

  async terminate() {
    const child = this.child;
    if (!child) return;
    this.child = undefined;
    ++this.revision;
    child.kill('SIGCONT');
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 1500);
    try { await child.closed; }
    finally { clearTimeout(force); }
  }

  async close() {
    this.closed = true;
    await this.stop();
  }
}
