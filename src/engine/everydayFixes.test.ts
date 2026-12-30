import test from 'node:test';
import assert from 'node:assert/strict';
import type { FaceBox } from '../ai/faceLock';
import {
  applyEdgeSofteningToMask,
  applyTidyBrushStrokeRgba,
  compositeAddedPersonRgba,
  computeLightingMatchGains,
  swapFaceRgba,
  trimCutoutBounds,
} from './everydayFixes';

function makeRgba(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

test('trimCutoutBounds finds a tight padded bounding box around a segmented subject', () => {
  const w = 100;
  const h = 100;
  const mask = new Float32Array(w * h);
  for (let y = 30; y < 70; y++) {
    for (let x = 40; x < 60; x++) {
      mask[y * w + x] = 1;
    }
  }
  const bounds = trimCutoutBounds(mask, w, h);
  assert.ok(bounds.x <= 40 && bounds.x >= 32);
  assert.ok(bounds.y <= 30 && bounds.y >= 22);
  assert.ok(bounds.width >= 20 && bounds.width <= 32);
  assert.ok(bounds.height >= 40 && bounds.height <= 52);
});

test('computeLightingMatchGains warms a cool cutout toward a warm main photo within safe clamps', () => {
  const main = makeRgba(40, 40, 170, 140, 100); // warm sunset light
  const subj = makeRgba(20, 20, 105, 135, 165); // cool shade light
  const mask = new Float32Array(20 * 20).fill(1);

  const gains = computeLightingMatchGains(main, 40, 40, subj, mask, 20, 20);
  assert.ok(gains.rGain > 1.05 && gains.rGain <= 1.28, `Unexpected rGain: ${gains.rGain}`);
  assert.ok(gains.bGain < 0.95 && gains.bGain >= 0.78, `Unexpected bGain: ${gains.bGain}`);
});

test('compositeAddedPersonRgba places subject, applies lighting match, softens edges, and adds soft shadow', () => {
  const base = makeRgba(64, 64, 180, 175, 165);
  const cut = makeRgba(24, 32, 70, 90, 140);
  const mask = new Float32Array(24 * 32);
  for (let y = 4; y < 28; y++) {
    for (let x = 4; x < 20; x++) {
      mask[y * 24 + x] = 1;
    }
  }

  // Edge softening lowers border alpha while preserving solid interior
  const softened = applyEdgeSofteningToMask(mask, 24, 32, 65);
  assert.ok(softened[16 * 24 + 12] > 0.95);
  assert.ok(softened[4 * 24 + 4] < 0.95);

  const plain = compositeAddedPersonRgba(base, 64, 64, cut, mask, 24, 32, {
    cx: 0.5,
    cy: 0.5,
    scale: 0.5,
    matchLighting: false,
    softenEdges: 25,
    softShadow: false,
  });

  const matchedAndShadowed = compositeAddedPersonRgba(base, 64, 64, cut, mask, 24, 32, {
    cx: 0.5,
    cy: 0.5,
    scale: 0.5,
    matchLighting: true,
    softenEdges: 25,
    softShadow: true,
  });

  // Center pixel is the added person; lighting match lifts & warms it toward the brighter base
  const centerIdx = (32 * 64 + 32) * 4;
  assert.ok(plain[centerIdx] < 100);
  assert.ok(matchedAndShadowed[centerIdx] > plain[centerIdx] + 15);

  // Just below & right of the cutout should be darkened by the soft shadow
  const shadowIdx = (46 * 64 + 36) * 4;
  assert.ok(
    matchedAndShadowed[shadowIdx] < plain[shadowIdx],
    `Expected shadow pixel (${matchedAndShadowed[shadowIdx]}) darker than unshadowed (${plain[shadowIdx]})`
  );

  // Far corner stays byte-for-byte identical
  assert.equal(matchedAndShadowed[0], 180);
  assert.equal(matchedAndShadowed[1], 175);
  assert.equal(matchedAndShadowed[2], 165);
});

test('swapFaceRgba aligns, scales, colour-matches, and feathered-blends donor face while leaving background untouched', () => {
  const main = makeRgba(64, 64, 150, 120, 100); // target scene
  const donor = makeRgba(80, 80, 110, 90, 75); // slightly darker donor photo

  // Draw bright "open eyes" feature in donor face center
  for (let y = 34; y <= 38; y++) {
    for (let x = 36; x <= 44; x++) {
      const idx = (y * 80 + x) * 4;
      donor[idx] = 220;
      donor[idx + 1] = 220;
      donor[idx + 2] = 220;
    }
  }

  const targetFace: FaceBox = { x: 0.25, y: 0.25, width: 0.5, height: 0.5, score: 0.95 };
  const donorFace: FaceBox = { x: 0.25, y: 0.25, width: 0.5, height: 0.5, score: 0.95 };

  const swapped = swapFaceRgba(main, 64, 64, targetFace, donor, 80, 80, donorFace);

  // Center of target face now shows the bright open-eyes feature
  const centerIdx = (30 * 64 + 32) * 4;
  assert.ok(swapped[centerIdx] > 195, `Expected donor eye detail transferred, got ${swapped[centerIdx]}`);

  // Cheek area colour-matched close to target skin tone (150, 120, 100) despite darker donor (110, 90, 75)
  const cheekIdx = (38 * 64 + 32) * 4;
  assert.ok(swapped[cheekIdx] > 130, `Expected donor skin warmed/brightened toward 150, got ${swapped[cheekIdx]}`);

  // Background corner outside face ellipse stays byte-for-byte identical
  assert.equal(swapped[0], 150);
  assert.equal(swapped[1], 120);
  assert.equal(swapped[2], 100);
});

test('applyTidyBrushStrokeRgba blends clean shirt texture over a dark strap streak and keeps untouched pixels identical', () => {
  const w = 48;
  const h = 48;
  const src = makeRgba(w, h, 210, 200, 190); // clean warm cream shirt

  // Paint a dark black bra strap across x = 24
  for (let y = 12; y <= 36; y++) {
    for (let x = 23; x <= 25; x++) {
      const idx = (y * w + x) * 4;
      src[idx] = 20;
      src[idx + 1] = 20;
      src[idx + 2] = 25;
    }
  }

  const tidied = applyTidyBrushStrokeRgba(src, w, h, {
    sample: { x: 0.25, y: 0.5 }, // clean shirt area on the left
    points: [
      { x: 0.5, y: 0.45 },
      { x: 0.5, y: 0.55 },
    ],
    radius: 0.08,
  });

  // Strap pixel at center (24, 24) should now match the clean cream shirt closely
  const strapIdx = (24 * w + 24) * 4;
  assert.ok(tidied[strapIdx] > 180, `Expected strap covered cleanly, got R=${tidied[strapIdx]}`);
  assert.ok(tidied[strapIdx + 1] > 170);

  // Untouched top-left corner remains byte-for-byte identical
  assert.equal(tidied[0], 210);
  assert.equal(tidied[1], 200);
  assert.equal(tidied[2], 190);
});
