import type { EditSettings } from './types';
import { clamp } from './math';

export type EnlargeGoalKind = 'messages' | 'frame' | 'poster';
export type BackgroundActionKind = 'open' | 'blur' | 'white' | 'transparent';

export type ParsedCommand =
  | {
      kind: 'adjust';
      patch: (settings: EditSettings) => EditSettings;
      summary: string;
    }
  | {
      kind: 'auto-enhance';
      summary: string;
    }
  | {
      kind: 'background';
      mode: BackgroundActionKind;
      summary: string;
    }
  | {
      kind: 'enlarge';
      goal: EnlargeGoalKind;
      summary: string;
    }
  | {
      kind: 'remove';
      summary: string;
    }
  | {
      kind: 'restore';
      summary: string;
    }
  | {
      kind: 'rotate';
      summary: string;
    }
  | {
      kind: 'crop';
      square?: boolean;
      summary: string;
    }
  | {
      kind: 'undo';
      summary: string;
    }
  | {
      kind: 'reset';
      summary: string;
    }
  | {
      kind: 'unknown';
      summary: string;
    };

export const EXAMPLE_COMMANDS = [
  'Make it brighter',
  'Blur the background',
  'Make it sharp for a big frame',
  'Fix yellow indoor light',
] as const;

/**
 * Deterministic, 100% local plain-English command parser (zero paid API calls).
 * Translates everyday photo requests into direct local adjustments or tools.
 */
