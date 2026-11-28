import assert from 'node:assert/strict';
import { Player, defaults } from '/usr/local/lib/node_modules/matterbridge-macjl-securitysystem-audio/player.js';

const unavailable = new Player({ ...defaults, device: 'invalid_audio_device' });
await assert.rejects(unavailable.play(), /Unknown PCM|audio|ALSA|Invalid/i);
assert.equal(unavailable.state, 'stopped');
assert.ok(unavailable.error);
assert.equal(unavailable.child, undefined);
await unavailable.close();

const native = new Player({ ...defaults, device: 'null', sound: 'beep', loop: false });
process.env.PATH = '/no-binary-here';
await native.play();
assert.equal(native.state, 'playing');
await native.child.closed;
assert.equal(native.state, 'stopped');
assert.equal(native.error, null);
await native.close();
console.log('Bundled ALSA rejects an invalid device and plays through its null sink with an empty PATH.');
