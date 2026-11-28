import assert from 'node:assert/strict';
import test from 'node:test';
import { frameCount, renderPcm } from '../pcm.js';

const beep = { sound: 'beep', loop: true, seconds: 0, volume: 100, muted: false };

test('profiles render stereo PCM, preserve a quiet interval between beeps, and honor mute', () => {
  const sound = renderPcm(beep, 0, 48000);
  assert.equal(sound.length, 48000 * 4);
  assert.equal(sound.readInt16LE(1000), sound.readInt16LE(1002));
  assert.notEqual(sound.readInt16LE(1000), 0);
  assert.ok(sound.subarray(4800 * 4).every((value) => value === 0));
  assert.deepEqual(renderPcm(beep, 48000, 4800), sound.subarray(0, 4800 * 4));
  assert.ok(renderPcm({ ...beep, muted: true }, 0, 4800).every((value) => value === 0));
});

test('the original profile duration and alarm deadline can each end a stream', () => {
  assert.equal(frameCount(beep, 1000), Infinity);
  assert.equal(frameCount({ ...beep, loop: false }, 1000), 4800);
  assert.equal(frameCount({ ...beep, seconds: 2, endAt: 5000 }, 1000), 96000);
  assert.equal(frameCount({ ...beep, seconds: 2, endAt: 1250 }, 1000), 12000);
  assert.equal(frameCount({ ...beep, endAt: 999 }, 1000), 0);
});
