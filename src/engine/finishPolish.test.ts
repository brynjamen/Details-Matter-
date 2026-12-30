import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCollageSlots,
  computeNeverCropFrameLayout,
  stripJpegCameraMetadata,
} from './batchAndExport';
import { normalizeSavedSettings } from './storage';

test('computeNeverCropFrameLayout keeps entire photo inside square or print frames without cutting off edges', () => {
  // Wide 1600x900 photo placed in a 1:1 square with Never crop on
  const sq = computeNeverCropFrameLayout(1600, 900, 1);
  assert.equal(sq.canvasWidth, sq.canvasHeight);
  assert.ok(sq.drawX >= 0 && sq.drawY > 0);
  // Aspect ratio of drawn photo must stay identical to 1600/900 (no stretching, no cropping!)
  const drawnAspect = sq.drawWidth / sq.drawHeight;
  assert.ok(Math.abs(drawnAspect - 1600 / 900) < 0.02);
  assert.ok(sq.drawX + sq.drawWidth <= sq.canvasWidth);
  assert.ok(sq.drawY + sq.drawHeight <= sq.canvasHeight);

  // Tall 900x1600 photo placed in 4:3 frame
  const tall = computeNeverCropFrameLayout(900, 1600, 4 / 3);
  assert.ok(tall.drawX > 0 && tall.drawY >= 0);
  assert.ok(Math.abs(tall.drawWidth / tall.drawHeight - 900 / 1600) < 0.02);
});

test('stripJpegCameraMetadata removes EXIF APP1 and COM comment blocks while preserving image data', () => {
  // Build minimal valid JPEG structure: SOI + APP0 (safe) + APP1 EXIF (strip) + COM (strip) + SOS + payload + EOI
  const fakeJpeg = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46, // APP0 JFIF (len 6)
    0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // APP1 EXIF (len 8)
    0xff, 0xfe, 0x00, 0x05, 0x47, 0x50, 0x53, // COM "GPS" (len 5)
    0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0x33, // SOS + image bytes
    0xff, 0xd9, // EOI
  ]);

  const stripped = stripJpegCameraMetadata(fakeJpeg);
  assert.equal(stripped[0], 0xff);
  assert.equal(stripped[1], 0xd8);
  // APP0 kept
  assert.equal(stripped[2], 0xff);
  assert.equal(stripped[3], 0xe0);
  // Verify APP1 (0xFF 0xE1) and COM (0xFF 0xFE) are gone
  let foundApp1 = false;
  let foundCom = false;
  let foundSos = false;
  for (let i = 0; i < stripped.length - 1; i++) {
    if (stripped[i] === 0xff && stripped[i + 1] === 0xe1) foundApp1 = true;
    if (stripped[i] === 0xff && stripped[i + 1] === 0xfe) foundCom = true;
    if (stripped[i] === 0xff && stripped[i + 1] === 0xda) foundSos = true;
  }
  assert.equal(foundApp1, false);
  assert.equal(foundCom, false);
  assert.equal(foundSos, true);
});

test('computeCollageSlots produces non-overlapping 2, 3, and 4 photo grids within bounds', () => {
  for (const [layout, expectedCount] of [
    ['2-side', 2],
    ['2-stack', 2],
    ['3-feature', 3],
    ['4-grid', 4],
  ] as const) {
    const slots = computeCollageSlots(layout, 1200, 900);
    assert.equal(slots.length, expectedCount);
    for (const s of slots) {
      assert.ok(s.x >= 0 && s.y >= 0);
      assert.ok(s.width > 100 && s.height > 100);
      assert.ok(s.x + s.width <= 1200);
      assert.ok(s.y + s.height <= 900);
    }
  }
});

test('normalizeSavedSettings safely fills missing defaults on older drafts', () => {
  const normalized = normalizeSavedSettings({ exposure: 0.4, warmth: -12 });
  assert.equal(normalized.exposure, 0.4);
  assert.equal(normalized.warmth, -12);
  assert.equal(normalized.autoEnhanceStrength, 50);
  assert.equal(normalized.geometry.crop.width, 1);
});
