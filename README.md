# Latent

A free photo and video studio that runs entirely in the browser. The Photo side covers the jobs people use Lightroom for. The Video side is a timeline editor for the jobs people use Premiere Pro for, and has its own [README](video/README.md).

There is no build step and no server code. It is plain JavaScript modules, WebGL shaders and AI models that run on your own device.

Code written by Claude. Directed and published by Ravi.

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

## What the Design side does

Layered editing for the jobs people use Photoshop for, in `design/`.

- **Layers:** pictures, text, shapes and adjustment layers, blend modes, opacity, masks, clipping masks, and layer styles (shadow, glow, stroke, color overlay).
- **Nothing is baked in:** resizing and turning keep the original pixels, filters stay editable, and designs are saved on the device as you work.
- **Selections and painting:** rectangle, ellipse, lasso, magic wand and Select subject, brush, eraser, clone stamp, fill, gradient and content-aware removal.
- **Files:** opens pictures and PSD, exports PNG, JPEG, WebP and PSD with layers, and trades pictures with the photo library.

Not there yet: pen and vector paths, smart objects, CMYK and 16-bit color, warp and perspective transforms, and layer groups (PSD groups open flattened into their layers).

## Where the AI runs

On your own hardware first. Masks, removal, denoise, enlarging, face grouping, search and captions run in the browser. So do described edits for common wording, on both the photo and video side.

Under Settings > AI you can add bigger local models:

- **In this browser:** download a small language model (about 500 MB) that understands freer wording in photo edits.
- **On your computer:** Ollama, LM Studio or llama.cpp for described edits, including a model that can see the photo. For Ollama, set `OLLAMA_ORIGINS` to the app's address.
- **Generative fill:** Stable Diffusion WebUI (AUTOMATIC1111 or Forge), started with `--api --cors-allow-origins=<the app's address>`.

A paid key (Google, OpenAI or Anthropic) is only a fallback for what nothing local can do. It stays in your browser and goes only to that provider.

Latent can also be opened as a Claude artifact, a page published on claude.ai that runs while you are signed in to Claude. That copy is not allowed to contact any other address, so model downloads, local AI servers and paid keys only work in a copy you run yourself, on ordinary web hosting or on your computer.

## Known limits

- No camera tethering, Adobe camera profiles or Adobe plug-ins.
- Some RAW files cannot be decoded and fall back to the preview embedded in the file.
- Cloud sync and shared albums use the storage Claude gives to artifacts, so they only work when Latent is opened as a Claude artifact. A copy you run from this repository keeps your library in the browser on your device, and you can move it with a one-file backup.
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
| `data/`, `photos/`, `vendor/`, `fonts/` | Lens and map data, sample photos, libraries, typeface |

To work on the code, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Latent's own code is released under the [MIT License](LICENSE). The photos, film looks, presets, lens data, AI models, fonts and libraries that come from other people keep their own licences, which are listed in [CREDITS.md](CREDITS.md).
