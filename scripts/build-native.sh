#!/bin/sh
set -eu

# This script runs in a build container. The resulting npm package is self-contained.
arch=$(node -p process.arch)
case "$arch" in x64|arm64) ;; *) echo "Unsupported ALSA architecture: $arch" >&2; exit 1 ;; esac
out="$1/native/linux-$arch"
mkdir -p "$out"
source_dir="$out/alsa-source"
mkdir -p "$source_dir"

cc -shared -fPIC -Wall -Wextra -Werror -DNAPI_VERSION=8 \
  -I/usr/local/include/node native/alsa.c -o "$out/alsa.node" \
  -Wl,-rpath,'$ORIGIN' -lasound -lm
library=$(cc -print-file-name=libasound.so)
cp -L "$library" "$out/libasound.so.2"
cp -R /usr/share/alsa "$out/alsa"
cp /usr/share/doc/libasound2t64/copyright "$source_dir/COPYRIGHT"
cp /usr/share/common-licenses/LGPL-2.1 "$source_dir/LGPL-2.1"

version=$(dpkg-query -W -f='${source:Version}' libasound2t64)
printf 'ALSA source package from Debian: alsa-lib %s\n' "$version" > "$source_dir/README"
# Ship the exact Debian source and patches corresponding to the shared library.
(
  cd "$source_dir"
  apt-get source --download-only --only-source "alsa-lib=$version"
)
