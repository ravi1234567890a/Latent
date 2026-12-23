import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analysisSummary, appendAudit, buildCrateFiles, createProject, hashBlob, measurementFor,
  observationsCSV, spatialAnnotations, toEAF, validateProject
} from '../core.js';

test('SHA-256 streams an empty file and known text correctly', async () => {
  assert.equal(await hashBlob(new Blob([])), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(await hashBlob(new Blob(['abc'])), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('SHA-256 handles input across many block boundaries', async () => {
  const text = 'Latent research provenance '.repeat(10000);
  const blob = new Blob([text]);
  const expected = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const actual = await hashBlob(blob);
  assert.equal(actual, [...new Uint8Array(expected)].map(x => x.toString(16).padStart(2, '0')).join(''));
});

test('calibrated line and region measurements use source-pixel geometry', () => {
  const asset = { width: 100, height: 100 };
  const line = measurementFor({ geometry: { type: 'line', points: [[0, 0], [1, 0.5]] } }, asset, { pixelsPerUnit: 10, unit: 'mm' });
  assert.equal(line.pixels, 111.803);
  assert.equal(line.value, 11.18034);
  assert.equal(line.unit, 'mm');
  const rect = measurementFor({ geometry: { type: 'rect', x: 0.1, y: 0.2, w: 0.2, h: 0.4 } }, asset, { pixelsPerUnit: 10, unit: 'mm' });
  assert.equal(rect.widthPx, 20);
  assert.equal(rect.heightPx, 40);
  assert.equal(rect.value, 8);
  assert.equal(rect.unit, 'mm²');
});

test('study validation catches annotations with missing source IDs', () => {
  const project = createProject({ name: 'Validation test' });
  project.annotations.push({ id: 'orphan', assetId: 'missing-source', kind: 'spatial' });
  assert.ok(validateProject(project).some(x => x.includes('missing source')));
});

test('CSV includes source hashes, observer IDs and video-frame timestamps', () => {
  const project = createProject({ name: 'CSV test' });
  project.assets.push({ id: 'a1', name: 'field, "north".mp4', sha256: 'abc123', kind: 'video' });
  project.annotations.push({
    id: 'n1', assetId: 'a1', kind: 'spatial', code: 'observation', label: 'Bird, perched',
    observer: 'coder-02', frameMs: 1250, geometry: { type: 'point', x: 0.2, y: 0.3 },
    note: 'Near the ridge', createdAt: '2026-12-22T00:00:00.000Z'
  });
  const csv = observationsCSV(project);
  assert.match(csv, /source_sha256/);
  assert.match(csv, /frame_ms/);
  assert.match(csv, /"field, ""north"".mp4"/);
  assert.match(csv, /"Bird, perched"/);
  assert.match(csv, /coder-02/);
});

test('ELAN export emits millisecond-aligned annotation tiers', () => {
  const project = createProject({ name: 'Video coding' });
  const asset = { id: 'v1', name: 'recording.mp4', mimeType: 'video/mp4', kind: 'video' };
  project.assets.push(asset);
  project.annotations.push({ id: 'e1', assetId: 'v1', kind: 'event', code: 'observation', label: 'Entry', note: 'Door opens', observer: 'coder-A', startMs: 1200, endMs: 2450 });
  const xml = toEAF(project, asset);
  assert.match(xml, /TIME_UNITS="milliseconds"/);
  assert.match(xml, /TIME_VALUE="1200"/);
  assert.match(xml, /TIME_VALUE="2450"/);
  assert.match(xml, /TIER_ID="observation"/);
});

test('spatial export explicitly identifies pixel coordinates, not geographic coordinates', () => {
  const project = createProject({ name: 'Image annotations' });
  project.assets.push({ id: 'i1', name: 'sample.png', sha256: 'def456', width: 120, height: 80, kind: 'image' });
  project.annotations.push({ id: 'p1', assetId: 'i1', kind: 'spatial', code: 'anomaly', geometry: { type: 'point', x: 0.5, y: 0.25 } });
  const output = spatialAnnotations(project);
  assert.equal(output.coordinateSystem, 'source-pixel-origin-top-left');
  assert.match(output.coordinateNote, /not geographic/);
  assert.equal(output.sources[0].annotations[0].geometryPixels.x, 60);
  assert.equal(output.sources[0].annotations[0].geometryPixels.y, 20);
});

test('RO-Crate export includes hashed original sources and research sidecars', async () => {
  const project = createProject({ name: 'Crate test' });
  const blob = new Blob(['original-source-bytes'], { type: 'image/png' });
  const digest = await hashBlob(blob);
  project.assets.push({ id: 'i1', name: 'sample.png', mimeType: 'image/png', kind: 'image', size: blob.size, sha256: digest, width: 2, height: 2, importedAt: project.createdAt });
  project.annotations.push({ id: 'p1', assetId: 'i1', kind: 'spatial', code: 'observation', geometry: { type: 'point', x: 0.5, y: 0.5 }, createdAt: project.createdAt });
  appendAudit(project, 'test-event', project.id, {});
  const files = await buildCrateFiles(project, new Map([['i1', blob]]));
  const names = files.map(x => x.name);
  assert.ok(names.includes('ro-crate-metadata.json'));
  assert.ok(names.includes('study.json'));
  assert.ok(names.includes('annotations.json'));
  assert.ok(names.includes('observations.csv'));
  assert.ok(names.includes('spatial-annotations.json'));
  assert.ok(names.includes('provenance.jsonl'));
  assert.ok(names.includes('analysis-summary.json'));
  assert.ok(names.some(x => x.startsWith('assets/i1-')));
  const crate = JSON.parse(await files.find(x => x.name === 'ro-crate-metadata.json').blob.text());
  assert.equal(crate['@context'], 'https://w3id.org/ro/crate/1.1/context');
  assert.ok(crate['@graph'].some(x => x['@id'] === 'study.json' && x.sha256));
  await assert.rejects(buildCrateFiles(project, new Map([['i1', new Blob(['changed-source-bytes'], { type: 'image/png' })]])), /integrity verification failed/);
});

test('calibrated polygon area uses the shoelace formula in source pixels', () => {
  const asset = { width: 100, height: 100 };
  const polygon = { type: 'polygon', points: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.4], [0.1, 0.4]] };
  const px = measurementFor({ geometry: polygon }, asset, null);
  assert.equal(px.areaPx, 1200);
  assert.equal(px.unit, 'px²');
  const calibrated = measurementFor({ geometry: polygon }, asset, { pixelsPerUnit: 10, unit: 'mm' });
  assert.equal(calibrated.value, 12);
  assert.equal(calibrated.unit, 'mm²');
});

test('validation rejects malformed polygons, invalid codes and duplicate IDs', () => {
  const project = createProject({ name: 'Strict validation' });
  project.assets.push({ id: 'a1', name: 'sample.png', kind: 'image', sha256: 'a'.repeat(64), size: 1 });
  project.annotations.push({ id: 'bad', assetId: 'a1', kind: 'spatial', code: 'not-in-codebook', geometry: { type: 'polygon', points: [[0,0],[1,1]] } });
  project.annotations.push({ id: 'bad', assetId: 'a1', kind: 'spatial', code: 'observation', geometry: { type: 'point', x: 0.5, y: 0.5 } });
  const errors = validateProject(project);
  assert.ok(errors.some(x => x.includes('invalid or unsupported geometry')));
  assert.ok(errors.some(x => x.includes('unknown code')));
  assert.ok(errors.some(x => x.includes('Duplicate annotation ID')));
});

test('analysis summary contains descriptive counts and documents interval semantics', () => {
  const project = createProject({ name: 'Summary test' });
  project.assets.push({ id: 'v1', name: 'clip.mp4', kind: 'video', duration: 10 });
  project.annotations.push(
    { id: 'e1', assetId: 'v1', kind: 'event', code: 'observation', observer: 'coder-A', startMs: 1000, endMs: 3000 },
    { id: 'e2', assetId: 'v1', kind: 'event', code: 'observation', observer: 'coder-B', startMs: 2000, endMs: 4000 },
    { id: 'e3', assetId: 'v1', kind: 'spatial', code: 'anomaly', observer: 'coder-A', geometry: { type: 'point', x: 0.2, y: 0.3 } }
  );
  const summary = analysisSummary(project);
  assert.equal(summary.annotationCount, 3);
  assert.equal(summary.countsByObserver['coder-A'], 2);
  assert.equal(summary.countsByCode.observation, 2);
  assert.equal(summary.summedEventDurationMs, 4000);
  assert.match(summary.eventDurationNote, /overlapping events are counted independently/);
});

test('polygon geometry exports as source-pixel coordinates', () => {
  const project = createProject({ name: 'Polygon export' });
  project.assets.push({ id: 'i1', name: 'sample.png', kind: 'image', width: 200, height: 100 });
  project.annotations.push({ id: 'p1', assetId: 'i1', kind: 'spatial', code: 'observation', geometry: { type: 'polygon', points: [[0,0],[1,0],[1,1],[0,1]] } });
  const output = spatialAnnotations(project);
  assert.deepEqual(output.sources[0].annotations[0].geometryPixels, { type: 'Polygon', points: [[0,0],[200,0],[200,100],[0,100]] });
});
