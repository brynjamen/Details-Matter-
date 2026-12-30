import test from 'node:test';
import assert from 'node:assert/strict';
import { analysePhoto, computeAutoEnhance, computeHistogram } from './analyse';
import {
  buildCurveLUT,
  computeStraightenScale,
  hslToRgb,
  injectJpegDpi,
  injectPngDpi,
  rgbToHsl,
} from './math';
import { processPixels } from './pipeline';
import { createDefaultSettings, hasNonDefaultEdits } from './types';
import { computeFeatherWeight, getModelUrl, planTiles } from '../ai/config';

function makeSolidRgba(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf;
}

test('analysePhoto detects dark photos and writes a jargon-free friendly suggestion', () => {
  const darkBuf = makeSolidRgba(64, 64, 38, 42, 48);
  const analysis = analysePhoto(darkBuf, 64, 64);

  assert.equal(analysis.primaryIssue, 'dark');
  assert.ok(analysis.meanLuma < 0.35);
  assert.match(analysis.friendlySuggestion, /dark|brighten/i);
  // Zero technical jargon check
  assert.doesNotMatch(
    analysis.friendlySuggestion,
    /WebGPU|WASM|ONNX|DPI|Exposure|Histogram|2×|4×/i
  );
});

test('analysePhoto ignores black bars (<15) and white borders (>245) when computing brightness', () => {
  // 50% pure black screenshot bars (0,0,0), 25% pure white border (255,255,255), 25% well-lit photo (140,140,140)
  const w = 64;
  const h = 64;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const v = y < 32 ? 0 : y < 48 ? 255 : 140;
      buf[idx] = v;
      buf[idx + 1] = v;
      buf[idx + 2] = v;
      buf[idx + 3] = 255;
    }
  }
  const analysis = analysePhoto(buf, w, h);
  assert.ok(
    Math.abs(analysis.meanLuma255 - 140) < 2,
    `Expected ignored-border meanLuma255 ~140, got ${analysis.meanLuma255}`
  );
  // Should NOT falsely classify as dark because black screenshot bars were skipped
  assert.notEqual(analysis.primaryIssue, 'dark');
});

test('analysePhoto computes direction-safe dampened & clamped white balance from near-neutral midtones only', () => {
  // Warm/yellow near-neutral midtones (R=160, G=140, B=120 -> spread=40 < 45, luma~143)
  // mixed with highly saturated cyan blocks (R=10, G=200, B=220 -> spread=210 >= 45, must be ignored)
  const w = 40;
  const h = 40;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x < 20) {
        buf[idx] = 160;
        buf[idx + 1] = 140;
        buf[idx + 2] = 120;
      } else {
        buf[idx] = 10;
        buf[idx + 1] = 200;
        buf[idx + 2] = 220;
      }
      buf[idx + 3] = 255;
    }
  }

  const analysis = analysePhoto(buf, w, h);
  // Yellow photo: rGain MUST be < 1.0 (reduces Red) and bGain MUST be > 1.0 (boosts Blue)
  assert.ok(analysis.wbRGain < 1.0 && analysis.wbRGain >= 0.88, `Bad rGain: ${analysis.wbRGain}`);
  assert.ok(analysis.wbBGain > 1.0 && analysis.wbBGain <= 1.12, `Bad bGain: ${analysis.wbBGain}`);

  // Verify yellow pixel actually becomes LESS yellow (Red drops, Blue rises) after auto-enhance
  const enhanced = computeAutoEnhance(createDefaultSettings(), analysis, 100);
  const out = processPixels(buf, w, h, enhanced);
  assert.ok(out[0] < 160, `Expected Red to decrease on yellow photo: 160 -> ${out[0]}`);
  assert.ok(out[2] > 120, `Expected Blue to increase on yellow photo: 120 -> ${out[2]}`);
});

