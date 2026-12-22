#!/usr/bin/env bash
# Rebuilds ../libraw.js and ../libraw.wasm. Needs Emscripten (4.0 or later) and curl.
# One thread and no shared memory, so it runs on any web page and on phones without special server headers.
set -e
V=0.22.2
here=$(cd "$(dirname "$0")" && pwd)
work=${WORK:-$(mktemp -d)}
[ -d "$work/LibRaw-$V" ] || curl -sL "https://github.com/LibRaw/LibRaw/archive/refs/tags/$V.tar.gz" | tar xz -C "$work"
cd "$work/LibRaw-$V"
F="-O3 -msimd128 -fwasm-exceptions -DNO_LCMS -DNO_JASPER -DUSE_JPEG -DUSE_JPEG8 -DUSE_ZLIB -DUSE_X3FTOOLS -DLIBRAW_NOTHREADS -DLIBRAW_CALLOC_RAWSTORE -sUSE_LIBJPEG=1 -sUSE_ZLIB=1 -I. -w"
mkdir -p obj
cp "$here/xtrans_demosaic.cpp" src/demosaic/xtrans_demosaic.cpp
find src -name '*.cpp' ! -name '*_ph.cpp' ! -name 'libraw_c_api.cpp' | xargs -P "${JOBS:-4}" -I{} sh -c 'o=obj/$(echo {} | tr / _).o; [ "$o" -nt {} ] || em++ '"$F"' -c {} -o "$o"'
em++ $F -c "$here/latent_raw.cpp" -o obj/latent_raw.o
em++ $F obj/*.o -o "$here/../libraw.js" \
  -sBINARYEN_EXTRA_PASSES=--one-caller-inline-max-function-size=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=32MB -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=1MB \
  -sFILESYSTEM=0 -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8,HEAPU16,HEAPF32
ls -la "$here/.."
