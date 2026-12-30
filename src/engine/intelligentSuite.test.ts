import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBackgroundCompositeRgba,
  buildFallbackSubjectMask,
} from '../ai/backgroundSegmenter';
import {
  EXAMPLE_COMMANDS,
  parsePlainEnglishCommand,
} from './commandParser';
import {
  applyDustAndScratchCleanupRgba,
  computeRestoreOldPhotoSettings,
} from './photoRestore';
import {
  blendEraseResultWithFeatheredMask,
  inpaintMaskedRgba,
  MAGIC_FIX_ENDPOINT,
} from './smartErase';
import { createDefaultSettings, type PhotoAnalysis } from './types';

test('parsePlainEnglishCommand translates all example chips and everyday requests deterministically', () => {
  assert.equal(EXAMPLE_COMMANDS.length, 4);

  const bright = parsePlainEnglishCommand('Make it brighter');
  assert.equal(bright.kind, 'adjust');
  if (bright.kind === 'adjust') {
    const next = bright.patch(createDefaultSettings());
    assert.ok(next.exposure > 0.3);
    assert.ok(next.shadows > 0);
  }

  const blurBg = parsePlainEnglishCommand('Blur the background');
  assert.equal(blurBg.kind, 'background');
  if (blurBg.kind === 'background') {
    assert.equal(blurBg.mode, 'blur');
  }

  const sharpFrame = parsePlainEnglishCommand('Make it sharp for a big frame');
  assert.equal(sharpFrame.kind, 'enlarge');
  if (sharpFrame.kind === 'enlarge') {
    assert.equal(sharpFrame.goal, 'frame');
  }

  const yellow = parsePlainEnglishCommand('Fix yellow indoor light');
  assert.equal(yellow.kind, 'adjust');
  if (yellow.kind === 'adjust') {
    const next = yellow.patch(createDefaultSettings());
    assert.ok(next.warmth < -20);
  }

  assert.equal(parsePlainEnglishCommand('Restore my old faded photo').kind, 'restore');
  assert.equal(parsePlainEnglishCommand('Remove the trash bin').kind, 'remove');
  assert.equal(parsePlainEnglishCommand('Undo').kind, 'undo');
  assert.equal(parsePlainEnglishCommand('qwerty blorp zzz').kind, 'unknown');
});

test('inpaintMaskedRgba removes a dark spot and preserves untouched pixels byte-for-byte', () => {
  assert.equal(MAGIC_FIX_ENDPOINT, '/api/magic-fix');

  const w = 32;
  const h = 32;
  const src = new Uint8ClampedArray(w * h * 4);
  const mask = new Float32Array(w * h);

  // Clean sky-blue background (120, 170, 220) with a dark spot (10, 10, 10) in the center
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const idx = p * 4;
      const dist = Math.hypot(x - 16, y - 16);
      if (dist <= 3.5) {
        src[idx] = 10;
        src[idx + 1] = 10;
        src[idx + 2] = 10;
        src[idx + 3] = 255;
        mask[p] = 1.0;
      } else {
        src[idx] = 120;
        src[idx + 1] = 170;
        src[idx + 2] = 220;
        src[idx + 3] = 255;
        mask[p] = 0.0;
      }
    }
  }

  const result = inpaintMaskedRgba(src, mask, w, h);

  // Center spot should now match the clean blue sky closely
  const centerIdx = (16 * w + 16) * 4;
  assert.ok(Math.abs(result[centerIdx] - 120) < 12);
  assert.ok(Math.abs(result[centerIdx + 1] - 170) < 12);
  assert.ok(Math.abs(result[centerIdx + 2] - 220) < 12);

  // Untouched corner pixel must remain byte-for-byte identical
  assert.equal(result[0], 120);
  assert.equal(result[1], 170);
  assert.equal(result[2], 220);

  // Verify feathered blend helper keeps unmasked area identical even if cloud returns altered pixels
  const fakeCloud = new Uint8ClampedArray(src.length).fill(255);
  const protectedBlend = blendEraseResultWithFeatheredMask(src, fakeCloud, mask);
  assert.equal(protectedBlend[0], 120);
  assert.equal(protectedBlend[1], 170);
  assert.equal(protectedBlend[2], 220);
  assert.equal(protectedBlend[centerIdx], 255);
});