test('computeAutoEnhance uses highlight-protected shadow lift (<=0.22), never stacks, and blends smoothly via Strength', () => {
  // Dark scene (meanLuma255 ~52) with a bright face highlight patch (225, 220, 215)
  const w = 32;
  const h = 32;
  const buf = makeSolidRgba(w, h, 48, 52, 58);
  // Bright highlight patch in top-left corner (4 pixels)
  for (let i = 0; i < 4; i++) {
    buf[i * 4] = 225;
    buf[i * 4 + 1] = 220;
    buf[i * 4 + 2] = 215;
  }

  const analysis = analysePhoto(buf, w, h);
  const base = createDefaultSettings();
  const enhanced50 = computeAutoEnhance(base, analysis); // default 50% Natural
  const enhancedAgain = computeAutoEnhance(enhanced50, analysis); // must NEVER stack!

  assert.equal(enhanced50.autoEnhanced, true);
  assert.equal(enhanced50.autoEnhanceStrength, 50);
  assert.equal(enhanced50.exposure, 0); // no flat linear exposure
  assert.equal(enhanced50.saturation, 0); // never raw saturation
  assert.ok(enhanced50.autoEnhanceProfile !== null);
  assert.ok(enhanced50.autoEnhanceProfile!.shadowLift > 0 && enhanced50.autoEnhanceProfile!.shadowLift <= 0.22);
  assert.ok(enhanced50.autoEnhanceProfile!.sCurveContrast <= 0.08);
  assert.ok(enhanced50.autoEnhanceProfile!.vibranceBoost <= 0.08);
  assert.deepEqual(enhancedAgain.autoEnhanceProfile, enhanced50.autoEnhanceProfile);
  assert.equal(hasNonDefaultEdits(enhanced50), true);

  // Strength 0% = byte-identical original
  const out0 = processPixels(buf, w, h, { ...enhanced50, autoEnhanceStrength: 0 });
  const darkIdx = (16 * w + 16) * 4;
  assert.equal(out0[darkIdx], 48);
  assert.equal(out0[darkIdx + 1], 52);
  assert.equal(out0[darkIdx + 2], 58);

  // Strength 50% vs 100%: smoothly lifts dark pixels while protecting bright face highlights (no clipping to 255)
  const out50 = processPixels(buf, w, h, enhanced50);
  const out100 = processPixels(buf, w, h, { ...enhanced50, autoEnhanceStrength: 100 });
  assert.ok(out50[darkIdx + 1] > 52, `Expected 50% lift on dark pixel: 52 -> ${out50[darkIdx + 1]}`);
  assert.ok(out100[darkIdx + 1] > out50[darkIdx + 1], `Expected 100% > 50%: ${out50[darkIdx + 1]} -> ${out100[darkIdx + 1]}`);
  // Highlight face pixel at (225, 220, 215) must stay highlight-safe (never blown out near 255),
  // and dark shadow lift must vastly outweigh highlight movement.
  assert.ok(out100[0] <= 240, `Expected unclipped red highlight on 225, got ${out100[0]}`);
  assert.ok(out100[1] <= 228, `Expected highlight protection on green 220, got ${out100[1]}`);
  assert.ok(
    out100[darkIdx + 1] - 52 > (out100[1] - 220) * 4,
    `Expected shadows (${52} -> ${out100[darkIdx + 1]}) to lift much more than highlights (220 -> ${out100[1]})`
  );
});

test('buildCurveLUT preserves identity and monotone S-curve bounds', () => {
  const idLut = buildCurveLUT([
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ]);
  assert.ok(Math.abs(idLut[0] - 0) < 1e-4);
  assert.ok(Math.abs(idLut[128] - 128 / 255) < 0.01);
  assert.ok(Math.abs(idLut[255] - 1) < 1e-4);

  const lifted = buildCurveLUT([
    { x: 0, y: 0 },
    { x: 0.5, y: 0.7 },
    { x: 1, y: 1 },
  ]);
  assert.ok(lifted[128] > 0.65 && lifted[128] < 0.75);
  for (let i = 1; i < 256; i++) {
    assert.ok(lifted[i] >= lifted[i - 1] - 1e-5, 'Monotone curve should not decrease');
  }
});

