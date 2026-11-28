# Changelog

## 0.3.0-beta.2

- Ship ALSA and precompiled modules for Linux amd64 and arm64.
- Generate profiles in JavaScript and drop the runtime requirements for FFmpeg and ALSA command-line tools.

## 0.3.0-beta.1

- Publish under the new npm package name `matterbridge-macjl-securitysystem-audio`.
- Preview an ALSA output, verify it before saving, and protect active playback while changing output.
- Honor alarm playback deadlines and resume only the remaining portion of a profile after a restart.

## 0.3.0-alpha.3

- Read and adjust the ALSA Master volume from Audio output.
- Accept a Matter command to set Master volume before playback.
- Offer English and French configuration interfaces based on browser language.
- List detected ALSA playback outputs and keep manual output entry.

## 0.3.0-alpha.2

- Adopt the package name `matterbridge-securitysystem-audio` in the repository, Docker image, and configuration interface.
- Preserve Matter accessory and controller IDs.

## 0.3.0-alpha.1 — 2026-11-27

- Prepare the first public preview from local prototype 0.2.1.
- Standardize tabs, collapsible editors, empty states, keyboard navigation, dark mode, and mobile layouts.
- Use native Matterbridge authentication.
- Add the Apache-2.0 license, locked dependencies, and reproducible CI and tests.
- Preserve technical names, Matter identities, and storage.

Earlier versions were local prototypes.
