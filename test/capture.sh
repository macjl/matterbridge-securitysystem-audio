#!/bin/sh
set -eu
file="/test/captures/$(date +%s%N)-$$.pcm"
exec cat > "$file"