test('RGB <-> HSL roundtrip stays accurate', () => {
  const samples: [number, number, number][] = [
    [0.85, 0.25, 0.2],
    [0.15, 0.65, 0.35],
    [0.2, 0.45, 0.9],
  ];
  for (const [r, g, b] of samples) {
    const [h, s, l] = rgbToHsl(r, g, b);
    const [rr, gg, bb] = hslToRgb(h, s, l);
    assert.ok(Math.abs(rr - r) < 0.005);
    assert.ok(Math.abs(gg - g) < 0.005);
    assert.ok(Math.abs(bb - b) < 0.005);
  }
});

test('processPixels with halo-safe sharpening does not overshoot wildly on hard edges', () => {
  const w = 16;
  const h = 16;
  const edge = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = x < 8 ? 30 : 220;
      const i = (y * w + x) * 4;
      edge[i] = v;
      edge[i + 1] = v;
      edge[i + 2] = v;
      edge[i + 3] = 255;
    }
  }
  const settings = createDefaultSettings();
  settings.sharpen = 100;
  const out = processPixels(edge, w, h, settings);

  // Pixel just inside the bright edge should remain crisp without severe white halo
  const brightEdgeIdx = (8 * w + 8) * 4;
  assert.ok(out[brightEdgeIdx] >= 220 && out[brightEdgeIdx] <= 245);
});

test('DPI metadata injection writes exact JFIF and PNG pHYs chunks', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x02]);
  const withDpi = injectJpegDpi(fakeJpeg, 300);
  assert.equal(withDpi[2], 0xff);
  assert.equal(withDpi[3], 0xe0);
  assert.equal(withDpi[13], 1); // inches
  const xDpi = (withDpi[14] << 8) | withDpi[15];
  assert.equal(xDpi, 300);

  // Minimal PNG header (8 sig + 25 IHDR = 33 bytes)
  const fakePng = new Uint8Array(40);
  fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const pngWithDpi = injectPngDpi(fakePng, 300);
  assert.equal(pngWithDpi.length, fakePng.length + 21);
  // Check 'pHYs' tag at byte 37..40
  assert.equal(String.fromCharCode(...pngWithDpi.subarray(37, 41)), 'pHYs');
});

test('planTiles covers full dimensions with overlapping internal seams and clean feather weights', () => {
  const tiles = planTiles(400, 300, 128, 16);
  assert.ok(tiles.length >= 9);

  // Every pixel must be covered by at least one tile
  const covered = new Uint8Array(400 * 300);
  for (const t of tiles) {
    for (let y = t.y; y < t.y + t.h; y++) {
      for (let x = t.x; x < t.x + t.w; x++) {
        covered[y * 400 + x]++;
      }
    }
  }
  for (let i = 0; i < covered.length; i++) {
    assert.ok(covered[i] >= 1, `Uncovered pixel at index ${i}`);
  }

  // Outer edges get weight 1.0, internal seam edge starts low and ramps up
  const outerW = computeFeatherWeight(0, 0, 256, 256, 32, {
    hasLeft: false,
    hasRight: true,
    hasTop: false,
    hasBottom: true,
  });
  const seamStartW = computeFeatherWeight(0, 100, 256, 256, 32, {
    hasLeft: true,
    hasRight: true,
    hasTop: false,
    hasBottom: false,
  });
  assert.equal(outerW, 1);
  assert.ok(seamStartW > 0 && seamStartW < 0.1);

  assert.equal(
    getModelUrl('span-2x'),
    'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/2x-spanx2-ch48.onnx'
  );
  assert.equal(
    getModelUrl('clear-reality-4x'),
    'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/4x-ClearRealityV1-fp32-opset17.onnx'
  );
});

test('computeHistogram and computeStraightenScale behave predictably', () => {
  const buf = makeSolidRgba(10, 10, 100, 150, 200);
  const hist = computeHistogram(buf);
  assert.equal(hist.r[100], 100);
  assert.equal(hist.g[150], 100);
  assert.equal(hist.b[200], 100);

  assert.equal(computeStraightenScale(1000, 800, 0), 1);
  assert.ok(computeStraightenScale(1000, 800, 10) > 1.1);
});
