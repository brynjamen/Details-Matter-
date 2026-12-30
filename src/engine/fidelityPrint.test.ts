import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blendFaceRegionsRgba,
  computeEllipticalFaceWeight,
  type FaceBox,
} from '../ai/faceLock';
import {
  applyTruthBrushRgba,
  clearTruthStrokes,
  createEmptyTruthHistory,
  MAX_TRUTH_UNDO_STEPS,
  pushTruthStroke,
  rasterizeTruthMask,
  undoTruthStroke,
} from './truthBrush';
import { computePosterCropRect, computePosterVerdict } from './printLab';
import { processPixels } from './pipeline';
import { createDefaultSettings } from './types';

function makeSolid(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf;
}

test('Face Protection feathered elliptical mask blends smoothly at 65% and respects boundaries', () => {
  const box: FaceBox = { x: 0.25, y: 0.25, width: 0.5, height: 0.5, score: 0.92 };
  // Center is full weight
  assert.equal(computeEllipticalFaceWeight(0.5, 0.5, box), 1);
  // Far outside is zero weight
  assert.equal(computeEllipticalFaceWeight(0.02, 0.02, box), 0);
  // Edge ring feathers smoothly between 0 and 1
  const edgeW = computeEllipticalFaceWeight(0.71, 0.5, box);
  assert.ok(edgeW > 0.05 && edgeW < 0.95, `Expected feathered weight, got ${edgeW}`);

  const upscaled = makeSolid(20, 20, 200, 200, 200);
  const original = makeSolid(20, 20, 100, 100, 100);
  const blended = blendFaceRegionsRgba(upscaled, original, 20, 20, [box], 65);

  // Center pixel (10, 10): 200 * 0.35 + 100 * 0.65 = 135
  const centerIdx = (10 * 20 + 10) * 4;
  assert.equal(blended[centerIdx], 135);
  // Corner pixel (0, 0): untouched upscaled (200)
  assert.equal(blended[0], 200);
});

test('Truth Brush supports 15-step undo, clear, and exact restoration masking', () => {
  let hist = createEmptyTruthHistory();
  for (let i = 0; i < 20; i++) {
    hist = pushTruthStroke(hist, {
      points: [{ x: 0.1 + i * 0.02, y: 0.5 }],
      radius: 0.05,
      softness: 0.5,
    });
  }
  assert.equal(hist.strokes.length, 20);
  assert.equal(hist.undoStack.length, MAX_TRUTH_UNDO_STEPS);

  hist = undoTruthStroke(hist);
  assert.equal(hist.strokes.length, 19);
  assert.equal(hist.undoStack.length, MAX_TRUTH_UNDO_STEPS - 1);

  hist = clearTruthStrokes(hist);
  assert.equal(hist.strokes.length, 0);
  // Undoing a Clear restores the 19 strokes cleanly
  hist = undoTruthStroke(hist);
  assert.equal(hist.strokes.length, 19);

  // Mask rasterization & RGBA restoration
  const mask = rasterizeTruthMask(
    [{ points: [{ x: 0.5, y: 0.5 }], radius: 0.2, softness: 0.5 }],
    20,
    20
  );
  assert.equal(mask[10 * 20 + 10], 1);
  assert.equal(mask[0], 0);

  const upscaled = makeSolid(20, 20, 220, 180, 140);
  const original = makeSolid(20, 20, 60, 70, 80);
  const restored = applyTruthBrushRgba(upscaled, original, mask);
  const cIdx = (10 * 20 + 10) * 4;
  assert.equal(restored[cIdx], 60);
  assert.equal(restored[cIdx + 1], 70);
  assert.equal(restored[cIdx + 2], 80);
  assert.equal(restored[0], 220);
});

test('Print Lab computes exact DPI verdict tiers (Gallery-Grade, Poster-Ready, Acceptable, Too Low)', () => {
  // A3 landscape is 16.54 x 11.69 inches
  const gallery = computePosterVerdict(4200, 3000, 'a3');
  assert.equal(gallery.label, 'Gallery-Grade');
  assert.ok(gallery.effectiveDpi >= 240);

  const posterReady = computePosterVerdict(3000, 2100, 'a3');
  assert.equal(posterReady.label, 'Poster-Ready');
  assert.ok(posterReady.effectiveDpi >= 150 && posterReady.effectiveDpi < 240);

  // 24x36 landscape is 36 x 24 inches -> 4200 / 36 = 117 DPI -> Acceptable
  const acceptable = computePosterVerdict(4200, 2900, '24x36');
  assert.equal(acceptable.label, 'Acceptable');
  assert.ok(acceptable.effectiveDpi >= 110 && acceptable.effectiveDpi < 150);

  // Small 1200x840 image on A1 (33.11 x 23.39 inches) -> 36 DPI -> Too Low
  const tooLow = computePosterVerdict(1200, 840, 'a1');
  assert.equal(tooLow.label, 'Too Low');
  assert.ok(tooLow.effectiveDpi < 110);

  // Poster crop rect for wide 16:9 image into A3 (1.414) trims width symmetrically
  const crop = computePosterCropRect(1920, 1080, 'a3');
  assert.equal(crop.y, 0);
  assert.equal(crop.height, 1);
  assert.ok(crop.width < 0.85 && crop.width > 0.75);
  assert.ok(Math.abs(crop.x - (1 - crop.width) / 2) < 0.001);
});

test('processPixels applies Monochromatic Anti-Banding Print Grain with zero chroma shift and Halo-Safe Micro-Detail Clarity', () => {
  const flatGrey = makeSolid(24, 24, 128, 128, 128);
  const grainSettings = createDefaultSettings();
  grainSettings.printGrain = 2.0;
  const grained = processPixels(flatGrey, 24, 24, grainSettings);

  let nonZeroDiffCount = 0;
  for (let i = 0; i < grained.length; i += 4) {
    // Strictly monochromatic: R === G === B on a grey input
    assert.equal(grained[i], grained[i + 1]);
    assert.equal(grained[i + 1], grained[i + 2]);
    if (grained[i] !== 128) nonZeroDiffCount++;
  }
  assert.ok(nonZeroDiffCount > 50, 'Expected visible monochromatic anti-banding dither');

  // Halo-Safe Micro-Detail Clarity lifts subtle midtone contrast without extreme halo overshoot
  const w = 16;
  const h = 16;
  const stepImg = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = x < 8 ? 90 : 140;
      const i = (y * w + x) * 4;
      stepImg[i] = v;
      stepImg[i + 1] = v;
      stepImg[i + 2] = v;
      stepImg[i + 3] = 255;
    }
  }
  const claritySettings = createDefaultSettings();
  claritySettings.microClarity = 60;
  const clarified = processPixels(stepImg, w, h, claritySettings);
  const brightSide = clarified[(8 * w + 8) * 4];
  const darkSide = clarified[(8 * w + 7) * 4];
  assert.ok(brightSide >= 140 && brightSide <= 170);
  assert.ok(darkSide <= 90 && darkSide >= 60);
});
