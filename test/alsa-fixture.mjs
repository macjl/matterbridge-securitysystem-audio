import { existsSync, readFileSync, writeFileSync, writeSync } from 'node:fs';

// Substitute a sound card's control interface for the integration fixture.
// Playback uses the packaged ALSA module and ALSA's native file PCM.
if (process.argv[1]?.endsWith('/pcm.js')) {
  const [, , command, device, rawVolume, rawMute] = process.argv;
  if (command === 'outputs') {
    const outputs = existsSync('/test/no-alsa-card') ? [] : [
      { device: 'plughw:CARD=Intel,DEV=0', card: 'HDA Intel', pcm: 'Generic Analog' },
      { device: 'plughw:CARD=USB_Audio,DEV=1', card: 'USB Audio', pcm: 'Digital' },
      { device: 'plughw:CARD=USB_Audio,DEV=3', card: 'USB Audio', pcm: 'USB Audio' },
    ];
    writeSync(1, JSON.stringify(outputs));
    process.exit(0);
  } else if (command === 'mixer') {
    if (!['default', 'hw:Intel', 'hw:USB_Audio'].includes(device)) process.exit(1);
    const path = '/test/master-volume';
    const state = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { volume: 0, muted: true };
    const volume = Number(rawVolume), mute = Number(rawMute);
    if (volume >= 0 || mute >= 0) {
      if (volume >= 0) state.volume = volume;
      if (mute >= 0) state.muted = Boolean(mute);
      writeFileSync(path, JSON.stringify(state));
    }
    writeSync(1, JSON.stringify(state));
    process.exit(0);
  }
}
