#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ -z "${PACKAGE_ARCHIVE:-}" ]; then
  temporary=$(mktemp -d)
  trap 'rm -rf "$temporary"' EXIT
  archive=$(npm pack --pack-destination "$temporary" --quiet)
  PACKAGE_ARCHIVE="$temporary/$archive"
fi
test -r "$PACKAGE_ARCHIVE"

if [ "$#" -eq 0 ]; then
  set -- "$(node -p 'process.arch === "x64" ? "amd64" : process.arch')"
fi
for platform do
  docker run --rm --platform "linux/$platform" --entrypoint sh \
    -v "$PACKAGE_ARCHIVE:/tmp/plugin.tgz:ro" luligu/matterbridge:3.11.5 -ec '
      npm install --global --offline --ignore-scripts --no-audit --no-fund /tmp/plugin.tgz
      cd /usr/local/lib/node_modules/matterbridge-macjl-securitysystem-audio
      directory="native/linux-$(node -p process.arch)"
      test -s "$directory/libasound.so.2"
      test -s "$directory/alsa/alsa.conf"
      test -s "$directory/alsa-source/LGPL-2.1"
      find "$directory/alsa-source" -name "*.dsc" | grep -q .
      node pcm.js outputs
      printf "\n"
      PATH=/empty /usr/local/bin/node pcm.js play "{\"device\":\"null\",\"sound\":\"beep\",\"loop\":false,\"seconds\":0,\"volume\":25,\"muted\":false}" |
        grep -x ready
    '
done