test('applyBackgroundCompositeRgba handles white, transparent cutout, blur, and custom background', () => {
  const w = 16;
  const h = 16;
  const src = new Uint8ClampedArray(w * h * 4);
  const mask = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const idx = p * 4;
      const isSubject = x >= 6 && x <= 9 && y >= 6 && y <= 9;
      src[idx] = isSubject ? 200 : 30;
      src[idx + 1] = isSubject ? 80 : 60;
      src[idx + 2] = isSubject ? 50 : 120;
      src[idx + 3] = 255;
      mask[p] = isSubject ? 1 : 0;
    }
  }

  const white = applyBackgroundCompositeRgba(src, w, h, mask, 'white');
  assert.equal(white[0], 255); // background pixel became white
  assert.equal(white[(7 * w + 7) * 4], 200); // subject kept original colour

  const cutout = applyBackgroundCompositeRgba(src, w, h, mask, 'transparent');
  assert.equal(cutout[3], 0); // background transparent
  assert.equal(cutout[(7 * w + 7) * 4 + 3], 255); // subject opaque

  const customBg = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    customBg[i * 4] = 40;
    customBg[i * 4 + 1] = 180;
    customBg[i * 4 + 2] = 90;
    customBg[i * 4 + 3] = 255;
  }
  const replaced = applyBackgroundCompositeRgba(src, w, h, mask, 'custom', {
    customBgRgba: customBg,
  });
  assert.equal(replaced[0], 40);
  assert.equal(replaced[1], 180);
  assert.equal(replaced[(7 * w + 7) * 4], 200);

  const blurred = applyBackgroundCompositeRgba(src, w, h, mask, 'blur', {
    blurStrength: 70,
  });
  assert.equal(blurred[(7 * w + 7) * 4], 200);

  const fallback = buildFallbackSubjectMask(src, w, h);
  assert.equal(fallback.length, w * h);
  assert.ok(fallback[8 * w + 8] > fallback[0]);
});

test('applyDustAndScratchCleanupRgba removes isolated white specks and computeRestoreOldPhotoSettings recovers faded photos', () => {
  const w = 12;
  const h = 12;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    src[i * 4] = 90;
    src[i * 4 + 1] = 95;
    src[i * 4 + 2] = 100;
    src[i * 4 + 3] = 255;
  }
  // Drop a bright white dust speck right in the middle
  const dustIdx = (6 * w + 6) * 4;
  src[dustIdx] = 255;
  src[dustIdx + 1] = 255;
  src[dustIdx + 2] = 255;

  const cleaned = applyDustAndScratchCleanupRgba(src, w, h, 24);
  assert.equal(cleaned[dustIdx], 90);
  assert.equal(cleaned[dustIdx + 1], 95);
  assert.equal(cleaned[dustIdx + 2], 100);

  const fadedAnalysis: PhotoAnalysis = {
    meanLuma: 0.34,
    meanLuma255: 87,
    contrastSpread: 0.42,
    shadowClipRatio: 0.05,
    highlightClipRatio: 0.01,
    meanSaturation: 0.14,
    colorCastWarmth: 0.16,
    colorCastTint: 0.01,
    wbRGain: 0.94,
    wbBGain: 1.08,
    neutralMidtoneCount: 500,
    hazeScore: 0.38,
    width: 1000,
    height: 800,
    isLowResolution: false,
    primaryIssue: 'hazy',
    friendlySuggestion: 'Looks a bit faded.',
    suggestedAction: 'enhance',
  };
  const restored = computeRestoreOldPhotoSettings(createDefaultSettings(), fadedAnalysis);
  assert.ok(restored.denoise >= 50);
  assert.ok(restored.contrast > 10);
  assert.ok(restored.warmth < 0);
  assert.ok(restored.vibrance > 15);
  assert.equal(restored.faceBlend, 65);
});
