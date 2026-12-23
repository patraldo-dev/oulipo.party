#!/usr/bin/env bash
# scripts/subset-hand.sh
# Cuts La Belle Aurore down to the letters of the front page's name in the
# three languages, for the name it writes by hand (InkHand.svelte): about 4 KB
# instead of 59, served from the site itself rather than asked of a third
# party.
#
# Run it again only when a name changes or another word is to be written in
# this hand: add its letters to TEXT first. Needs fontTools with brotli
# (pip install fonttools brotli).
#
# La Belle Aurore is Copyright (c) 2010 Kimberly Geswein, under the SIL Open
# Font License 1.1; the licence is kept beside the font.
set -euo pipefail
cd "$(dirname "$0")/.."

TEXT="SmuggleContrabandoContrebande"
SOURCE=https://raw.githubusercontent.com/google/fonts/main/ofl/labelleaurore
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

curl -fsSL -o "$WORK/LaBelleAurore.ttf" "$SOURCE/LaBelleAurore.ttf"
curl -fsSL -o static/fonts/OFL-LaBelleAurore.txt "$SOURCE/OFL.txt"
# -P and -E: nothing is imported from the folder the font was downloaded into.
python3 -P -E -m fontTools.subset "$WORK/LaBelleAurore.ttf" --text="$TEXT" --flavor=woff2 \
	--layout-features='*' --no-hinting --desubroutinize --name-IDs='*' \
	--output-file=static/fonts/la-belle-aurore-names.woff2
ls -l static/fonts/
