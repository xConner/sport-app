#!/bin/bash
# Baut die Uhr-App.   build.sh <monkeybrains.jar> <developer_key.der>
# bin/uhr.prg = zum Kopieren per Kabel nach GARMIN/Apps, bin/uhr.iq = Beta für den Connect IQ Store.
# Jede neue Version muss mit demselben Schlüssel signiert sein.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p bin
mc() { java -Dfile.encoding=UTF-8 -jar "$1" -f monkey.jungle -y "$2" -w "${@:3}"; }
mc "$1" "$2" -d instinct2 -r -o bin/uhr.prg
mc "$1" "$2" -e -r -o bin/uhr.iq
