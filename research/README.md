# Latent Research Desk

Latent Research Desk is a local-first workspace for organizing source photographs and recordings, making coded observations, measuring image regions after calibration, and exporting a reproducible research package.

It is a **research media documentation layer**, not a replacement for specialist scientific image-analysis platforms or a validated instrument.

## Open it

From the Latent home workspace, choose **Research**. You can also serve the repository root over HTTP and open research/index.html directly. The workspace uses browser IndexedDB and does not require a server-side account.

## What it records

- Study metadata: title, discipline, researcher/observer, institution, protocol reference, ethics reference, description, and methods.
- Original source files: local copies of imported photo/video files, file metadata, import time, and a streamed SHA-256 digest.
- Spatial observations: point, line, rectangular-region, and polygon annotations in normalized source-image coordinates. Polygon regions support calibrated area measurements.
- Video observations: time-bounded coded events and spatial observations attached to a video playhead timestamp.
- Calibration: a user-drawn reference line, known distance, and unit for per-image pixel-to-unit conversion.
- Observer-coded registers: customizable codebook, observer IDs, labels, and free-text notes.
- Provenance: application-level append-only events for source imports, study changes, annotations, calibration, and exports.

The original media blob is stored separately from annotation and measurement data. The editor does not write over the imported file. Before a research crate is exported, Latent re-hashes every stored original and refuses the export if its bytes no longer match the import-time SHA-256 digest.

## Exports

On browsers that support the File System Access API, **Export research crate** writes a folder containing:

- ro-crate-metadata.json — RO-Crate 1.1 JSON-LD metadata.
- study.json and annotations.json — project metadata and structured records.
- observations.csv — analysis-friendly tabular data, including source hash, observer, event times, video-frame time, geometry, and measurement.
- analysis-summary.json — descriptive counts by code, observer, annotation kind, geometry, and source, plus summed coded-event duration (overlaps counted independently).
- spatial-annotations.json — image-space geometry expressed in source pixels, with an explicit pixel coordinate-system declaration.
- provenance.jsonl — one audit event per line.
- assets/ — unchanged original source files.
- annotations/*.eaf — ELAN time-aligned annotation files for videos with coded events.

CSV, JSON, and ELAN EAF exports are also available individually. If folder export is unavailable, the app can export study metadata and each unchanged source file separately.

## Measurement model

Annotations are stored in normalized image coordinates (0..1). Measurements are calculated against the source's pixel dimensions. A calibration line defines pixels per user-entered unit for that source. Line length is reported in the selected unit; rectangular area is reported in squared units.

These measurements are only defensible when the image geometry supports a single uniform scale. The tool does **not** correct perspective, lens distortion, non-square pixels, microscope calibration, parallax, or 3D geometry. It does not estimate scale automatically. Record acquisition details and calibration evidence in the study methods.

For video, spatial notes store the media element's current playhead time in milliseconds. Browser media timestamps are not guaranteed to identify an exact frame in every variable-frame-rate file. Time-coded events are intervals in milliseconds, not frame-accurate camera timecode.

## Scientific-integrity boundaries

- SHA-256 confirms that the exported source bytes match the bytes hashed at import. It does not prove when or where a source was captured, who captured it, that the source is authentic, or that the audit log is tamper-proof.
- The activity log is append-only through this application's ordinary interface. It is not digitally signed, externally timestamped, or tamper-evident against someone who can edit browser storage.
- Browser IndexedDB is not encrypted storage. Keep sensitive or identifying participant data out of this workspace; use study IDs and follow your institution's approved data-management process.
- Editing, denoising, segmentation, or generative alteration of evidence should never be represented as an original observation. This workspace records annotations separately and does not silently apply image edits.
- The research workspace currently focuses on ordinary browser-readable images and videos. It is not yet a microscopy/whole-slide platform and does not claim support for OME-TIFF metadata, Z-stacks, CZI/ND2 acquisition metadata, DICOM, NIfTI, hyperspectral cubes, or gigapixel pyramids.
- It does not yet implement inter-rater reliability statistics, blinded coding, multi-user review, uncertainty propagation, instrument-specific calibration, or domain-validated analysis pipelines. Polygon area is a planar pixel-space estimate and inherits the same scale and image-geometry assumptions as rectangular area.

## Interoperability and scope

The design deliberately uses open, inspectable outputs: RO-Crate for research-object packaging, CSV/JSON for structured records, and ELAN EAF for time-aligned video events. EAF supports tiered, time-linked annotations; see the [ELAN manual](https://www.mpi.nl/tools/elan/docs/manual/Pref_Introduction.html). RO-Crate is a community specification for packaging research data and context; see [RO-Crate](https://www.researchobject.org/ro-crate/about_ro_crate).

Specialist software remains stronger in its own domains. QuPath targets digital pathology and whole-slide imagery; Fiji/ImageJ has a broad plugin ecosystem for multidimensional scientific imaging; CellProfiler is designed for high-throughput quantitative image-analysis pipelines; and tools such as ELAN and BORIS focus on media coding and behavioral observation. Latent Research Desk is intended to provide a coherent, local-first evidence and provenance layer across ordinary photo/video research workflows and to exchange data with specialist tools, not to claim those domain-specific capabilities prematurely.

## Tests

With Node.js 22 or later:

~~~sh
node --experimental-default-type=module --check research/core.js
node --experimental-default-type=module --check research/app.js
node --experimental-default-type=module --test research/tests/core.test.mjs
~~~
