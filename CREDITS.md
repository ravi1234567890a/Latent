# Credits

Nothing in Latent was generated. Every photo, look, model and icon comes from the people below, under their own licences. Those licences still apply to these files. Licence texts that came with the packages are in [licenses/](licenses).

## Sample photos

| Photo | By | Licence |
| --- | --- | --- |
| [Lake under the mountains](https://unsplash.com/photos/Dxod5pdRtsk) | Peter Thomas | Unsplash |
| [Footprints in the dunes](https://unsplash.com/photos/A9mr3TPoj0k) | David Emrich | Unsplash |
| [Slot canyon](https://unsplash.com/photos/WeYamle9fDM) | Ashim D'Silva | CC0 |
| [Canazei granite ridges](https://unsplash.com/photos/yrwpJwDNSHE) | Benjamin Voros | CC0 |
| [Yellow petals](https://unsplash.com/photos/MpTdvXlAsVE) | Martin Adams | Unsplash |
| [Forest fern](https://unsplash.com/photos/_1UF_3TlKcQ) | Unsplash contributor | Unsplash |
| [Paper lantern](https://unsplash.com/photos/v7r8kZStqFw) | Mr. Lee | CC0 |
| [Shoreline from above](https://unsplash.com/photos/Ai2TRdvI6gM) | Nattu Adnan | Unsplash |
| [Yosemite Valley](https://unsplash.com/photos/M6XC789HLe8) | Aniket Deole | Unsplash |
| [Half Dome at night](https://www.pexels.com/photo/photo-of-snow-capped-mountain-during-evening-2440024/) | Pexels contributor | Pexels |
| [Sunset by the pier](https://unsplash.com/photos/ces8_Bo7bhQ) | Unsplash contributor | CC0 |
| [Pink dahlia](https://unsplash.com/photos/iGrsa9rL11o) | TJ Holowaychuk | Unsplash |
| [Glass tower](https://unsplash.com/photos/q8XSCZYh6D8) | Viktor Forgacs | Unsplash |
| [Geodesic panels](https://unsplash.com/photos/NFs6dRTBgaM) | Ferdinand Stohr | CC0 |
| [Radio dish](https://unsplash.com/photos/ZYecenZy7o4) | Galen Crout | CC0 |
| [Grand Canyon dusk](https://unsplash.com/photos/JEq_2UJoTtg) | Jad Limcaco | CC0 |
| [Monument Valley](https://unsplash.com/photos/eKpO8DlBvo0) | Jasper van der Meij | CC0 |
| [Welcome to Colorado](https://unsplash.com/photos/6vWD_xnzPuU) | Kait Herzog | CC0 |
| [Lunar surface](https://unsplash.com/photos/jlV2k_Fx0fc) | NASA | Public domain |
| [City lights from orbit](https://unsplash.com/photos/Q1p7bh3SHj8) | NASA | Public domain |
| [Jellyfish](https://unsplash.com/photos/bviex5lwf3s) | NG | CC0 |
| [Mountain tarn](https://unsplash.com/@sean82) | Sean Afnan | CC0 |
| [Full moon](https://unsplash.com/photos/9T-ECH-1Tj0) | Tim McCartney | CC0 |

## Looks, lenses and map

- **Film looks** (`looks/`): [RawTherapee Film Simulation Collection](https://rawpedia.rawtherapee.com/Film_Simulation) by Pat David, Pavlov Dmitry and Michael Ezra. [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Repacked into JSON.
- **Presets** (`data/presets.json`), read from Lightroom `.xmp` files by `tools/build-presets.mjs`:
  - [EmulsionPresets](https://github.com/peva3/EmulsionPresets) by peva3 (MIT)
  - [Calotype](https://github.com/tobiashaas/Calotype) looks and retouch presets by Tobias Haas and contributors ([CC0](https://github.com/tobiashaas/Calotype#license))
  - Three masking presets from [Lightroom-Presets](https://github.com/Questtion/Lightroom-Presets) by Amalio Quinteros (MIT)
- **Lens profiles** (`data/lenses.json`): [Lensfun database](https://lensfun.github.io) contributors. [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Converted from XML to JSON.
- **Camera color profiles** (`data/cameras.json`): from [RawTherapee](https://github.com/Beep6581/RawTherapee/tree/dev/rtdata/dcpprofiles). Only profiles marked public domain or CC0. Converted from DCP to JSON.
- **World map** (`data/world.json`): [Natural Earth](https://www.naturalearthdata.com) through world-atlas. Public domain.

## AI models and software

- **Subject detection:** U²-Net by Xuebin Qin and others (Apache 2.0)
- **Scene and sky detection:** DeepLab trained on ADE20K, Google (Apache 2.0)
- **Depth:** MiDaS by Intel ISL (MIT)
- **People, face and tap-to-select models:** MediaPipe by Google (Apache 2.0)
- **Face grouping:** MobileFaceNet from the Human library by Vladimir Mandic (MIT)
- **Object removal:** [MI-GAN](https://github.com/Picsart-AI-Research/MI-GAN) by Picsart AI Research (MIT, code and weights). The network was taken out of the ONNX file in the `migan-onnx` npm package and stored with 16-bit weights.
- **Enlarging:** [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) general x4 v3 by Xintao Wang and others (BSD 3-Clause), with ESRGAN Slim from UpscalerJS by Kevin Scott (MIT) as the fallback
- **AI denoise:** [FFDNet](https://github.com/cszn/KAIR) by Kai Zhang and others (MIT)
- **AI runtime:** ONNX Runtime Web by Microsoft (MIT)
- **RAW files:** LibRaw (LGPL 2.1 or CDDL 1.0), built with the wrapper and script in `vendor/libraw/src/`
- **HEIC files:** libheif and libde265, through libheif-js (LGPL 3.0)
- **Computer vision:** OpenCV.js (Apache 2.0)
- **TIFF, EXIF, ZIP and maps:** UTIF, exifr, fflate, topojson-client (MIT, ISC)
- **Color profiles in exported files:** [Compact ICC Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles) by Clinton Ingram (CC0)
- **Icons:** Lucide (ISC)
- **Typeface:** Geist by Vercel (OFL 1.1)

Models are converted to base64 JSON, and some are quantized. The LGPL libraries are kept as separate, replaceable files: [LibRaw](https://github.com/LibRaw/LibRaw) in `vendor/libraw/`, and [libheif](https://github.com/strukturag/libheif) with [libde265](https://github.com/strukturag/libde265) in `vendor/heif/`. Their source code is at those links.

## Video editor

The clips, music, sounds, models and software used by the video editor are credited in [video/CREDITS.md](video/CREDITS.md).

## Design workspace

- **PSD reading and writing** (`vendor/ag-psd.js`): [ag-psd](https://github.com/Agamnentzar/ag-psd) 34.4.0 by Agamnentzar (MIT), licence in [licenses/ag-psd.txt](licenses/ag-psd.txt).
- Icons are [Lucide](https://lucide.dev) (ISC). Text fonts are the ones the video workspace carries, and Select subject, Remove objects and the fill use the models the photo workspace carries.
