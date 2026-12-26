# Latent

A free photo and video studio that runs entirely in the browser. The Photo side covers the jobs people use Lightroom for. The Video side is a timeline editor for the jobs people use Premiere Pro for, and has its own [README](video/README.md). Research Desk adds source provenance, coded observations, calibrated image measurements, time-coded video events, and RO-Crate exports; see [research/README.md](research/README.md).

There is no build step and no server code. It is plain JavaScript modules, WebGL shaders and AI models that run on your own device.

## Run it

The app must be served over HTTP. Opening `index.html` straight from disk will not work.

```
git clone https://github.com/ravi1234567890a/latent
cd latent
python3 -m http.server 8000
```

Then open http://localhost:8000. Any static web host works too.

## What the photo side does

- **Edit:** light, color, curves, HSL, point color, grading, profiles, detail, optics, crop, geometry, lens blur, grain and vignette, with undo history and before/after.
- **On-device AI:** subject, sky, people and depth masks, object removal, enlarging, face grouping, plain-word search and describing an edit in your own words.
- **Checking a shot:** focus peaking, eye sharpness, and the focus point the camera recorded, for photos whose file says where it focused.
- **Presets and looks:** 407 presets, 129 film looks and adaptive presets, previewed on your own photo. Reads Lightroom `.xmp`, `.lrtemplate`, `.zip` and phone presets shared as `.dng`, masks included, and `.cube` files. Exports presets for Lightroom.
- **Library:** albums, folders, ratings, flags, labels, keywords, duplicates, stacks, virtual copies, batch edits, and one-file backup and restore.
- **Merge:** HDR, panorama and focus stacking.
- **Files:** opens JPEG, PNG, WebP, TIFF, HEIC, DNG and camera RAW. Exports JPEG, HDR JPEG, PNG, WebP, TIFF and DNG, plus print PDF, book PDF and web gallery.
- **Wide color:** RAW photos and pictures with a wide color profile (iPhone HEIC, Display P3, Adobe RGB, 10-bit and HDR HEIF) are edited in Display P3. Everything else stays sRGB.

## Optional AI key

Everything works without a key, using free models and rules that run on your device. Describe an edit turns plain words such as "warmer", "fix the exposure" or "make the sky more dramatic" into slider moves on the device; in the version hosted on Claude it can use your Claude account instead.

Under Settings > AI you can still add your own Google, OpenAI or Anthropic key, for generative fill and for describing edits with a larger model. The key is kept in your browser's local storage and is sent only to the provider you chose. A key does not work in the version hosted on Claude, because that page cannot contact outside services; it needs a copy on ordinary web hosting.

## Known limits

- No camera tethering, Adobe camera profiles or Adobe plug-ins.
- Some RAW files cannot be decoded and fall back to the preview embedded in the file.
- Cloud sync and shared albums only work in the version hosted on Claude, because they use its storage.
- The "open closed eyes" tool and real phones have not been tested yet.

## Layout

| Path | What is in it |
| --- | --- |
| `js/main.js` | App shell, settings, shortcuts, backup |
| `js/engine.js`, `js/shaders.js` | WebGL rendering |
| `js/library.js`, `js/store.js` | Library and browser storage |
| `js/panels.js`, `js/stage.js` | Editing panels and canvas |
| `js/ai.js`, `js/heal.js`, `js/merge.js` | Masks, removal, merges |
| `js/decode.js`, `js/export.js` | File import and export |
| `models/`, `looks/` | AI models and film looks, stored as base64 JSON |
| `research/` | Research Desk application, provenance core, exports, and tests |
| `data/`, `photos/`, `vendor/`, `fonts/` | Lens and map data, sample photos, libraries, typeface |

To work on the code, read [CONTRIBUTING.md](CONTRIBUTING.md). Credits and licences for third-party material are in [CREDITS.md](CREDITS.md).
