#!/bin/sh
# Pakuje wtyczkę w gofile.hjk (narzędzie pakowania z repozytorium Hejka-IM-SDK obok albo z HEJKA_SDK).
set -eu
cd "$(dirname "$0")"
sdk="${HEJKA_SDK:-../Hejka-IM-SDK}"
sdk="$(cd "$sdk" && pwd)"
# Kopia z bezwzględną ścieżką do hejka-ui.js – działa też z HEJKA_SDK.
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
cp gofile/addon.json gofile/plugin.js "$stage/"
echo "$sdk/js/hejka-ui.js" > "$stage/.prepend"
python3 -I "$sdk/tools/pack-addon.py" "$stage" gofile.hjk
echo "Gotowe: $(pwd)/gofile.hjk"
