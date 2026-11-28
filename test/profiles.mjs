import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { ControllerBehavior, Endpoint, Environment, Logger, LogLevel, ServerNode } from 'matterbridge/matter';
import { ContentLauncherClient, MediaPlaybackClient } from 'matterbridge/matter/behaviors';
import { ContactSensorDevice, OnOffLightDevice } from 'matterbridge/matter/devices';
import { ContentLauncher } from 'matterbridge/matter/clusters';
import { createRecord, readRecord, cataloguePage } from '/usr/local/lib/node_modules/matterbridge-macjl-securitysystem-audio/profiles.js';
import { defaults } from '/usr/local/lib/node_modules/matterbridge-macjl-securitysystem-audio/player.js';
const base = 'http://127.0.0.1:45804/plugins/';
Logger.level = LogLevel.ERROR;
async function api(plugin, action = 'status', fields = {}) {
  const send = () => fetch(base + plugin + '/api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields), signal: AbortSignal.timeout(12000) });
  let response = await send();
  if (response.status === 401) {
    const login = await fetch(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '' }) });
    assert.equal((await login.json()).valid, true); response = await send();
  }
  return response.json();
}
async function alarm(action = 'status', fields) { const r = await api('matterbridge-macjl-securitysystem-core', action, fields); assert.ifError(r.error); return r; }
async function audio(action = 'status', fields) { const r = await api('matterbridge-macjl-securitysystem-audio', action, fields); assert.ifError(r.error); return r; }
async function until(fn, label, timeout = 20000) {
  const end = Date.now() + timeout;
  let error;
  do { try { const r = await fn(); if (r) return r; } catch (e) { error = e; } await delay(100); } while (Date.now() < end);
  throw new Error('Timeout : ' + label, { cause: error });
}
const files = () => readdirSync('/test/captures').filter((n) => n.endsWith('.pcm')).sort();
const latest = () => '/test/captures/' + files().at(-1);
const rms = (file, begin, end) => {
  const data = readFileSync(file); let count = 0, sum = 0;
  for (let i = Math.floor(begin * 48000); i < Math.min(data.length / 4, end * 48000); i++) { sum += data.readInt16LE(i * 4) ** 2; count++; }
  return Math.sqrt(sum / count);
};
const nodes = [];
try {
  const migrated = readRecord({ ...defaults, volume: 60 });
  assert.equal(migrated.profiles[0].volume, 60);
  assert.equal(migrated.selectedId, 'default');
  await until(async () => (await api('matterbridge-macjl-securitysystem-audio').catch(() => ({}))).profiles, 'startup');
  const initial = await audio();
  assert.equal(initial.state, 'stopped');
  assert.deepEqual(initial.profiles.map((p) => p.name), ['Défaut', 'Pré-armement', 'Préalarme', 'Alarme']);
  assert.match(await (await fetch(base + 'matterbridge-macjl-securitysystem-audio/')).text(), /id="tab-profiles"/);
  assert.ok((await api('matterbridge-macjl-securitysystem-audio', 'profile', { profile: { name: 'bad' } })).error);
  Environment.default.vars.set('path.root', mkdtempSync('/tmp/named-profiles-home-'));
  const home = await ServerNode.create(ServerNode.RootEndpointWithoutGroupcast.with(ControllerBehavior), { id: 'named-profiles-test', commissioning: { enabled: false }, network: { port: 0 } });
  nodes.push(home); await home.start();
  const ip = Object.values(networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal).address;
  const bridge = await home.peers.forDescriptor({ addresses: [{ type: 'udp', ip, port: 45803 }] });
  await bridge.commission({ pairingCode: readFileSync('/test/bridge-code', 'utf8').trim(), autoSubscribe: true });
  const endpoint = bridge.endpoints.find((e) => e.number === initial.endpoints.player);
  assert.ok(endpoint.maybeStateOf(ContentLauncherClient));
  await alarm('pair-device', { code: (await bridge.openEnhancedCommissioningWindow()).manualPairingCode });
  const self = await until(async () => (await alarm('status', { refreshProfiles: true })).peers.find((p) => p.connected && p.endpoints.some((e) => e.commands.some((c) => c.id === 'profile' && c.choices.length === 4))), 'catalogue self-pair');
  const player = self.endpoints.find((e) => e.number === initial.endpoints.player);
  assert.deepEqual(player.commands.find((c) => c.id === 'profile').choices.map((p) => p.label), initial.profiles.map((p) => p.name));
  assert.equal(player.commands.some((c) => c.id === 'master-volume'), false);
  const speaker = self.endpoints.find((e) => e.number === initial.endpoints.speaker);
  assert.deepEqual(speaker.commands.find((c) => c.id === 'volume'), { id: 'volume', label: 'Volume (%)', min: 0, max: 100 });
  assert.deepEqual(initial.outputMixer, { volume: 0, muted: true });
  const legacyVolume = await endpoint.commandsOf(ContentLauncherClient).launchContent({
    search: { parameterList: [{ type: ContentLauncher.Parameter.Any, value: '45' }] },
    autoPlay: false, data: 'audio-master-volume.v1',
  });
  assert.equal(legacyVolume.status, ContentLauncher.Status.Success);
  assert.deepEqual((await audio()).outputMixer, { volume: 45, muted: false });
  assert.equal((await audio()).state, 'stopped');
  assert.equal(files().length, 0, 'catalogue discovery is silent');
  const values = { sound: 'beep', volume: 20, loop: true, seconds: 0 };
  await audio('profile', { profile: { name: 'Préalarme essai', ...values } });
  const entry = (await audio()).profiles.at(-1);
  assert.match((await api('matterbridge-macjl-securitysystem-audio', 'profile', { profile: { name: ' PRÉALARME ESSAI ', ...values } })).error, /déjà/);
  await audio('profile', { profile: { name: 'Sirène essai', sound: 'alarm', volume: 40, loop: true, seconds: 1 } });
  const loud = (await audio()).profiles.at(-1);
  await alarm('status', { refreshProfiles: true });
  const op = (id) => ({ peer: self.id, endpoint: player.number, command: 'profile', value: id });
  const action = async (name, operations) => (await alarm('action', { name, operations })).alarm.actions.at(-1);
  const entryAction = await action('Profil préalarme', [op(entry.id)]);
  const outputOp = { peer: self.id, endpoint: speaker.number, command: 'volume', value: 100 };
  assert.match((await api('matterbridge-macjl-securitysystem-core', 'action', {
    name: 'Volume invalide', operations: [{ ...outputOp, value: 101 }],
  })).error, /valeurs/);
  const alarmAction = await action('Profil alarme', [outputOp, op(loud.id)]);
  const stop = await action('Couper le lecteur', [{ peer: self.id, endpoint: player.number, command: 'stop' }]);
  async function test(item, fail = false) {
    const at = Date.now(); await alarm('test-action', { id: item.id });
    const done = await until(async () => { const r = await alarm(); return !r.actionRunning && !r.alarm.pendingActions.length && r; }, item.name);
    const events = done.alarm.history.filter((e) => e.at >= at && e.message.includes(' · ' + item.name + ' · '));
    assert.equal(events.length, item.operations.length);
    assert.equal(events.some((e) => e.message.startsWith('Échec')), fail);
  }
  await test(entryAction);
  await until(() => files().length === 1 && statSync(latest()).size > 110000, 'beep capture');
  const beep = latest();
  assert.equal((await audio()).selectedId, entry.id);
  assert.equal((await audio()).settings.volume, 20);
  await test(alarmAction);
  const loudState = await audio();
  assert.equal(loudState.selectedId, loud.id);
  assert.equal(loudState.settings.volume, 40);
  assert.deepEqual(loudState.outputMixer, { volume: 100, muted: false });
  assert.deepEqual(loudState.events.slice(0, 2).map(({ command, origin }) => [command, origin]),
    [['ContentLauncher.PlayProfile', 'matter'], ['Master.Volume', 'matter']]);
  await until(async () => (await audio()).state === 'stopped', 'alarm natural end');
  await delay(100); const size = statSync(beep).size; await delay(250); assert.equal(statSync(beep).size, size, 'previous profile terminated');
  assert.ok(rms(beep, .01, .09) > 450); assert.equal(rms(beep, .2, .8), 0);
  assert.ok(rms(latest(), .1, .8) > 900);
  console.log('Profils : catalogue Matter silencieux, volumes appliqués, bips/sirène PCM, remplacement et fin naturelle validés.');

  await test(entryAction);
  await endpoint.commandsOf(MediaPlaybackClient).pause();
  assert.equal((await audio()).state, 'paused');
  await test(alarmAction);
  assert.equal((await audio()).state, 'playing', 'new profile starts despite paused previous profile');
  await test(stop);
  await audio('profile', { profile: { ...entry, name: 'Préalerte renommée' } });
  await alarm('status', { refreshProfiles: true });
  await test(entryAction);
  assert.equal((await audio()).selectedId, entry.id);
  assert.equal((await audio()).events[0].profile, 'Préalerte renommée');
  assert.match((await api('matterbridge-macjl-securitysystem-audio', 'remove-profile', { id: entry.id })).error, /Arrête/);
  await test(stop);
  await audio('remove-profile', { id: entry.id });
  await test(entryAction, true);
  console.log('Identifiant stable au renommage, remplacement d’une pause, suppression et refus d’un profil absent validés.');

  for (let i = 0; i < 18; i++) await audio('profile', { profile: { name: `Profil catalogue ${String(i).padStart(2, '0')} abcdefghijklmn`, ...values } });
  const long = await alarm('status', { refreshProfiles: true });
  const choices = long.peers.find((p) => p.id === self.id).endpoints.find((e) => e.number === player.number).commands.find((c) => c.id === 'profile').choices;
  assert.equal(choices.length, (await audio()).profiles.length);
  const generated = createRecord();
  generated.profiles = (await audio()).profiles;
  assert.ok(cataloguePage(generated).next !== null);
  assert.ok(Buffer.byteLength(JSON.stringify(cataloguePage(generated))) <= 800);
  console.log('Catalogue paginé : tous les profils découverts sans dépasser une réponse Matter courte.');

  const ready = async () => {
    const core = await alarm();
    return !core.actionRunning && !core.alarm.pendingActions.length && core;
  };
  const scenario = async (name, actionIds) => (await alarm('scenario', { name, actionIds })).alarm.scenarios.at(-1);
  const cleanup = await scenario('Couper la sirène', [stop.id]);
  const before = await audio();
  const sensor = await ServerNode.create({
    id: 'beta-audit-contact', network: { port: 45801 },
    commissioning: { passcode: 20202021, discriminator: 1701 },
    basicInformation: { nodeLabel: 'Audit contact', serialNumber: 'AUDIT-CONTACT' },
  });
  nodes.push(sensor);
  const contact = new Endpoint(ContactSensorDevice, { id: 'contact', number: 1, booleanState: { stateValue: true } });
  await sensor.add(contact);
  await sensor.start();
  const pairedContact = await home.peers.forDescriptor({ addresses: [{ type: 'udp', ip, port: 45801 }] });
  await pairedContact.commission({ pairingCode: sensor.state.commissioning.pairingCodes.manualPairingCode, autoSubscribe: true });
  await alarm('pair-device', { code: (await pairedContact.openEnhancedCommissioningWindow()).manualPairingCode });
  const monitored = await until(async () => (await alarm()).peers.find(peer => peer.connected &&
    peer.endpoints.some(part => part.signals.some(signal => signal.id === 'contact' && signal.value === false))),
    'Matter contact reading closed');
  const watch = (await alarm('rule', {
    name: 'Audit contact', peer: monitored.id, endpoint: 1, signal: 'contact', trigger: 'rising',
  })).alarm.rules.at(-1);
  const area = (await alarm('zone', { name: 'Audit zone', ruleIds: [watch.id] })).alarm.zones.at(-1);
  const persistent = (await audio('profile', {
    profile: { name: 'Audit siren', sound: 'alarm', loop: true, seconds: 0, volume: 25 },
  })).profiles.at(-1);
  await alarm('status', { refreshProfiles: true });
  const light = await ServerNode.create({
    id: 'beta-audit-light', network: { port: 45802 },
    commissioning: { passcode: 20202021, discriminator: 1702 },
    basicInformation: { nodeLabel: 'Audit lamp' },
  });
  nodes.push(light);
  await light.add(new Endpoint(OnOffLightDevice, { id: 'light', number: 1, onOff: { onOff: false } }));
  await light.start();
  const pairedLight = await home.peers.forDescriptor({ addresses: [{ type: 'udp', ip, port: 45802 }] });
  await pairedLight.commission({ pairingCode: light.state.commissioning.pairingCodes.manualPairingCode, autoSubscribe: true });
  await alarm('pair-device', { code: (await pairedLight.openEnhancedCommissioningWindow()).manualPairingCode });
  const lamp = await until(async () => (await alarm()).peers.find(peer => peer.connected && peer.originalLabel === 'Audit lamp'), 'lamp subscribed');
  const lampAction = await action('Audit lamp', [{ peer: lamp.id, endpoint: 1, command: 'on' }]);
  const siren = await action('Audit siren', [op(persistent.id)]);
  const sounding = await scenario('Audit siren', [lampAction.id, siren.id]);
  const recoveryMode = (await alarm('mode', {
    name: 'Audit', zones: [area.id], activationSeconds: 0, triggerSeconds: 0, alarmSeconds: 0,
    scenarios: { triggered: [sounding.id], disarmed: [cleanup.id] },
  })).alarm.modes.at(-1);
  assert.equal((await alarm('arm', { arm: true, modeId: recoveryMode.id })).alarm.state.phase, 'armed');
  await light.close();
  nodes.splice(nodes.indexOf(light), 1);
  await until(async () => (await alarm()).peers.some(peer => peer.id === lamp.id && !peer.connected), 'lamp offline', 30000);
  await contact.set({ booleanState: { stateValue: false } });
  await until(async () => (await audio()).state === 'playing', 'sirene malgré la lampe indisponible', 5000);
  const beforeRestart = await until(async () => {
    const core = await ready();
    const player = await audio();
    return core && core.alarm.state.phase === 'triggered' && player.state === 'playing' &&
      player.selectedId === persistent.id && core;
  }, 'Matter contact triggered a completed siren action');
  assert.equal(beforeRestart.alarm.state.deadline, null);
  console.log('Before reboot: Matter contact triggered the Core and its scenario started the indefinite audio profile.');
  writeFileSync('/test/restart', '');
  await until(() => existsSync('/test/restarted'), 'restart', 30000);
  await until(async () => (await alarm('status', { refreshProfiles: true })).peers.find(peer => peer.id === self.id && peer.connected),
    'Core connected to Audio after reboot', 30000);
  await until(async () => (await alarm()).peers.find(peer => peer.id === monitored.id && peer.connected),
    'Core connected to Matter sensor after reboot', 30000);
  const afterRestart = await until(ready, 'Core actions settled after reboot');
  assert.equal(afterRestart.alarm.state.phase, 'triggered');
  assert.equal(afterRestart.alarm.state.deadline, null);
  assert.equal((await audio()).selectedId, persistent.id);
  await until(async () => (await audio()).state === 'playing', 'sirene reprise');
  assert.deepEqual((await audio()).endpoints, before.endpoints);
  console.log('Redémarrage en alarme : sirène et capteur reconnectés, lecture reprise.');
  assert.equal((await alarm('arm', { arm: false, modeId: recoveryMode.id })).alarm.state.phase, 'disarmed');
  await until(ready, 'disarm scenario complete');
  assert.equal((await audio()).state, 'stopped');
} finally {
  await api('matterbridge-macjl-securitysystem-audio', 'stop').catch(() => {});
  for (const node of nodes.reverse()) await node.close().catch(() => {});
}
