import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendAudit, buildCrateFiles, createProject, hashBlob, measurementFor,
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
  assert.ok(names.some(x => x.startsWith('assets/i1-')));
  const crate = JSON.parse(await files.find(x => x.name === 'ro-crate-metadata.json').blob.text());
  assert.equal(crate['@context'], 'https://w3id.org/ro/crate/1.1/context');
  assert.ok(crate['@graph'].some(x => x['@id'] === 'study.json' && x.sha256));
  await assert.rejects(buildCrateFiles(project, new Map([['i1', new Blob(['changed-source-bytes'], { type: 'image/png' })]])), /integrity verification failed/);
});
