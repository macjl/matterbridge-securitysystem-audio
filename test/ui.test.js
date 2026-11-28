import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
const tick = () => new Promise((resolve) => setTimeout(resolve, 15));
const root = new URL('../apps/frontend/build/', import.meta.url);
async function page(t, state, anonymous = false, languages = ['fr-FR']) {
  const dom = new JSDOM(await readFile(new URL('index.html', root), 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/plugins/plugin/' });
  t.after(() => dom.window.close()); const w = dom.window, requests = [];
  Object.defineProperty(w.navigator, 'languages', { value: languages });
  w.setInterval = () => {}; w.confirm = () => true;
  let device = state.device;
  w.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({ url, body });
    if (url.endsWith('/settings')) device = body.device;
    const { outputDiscovery, ...rest } = state;
    const data = { ...rest, device, ...(body.scanOutputs && outputDiscovery ? { outputDiscovery } : {}) };
    return { status: anonymous ? 401 : 200, ok: !anonymous, json: async () => w.JSON.parse(JSON.stringify(anonymous ? { error: 'Unauthorized' } : data)) };
  };
  w.eval(await readFile(new URL('locale.js', root), 'utf8'));
  w.eval(await readFile(new URL('ui.js', root), 'utf8')); w.eval(await readFile(new URL('app.js', root), 'utf8')); await tick();
  return { w, d: w.document, requests };
}
const profile = { id: 'alarm', name: 'Alarme', sound: 'alarm', volume: 60, loop: true, seconds: 0 };
const state = { settings: { ...profile, device: 'default', muted: false }, profiles: [profile], sounds: [{ id: 'alarm', name: 'Sirène' }], selectedId: 'alarm', state: 'stopped', device: 'default', events: [] };
test('audio profiles open in the common navigation; edits keep the Matter identifier', async (t) => {
  const { d, requests } = await page(t, state);
  assert.equal(d.getElementById('controls').hidden, false);
  const edit = Array.from(d.querySelectorAll('#profiles button')).find((b) => b.textContent === 'Modifier'); edit.click();
  assert.equal(d.getElementById('panel-profiles').hidden, false); assert.equal(d.getElementById('profile-editor').open, true);
  const f = d.getElementById('profile-form'); f.elements.name.value = 'Sirène'; f.requestSubmit(); await tick();
  assert.equal(requests.at(-1).body.profile.id, 'alarm'); assert.equal(requests.at(-1).body.profile.name, 'Sirène');
  assert.equal(d.getElementById('profile-editor').open, false); assert.equal(d.getElementById('key'), null);
});
test('unauthenticated audio page asks for native Matterbridge login', async (t) => {
  const { d } = await page(t, state, true); assert.equal(d.getElementById('auth-message').hidden, false);
});

test('the sound settings show and adjust the Master mixer independently of the profile', async (t) => {
  const { d, requests } = await page(t, { ...state, outputMixer: { volume: 0, muted: true } });
  assert.match(d.getElementById('endpoints').textContent, /Volume du profil 60 %/);
  assert.match(d.getElementById('master-volume-state').textContent, /0 % \(en sourdine\)/);
  const output = d.getElementById('output-volume');
  output.elements.volume.value = '65';
  output.requestSubmit();
  await tick();
  assert.deepEqual(requests.at(-1), { url: './api/output-volume', body: { volume: 65 } });
  assert.match(d.getElementById('message').textContent, /Volume Master appliqué/);
  const mute = d.getElementById('mute');
  assert.equal(mute.closest('form'), output);
  mute.click();
  await tick();
  assert.deepEqual(requests.at(-1), { url: './api/output-mute', body: { muted: false } });
});

test('ALSA output can be selected from discovery or entered manually', async (t) => {
  const device = 'plughw:CARD=USB,DEV=1';
  const config = { ...state, outputDiscovery: { outputs: [{ device, name: 'USB Audio · Analog' }], error: null } };
  const { w, d, requests } = await page(t, config);
  const selector = d.getElementById('alsa-output');
  const manual = d.getElementById('manual-output');
  const form = d.getElementById('settings');
  assert.equal(requests[0].body.scanOutputs, true);
  assert.equal(selector.value, 'default');
  assert.equal(manual.hidden, true);
  assert.match(selector.options[1].textContent, /USB Audio · Analog/);
  selector.value = device;
  selector.dispatchEvent(new w.Event('change'));
  form.requestSubmit(); await tick();
  assert.deepEqual(requests.at(-1), { url: './api/settings', body: { device } });
  config.outputDiscovery.outputs = [];
  d.getElementById('scan-outputs').click(); await tick();
  assert.deepEqual(requests.at(-1), { url: './api/status', body: { scanOutputs: true } });
  assert.equal(manual.hidden, false);
  assert.equal(form.elements.device.value, device);
  form.elements.device.value = 'sysdefault:CARD=USB';
  d.getElementById('scan-outputs').click(); await tick();
  assert.equal(form.elements.device.value, 'sysdefault:CARD=USB');
  form.requestSubmit(); await tick();
  assert.equal(requests.at(-1).body.device, 'sysdefault:CARD=USB');
});

test('English displays the built-in sound name and the localized output error', async (t) => {
  const { d } = await page(t, { ...state, error: 'Le lecteur est arrêté.', outputMixer: null }, false, ['en-GB', 'fr-FR']);
  assert.equal(d.documentElement.lang, 'en');
  assert.equal(d.getElementById('tab-settings').textContent, 'Audio output');
  assert.match(d.getElementById('profiles').textContent, /Siren/);
  assert.equal(d.getElementById('audio-error').textContent, 'The player has stopped.');
});
