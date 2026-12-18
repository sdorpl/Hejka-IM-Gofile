#!/bin/sh
# Pakuje wtyczkę w gofile.hjk (narzędzie pakowania z repozytorium Hejka-IM-SDK obok albo z HEJKA_SDK).
set -eu
cd "$(dirname "$0")"
sdk="${HEJKA_SDK:-../Hejka-IM-SDK}"
python3 -I "$sdk/tools/pack-addon.py" gofile gofile.hjk
echo "Gotowe: $(pwd)/gofile.hjk"