export function parsePlainEnglishCommand(rawInput: string): ParsedCommand {
  const text = rawInput.trim().toLowerCase();
  if (!text) {
    return {
      kind: 'unknown',
      summary:
        'Type what you would like to change — for example, “Make it brighter” or “Blur the background”.',
    };
  }

  // Undo / start over
  if (/\b(undo|go back|take that back)\b/.test(text)) {
    return { kind: 'undo', summary: 'Undid your last change.' };
  }
  if (/\b(start over|reset everything|back to original|reset all)\b/.test(text)) {
    return { kind: 'reset', summary: 'Returned to your original photo.' };
  }

  // Background tools
  if (
    /\b(background|backdrop|behind)\b/.test(text) ||
    /\b(cut\s*-?\s*out|transparent|see-through|see through)\b/.test(text)
  ) {
    if (/\b(white|plain white|clean white)\b/.test(text)) {
      return {
        kind: 'background',
        mode: 'white',
        summary: 'Switched to a clean plain white background.',
      };
    }
    if (/\b(cut\s*-?\s*out|transparent|see-through|see through|remove the background|remove background)\b/.test(text)) {
      return {
        kind: 'background',
        mode: 'transparent',
        summary: 'Cut out the subject with a see-through background.',
      };
    }
    if (/\b(blur|soft|soften|fuzzy|out of focus|portrait)\b/.test(text)) {
      return {
        kind: 'background',
        mode: 'blur',
        summary: 'Softly blurred the background behind the subject.',
      };
    }
    return {
      kind: 'background',
      mode: 'open',
      summary: 'Opened the background tool so you can choose a new look.',
    };
  }

  // Restore old photo
  if (
    /\b(restore|old photo|old picture|faded|scratch|scratches|dust|vintage|damaged|rescue)\b/.test(
      text
    )
  ) {
    return {
      kind: 'restore',
      summary: 'Restored the photo — cleaned up grain, dust, and faded colours.',
    };
  }

  // Remove / erase something
  if (
    /\b(remove|erase|delete|take out|get rid of|rub out|clean up spot|blemish)\b/.test(
      text
    )
  ) {
    return {
      kind: 'remove',
      summary: 'Opened Remove something — rub over what you want gone, then tap Quick Erase.',
    };
  }

  // Enlarge / sharpen for print, frame, poster, or messages
  if (
    /\b(poster|wall print|huge print|giant)\b/.test(text)
  ) {
    return {
      kind: 'enlarge',
      goal: 'poster',
      summary: 'Making your photo bigger and clearer for a big poster.',
    };
  }
  if (
    /\b(big frame|frame|framed|print|enlarge|bigger|clearer)\b/.test(text) ||
    (/\b(sharp|sharper|crisp|crisper)\b/.test(text) && /\b(frame|print|big|large)\b/.test(text))
  ) {
    return {
      kind: 'enlarge',
      goal: 'frame',
      summary: 'Making your photo bigger and sharper for framing.',
    };
  }
  if (/\b(whatsapp|messages|texting|phone)\b/.test(text)) {
    return {
      kind: 'enlarge',
      goal: 'messages',
      summary: 'Making your photo clearer for sharing in messages.',
    };
  }

  // Yellow / orange / green indoor lighting colour fixes
  if (
    /\b(yellow|orange|warm cast|indoor light|tungsten|too warm)\b/.test(text)
  ) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        warmth: clamp(s.warmth - 32, -100, 100),
        tint: clamp(s.tint + 6, -100, 100),
      }),
      summary: 'Cooled down the yellow indoor lighting for more natural colours.',
    };
  }

  if (/\b(green light|fluorescent|too green|greenish)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        tint: clamp(s.tint + 28, -100, 100),
      }),
      summary: 'Balanced out the greenish indoor lighting.',
    };
  }

  if (/\b(too blue|cold|chilly|warmer|cosier|cozier|sunnier|golden)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        warmth: clamp(s.warmth + 26, -100, 100),
      }),
      summary: 'Warmed up the colours for a cosier, sunnier feel.',
    };
  }

  if (/\b(cooler|crisper light|less warm)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        warmth: clamp(s.warmth - 24, -100, 100),
      }),
      summary: 'Cooled the photo slightly for a fresher look.',
    };
  }

  // Brightness & shadows
  if (/\b(darker|darken|too bright|dim|dimmer|less bright|overexposed)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        exposure: clamp(Number((s.exposure - 0.4).toFixed(2)), -2, 2),
        highlights: clamp(s.highlights - 22, -100, 100),
      }),
      summary: 'Toned down the brightness slightly.',
    };
  }

  if (/\b(bright|brighter|brighten|lighten|lighter|too dark|shadows|see better)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        exposure: clamp(Number((s.exposure + 0.45).toFixed(2)), -2, 2),
        shadows: clamp(s.shadows + 24, -100, 100),
      }),
      summary: 'Made the photo brighter and lifted the shadows.',
    };
  }

  // Black & white
  if (/\b(black and white|black & white|b&w|monochrome|greyscale|grayscale)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        saturation: -100,
        contrast: clamp(s.contrast + 12, -100, 100),
      }),
      summary: 'Changed the photo to classic black and white.',
    };
  }

  // Colour richness / skies / grass
  if (/\b(bluer sky|blue sky|sky bluer|deeper sky)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        hsl: {
          ...s.hsl,
          blues: {
            ...s.hsl.blues,
            saturation: clamp(s.hsl.blues.saturation + 35, -100, 100),
            luminance: clamp(s.hsl.blues.luminance - 12, -100, 100),
          },
        },
      }),
      summary: 'Made the blue sky richer and deeper.',
    };
  }

  if (/\b(greener|green grass|leaves greener|garden greener)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        hsl: {
          ...s.hsl,
          greens: {
            ...s.hsl.greens,
            saturation: clamp(s.hsl.greens.saturation + 30, -100, 100),
          },
        },
      }),
      summary: 'Made the greens in your photo look fresher and livelier.',
    };
  }

  if (/\b(more colour|more color|vibrant|livelier|richer|pop|dull)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        vibrance: clamp(s.vibrance + 28, -100, 100),
        contrast: clamp(s.contrast + 10, -100, 100),
      }),
      summary: 'Boosted the colours so the photo looks livelier.',
    };
  }

  if (/\b(softer colour|softer color|less colour|less color|calm colours|muted)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        vibrance: clamp(s.vibrance - 26, -100, 100),
      }),
      summary: 'Softened the colours for a gentler look.',
    };
  }

  // Haze / fog / contrast / sharpness / grain
  if (/\b(haze|hazy|fog|foggy|misty|milky|washed out)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        dehaze: clamp(s.dehaze + 32, -50, 100),
        contrast: clamp(s.contrast + 12, -100, 100),
      }),
      summary: 'Cleared up the haze and brought back contrast.',
    };
  }

  if (/\b(contrast|punchier|deeper)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        contrast: clamp(s.contrast + 22, -100, 100),
      }),
      summary: 'Added a little more contrast between light and dark areas.',
    };
  }

  if (/\b(sharp|sharper|sharpen|crisp|crisper|blurry|out of focus|clear)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        sharpen: clamp(s.sharpen + 35, 0, 100),
        microClarity: clamp(s.microClarity + 24, 0, 100),
      }),
      summary: 'Sharpened the photo and brought out fine details.',
    };
  }

  if (/\b(grainy|noisy|speckled|smooth noise|smooth grain)\b/.test(text)) {
    return {
      kind: 'adjust',
      patch: (s) => ({
        ...s,
        denoise: clamp(s.denoise + 42, 0, 100),
      }),
      summary: 'Smoothed out the graininess while keeping edges neat.',
    };
  }

  // Rotate & crop
  if (/\b(rotate|turn sideways|turn upright|sideways|upside down|flip)\b/.test(text)) {
    return {
      kind: 'rotate',
      summary: 'Turned your photo.',
    };
  }

  if (/\b(crop|trim|square|straighten|level|horizon)\b/.test(text)) {
    const wantsSquare = /\bsquare\b/.test(text);
    return {
      kind: 'crop',
      square: wantsSquare,
      summary: wantsSquare
        ? 'Cropped your photo into a neat square.'
        : 'Opened Crop or straighten so you can trim or level the edges.',
    };
  }

  // Generic "make it look better / fix it"
  if (/\b(better|fix|improve|enhance|polish|nice|nicer|best)\b/.test(text)) {
    return {
      kind: 'auto-enhance',
      summary: 'Brightened, balanced the colours, and cleared up dullness.',
    };
  }

  return {
    kind: 'unknown',
    summary:
      'I was not sure what to change — try “Make it brighter”, “Blur the background”, or “Fix yellow indoor light”.',
  };
}
