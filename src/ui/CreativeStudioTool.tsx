import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Frame,
  ImagePlus,
  LayoutGrid,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import type * as FabricNS from 'fabric';
import {
  computeCollageSlots,
  type CollageLayoutId,
} from '../engine/batchAndExport';
import { PhotoSavedCelebration, RainbowTopStrip } from './CommunitySignpost';

export interface CreativeStudioToolProps {
  baseCanvas: HTMLCanvasElement;
  canUndo: boolean;
  actionFeedback: string | null;
  savedConfirmation: string | null;
  onApplyCreativeCanvas: (resultCanvas: HTMLCanvasElement, feedback: string) => void;
  onUndo: () => void;
  onSavePhoto: (overrideCanvas?: HTMLCanvasElement) => Promise<void>;
  onBack: () => void;
}

type StudioTab = 'words' | 'collage' | 'frame';
type FrameStyleId = 'none' | 'classic-white' | 'warm-cream' | 'keepsake' | 'dark-gallery';

interface LayerSummary {
  id: string;
  label: string;
  kind: 'text' | 'frame' | 'photo';
  index: number;
}

const FONT_STYLES = [
  { id: 'serif', label: 'Warm Serif', family: 'Fraunces, Georgia, serif', weight: '600' },
  {
    id: 'clean',
    label: 'Clean Modern',
    family: '"Plus Jakarta Sans", system-ui, sans-serif',
    weight: '600',
  },
  {
    id: 'bold',
    label: 'Bold Headline',
    family: '"Plus Jakarta Sans", system-ui, sans-serif',
    weight: '700',
  },
] as const;

const TEXT_COLOURS = [
  { label: 'Crisp White', hex: '#FFFFFF' },
  { label: 'Deep Ink', hex: '#1A1918' },
  { label: 'Forest Green', hex: '#1F5C44' },
  { label: 'Warm Gold', hex: '#E6B33E' },
  { label: 'Soft Cream', hex: '#F7F2E7' },
  { label: 'Berry Red', hex: '#B83333' },
] as const;

const FRAME_STYLES: Array<{
  id: FrameStyleId;
  label: string;
  desc: string;
  borderColour: string;
  bottomExtra?: number;
}> = [
  {
    id: 'none',
    label: 'No frame',
    desc: 'Keep the edges clean and open.',
    borderColour: 'transparent',
  },
  {
    id: 'classic-white',
    label: 'Classic white border',
    desc: 'Crisp bright print border all the way around.',
    borderColour: '#FFFFFF',
  },
  {
    id: 'warm-cream',
    label: 'Warm album border',
    desc: 'Soft cream mat that feels like a printed album.',
    borderColour: '#F4EFE4',
  },
  {
    id: 'keepsake',
    label: 'Keepsake snapshot',
    desc: 'Extra room at the bottom for a name or date.',
    borderColour: '#FFFFFF',
    bottomExtra: 0.12,
  },
  {
    id: 'dark-gallery',
    label: 'Dark gallery frame',
    desc: 'Deep charcoal border that makes bright colours pop.',
    borderColour: '#23211E',
  },
];

const COLLAGE_OPTIONS: Array<{
  id: CollageLayoutId;
  label: string;
  slots: number;
}> = [
  { id: '2-side', label: '2 photos (Side by side)', slots: 2 },
  { id: '2-stack', label: '2 photos (Top & bottom)', slots: 2 },
  { id: '3-feature', label: '3 photos (Big + 2)', slots: 3 },
  { id: '4-grid', label: '4 photos (Neat grid)', slots: 4 },
];

type TaggedFabricObject = FabricNS.FabricObject & {
  __dmId?: string;
  __dmKind?: 'base' | 'text' | 'frame' | 'photo';
  __dmLabel?: string;
};

function loadFileToImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not open that photo'));
    };
    img.src = url;
  });
}

function drawCoverImageCanvas(
  source: HTMLCanvasElement | HTMLImageElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  const sw = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const sh = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  const out = document.createElement('canvas');
  out.width = Math.max(2, Math.round(targetW));
  out.height = Math.max(2, Math.round(targetH));
  const ctx = out.getContext('2d');
  if (ctx) {
    const scale = Math.max(out.width / Math.max(1, sw), out.height / Math.max(1, sh));
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, (out.width - dw) / 2, (out.height - dh) / 2, dw, dh);
  }
  return out;
}

export const CreativeStudioTool: React.FC<CreativeStudioToolProps> = ({
  baseCanvas,
  canUndo,
  actionFeedback,
  savedConfirmation,
  onApplyCreativeCanvas,
  onUndo,
  onSavePhoto,
  onBack,
}) => {
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const fabricModRef = useRef<typeof FabricNS | null>(null);
  const fabricCanvasRef = useRef<FabricNS.Canvas | null>(null);
  const slotFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSlotIndexRef = useRef<number>(1);

  const [isLoadingStudio, setIsLoadingStudio] = useState(true);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>('words');
  const [isFineTuneOpen, setIsFineTuneOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [localStatus, setLocalStatus] = useState<string | null>(null);

  // Add Words controls
  const [wordDraft, setWordDraft] = useState('Summer Memories');
  const [selectedFontId, setSelectedFontId] = useState<(typeof FONT_STYLES)[number]['id']>('serif');
  const [selectedColour, setSelectedColour] = useState<string>('#FFFFFF');
  const [wordShadow, setWordShadow] = useState(true);

  // Collage controls
  const [collageLayout, setCollageLayout] = useState<CollageLayoutId | null>(null);
  const [collageImages, setCollageImages] = useState<Array<HTMLCanvasElement | HTMLImageElement | null>>([
    baseCanvas,
    null,
    null,
    null,
  ]);

  // Frame controls
  const [frameStyle, setFrameStyle] = useState<FrameStyleId>('none');

  // Layer ordering state for Fine-tune
  const [layers, setLayers] = useState<LayerSummary[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);

  // Stage display size matching main photo aspect ratio
  const stageSizeRef = useRef<{ width: number; height: number }>({ width: 720, height: 504 });

  const syncLayerList = useCallback(() => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;
    const objs = fc.getObjects() as TaggedFabricObject[];
    const list: LayerSummary[] = [];
    objs.forEach((obj, index) => {
      if (obj.__dmKind === 'base') return;
      const id = obj.__dmId || `layer-${index}`;
      const kind = obj.__dmKind || 'photo';
      let label = obj.__dmLabel || 'Item';
      if (kind === 'text' && 'text' in obj && typeof (obj as FabricNS.IText).text === 'string') {
        const snippet = ((obj as FabricNS.IText).text || '').trim().slice(0, 22);
        label = snippet ? `Words: “${snippet}”` : 'Words';
      }
      list.push({ id, label, kind, index });
    });
    // Show top-most layer first so Move up / Move down feels natural
    setLayers(list.reverse());
  }, []);

  // Rebuilds background base photo or collage + optional frame while keeping user's added Words on top
  const rebuildBaseAndFrame = useCallback(
    (
      nextCollage: CollageLayoutId | null,
      nextImages: Array<HTMLCanvasElement | HTMLImageElement | null>,
      nextFrame: FrameStyleId
    ) => {
      const fabric = fabricModRef.current;
      const fc = fabricCanvasRef.current;
      if (!fabric || !fc) return;

      const { width: stageW, height: stageH } = stageSizeRef.current;

      // Preserve any existing user text objects
      const existingTexts = (fc.getObjects() as TaggedFabricObject[]).filter(
        (o) => o.__dmKind === 'text'
      );

      // Remove old base/collage/frame objects
      const toRemove = (fc.getObjects() as TaggedFabricObject[]).filter(
        (o) => o.__dmKind !== 'text'
      );
      toRemove.forEach((o) => fc.remove(o));

      const frameMeta = FRAME_STYLES.find((f) => f.id === nextFrame) ?? FRAME_STYLES[0];
      const hasFrame = nextFrame !== 'none';
      const padSide = hasFrame ? Math.round(Math.min(stageW, stageH) * 0.055) : 0;
      const padBottom = hasFrame
        ? Math.round(
            Math.min(stageW, stageH) * (0.055 + (frameMeta.bottomExtra ?? 0))
          )
        : 0;

      // Background matte
      fc.backgroundColor = hasFrame ? frameMeta.borderColour : '#FAF9F6';

      const contentX = padSide;
      const contentY = padSide;
      const contentW = Math.max(40, stageW - padSide * 2);
      const contentH = Math.max(40, stageH - padSide - padBottom);

      if (!nextCollage) {
        // Single photo base
        const fitted = drawCoverImageCanvas(baseCanvas, contentW, contentH);
        const imgObj = new fabric.FabricImage(fitted, {
          left: contentX,
          top: contentY,
          originX: 'left',
          originY: 'top',
          selectable: false,
          evented: false,
        }) as TaggedFabricObject;
        imgObj.__dmId = 'base-photo';
        imgObj.__dmKind = 'base';
        imgObj.__dmLabel = 'Main photo';
        fc.add(imgObj);
      } else {
        // Collage backdrop + 2, 3, or 4 photo slots
        const backdrop = new fabric.Rect({
          left: contentX,
          top: contentY,
          originX: 'left',
          originY: 'top',
          width: contentW,
          height: contentH,
          fill: '#F7F4EC',
          selectable: false,
          evented: false,
        }) as TaggedFabricObject;
        backdrop.__dmId = 'collage-bg';
        backdrop.__dmKind = 'base';
        fc.add(backdrop);

        const slots = computeCollageSlots(nextCollage, contentW, contentH, 0.025);
        slots.forEach((slot, idx) => {
          const sourceImg = idx === 0 ? nextImages[0] ?? baseCanvas : nextImages[idx];
          if (sourceImg) {
            const tileCanvas = drawCoverImageCanvas(sourceImg, slot.width, slot.height);
            const tileObj = new fabric.FabricImage(tileCanvas, {
              left: contentX + slot.x,
              top: contentY + slot.y,
              originX: 'left',
              originY: 'top',
              selectable: false,
              evented: false,
            }) as TaggedFabricObject;
            tileObj.__dmId = `collage-slot-${idx}`;
            tileObj.__dmKind = 'photo';
            tileObj.__dmLabel = `Collage ${slot.label}`;
            fc.add(tileObj);
          } else {
            const placeholder = new fabric.Rect({
              left: contentX + slot.x,
              top: contentY + slot.y,
              originX: 'left',
              originY: 'top',
              width: slot.width,
              height: slot.height,
              rx: 10,
              ry: 10,
              fill: '#EAE5DA',
              stroke: '#C9C2B5',
              strokeDashArray: [8, 6],
              strokeWidth: 2,
              selectable: false,
              evented: false,
            }) as TaggedFabricObject;
            placeholder.__dmId = `collage-empty-${idx}`;
            placeholder.__dmKind = 'base';
            fc.add(placeholder);

            const hint = new fabric.IText(`Add ${slot.label}`, {
              left: contentX + slot.x + slot.width / 2,
              top: contentY + slot.y + slot.height / 2,
              originX: 'center',
              originY: 'center',
              fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
              fontSize: 18,
              fontWeight: '600',
              fill: '#57524A',
              selectable: false,
              evented: false,
            }) as TaggedFabricObject;
            hint.__dmId = `collage-hint-${idx}`;
            hint.__dmKind = 'base';
            fc.add(hint);
          }
        });
      }

      // Inner crisp frame hairline if frame is active
      if (hasFrame) {
        const innerLine = new fabric.Rect({
          left: contentX,
          top: contentY,
          originX: 'left',
          originY: 'top',
          width: contentW,
          height: contentH,
          fill: 'transparent',
          stroke: nextFrame === 'dark-gallery' ? 'rgba(255,255,255,0.22)' : 'rgba(26,25,24,0.12)',
          strokeWidth: 1.5,
          selectable: false,
          evented: false,
        }) as TaggedFabricObject;
        innerLine.__dmId = `frame-${nextFrame}`;
        innerLine.__dmKind = 'frame';
        innerLine.__dmLabel = frameMeta.label;
        fc.add(innerLine);
      }

      // Ensure user text layers stay cleanly on top
      existingTexts.forEach((t) => {
        fc.bringObjectToFront(t);
      });

      fc.renderAll();
      syncLayerList();
    },
    [baseCanvas, syncLayerList]
  );

  // Lazy-load Fabric v7 ONLY when this studio opens
  useEffect(() => {
    let cancelled = false;
    let instance: FabricNS.Canvas | null = null;

    async function bootFabric() {
      setIsLoadingStudio(true);
      setStudioError(null);
      try {
        const fabric = await import('fabric');
        if (cancelled || !canvasElRef.current) return;
        fabricModRef.current = fabric;

        const maxStage = 720;
        const aspect = baseCanvas.width / Math.max(1, baseCanvas.height);
        const stageW = aspect >= 1 ? maxStage : Math.round(maxStage * aspect);
        const stageH = aspect >= 1 ? Math.round(maxStage / aspect) : maxStage;
        stageSizeRef.current = { width: stageW, height: stageH };

        instance = new fabric.Canvas(canvasElRef.current, {
          width: stageW,
          height: stageH,
          preserveObjectStacking: true,
          selection: true,
        });
        fabricCanvasRef.current = instance;

        const handleSelection = () => {
          const active = instance?.getActiveObject() as TaggedFabricObject | undefined;
          setSelectedLayerId(active?.__dmId ?? null);
          syncLayerList();
        };
        instance.on('selection:created', handleSelection);
        instance.on('selection:updated', handleSelection);
        instance.on('selection:cleared', () => setSelectedLayerId(null));
        instance.on('object:modified', syncLayerList);
        instance.on('text:changed', syncLayerList);

        rebuildBaseAndFrame(null, [baseCanvas, null, null, null], 'none');
      } catch {
        if (!cancelled) {
          setStudioError('Could not load the creative canvas. Please try again.');
        }
      } finally {
        if (!cancelled) {
          setIsLoadingStudio(false);
        }
      }
    }

    void bootFabric();

    return () => {
      cancelled = true;
      fabricCanvasRef.current = null;
      if (instance) {
        void instance.dispose();
      }
    };
  }, [baseCanvas, rebuildBaseAndFrame, syncLayerList]);

  // Add readable styled text onto the Fabric canvas
  const handleAddWords = () => {
    const fabric = fabricModRef.current;
    const fc = fabricCanvasRef.current;
    if (!fabric || !fc) return;

    const textValue = wordDraft.trim() || 'Sweet Memories';
    const fontMeta = FONT_STYLES.find((f) => f.id === selectedFontId) ?? FONT_STYLES[0];
    const { width: stageW, height: stageH } = stageSizeRef.current;

    const textObj = new fabric.IText(textValue, {
      left: stageW * 0.5,
      top: stageH * 0.82,
      originX: 'center',
      originY: 'center',
      fontFamily: fontMeta.family,
      fontWeight: fontMeta.weight,
      fontSize: Math.max(28, Math.round(stageH * 0.085)),
      fill: selectedColour,
      textAlign: 'center',
      padding: 12,
      cornerColor: '#1F5C44',
      cornerStrokeColor: '#FFFFFF',
      borderColor: '#1F5C44',
      cornerSize: 12,
      transparentCorners: false,
      shadow: wordShadow
        ? new fabric.Shadow({
            color: 'rgba(18, 17, 15, 0.65)',
            blur: 10,
            offsetX: 0,
            offsetY: 3,
          })
        : undefined,
    }) as TaggedFabricObject;

    textObj.__dmId = `words-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    textObj.__dmKind = 'text';
    textObj.__dmLabel = `Words: “${textValue.slice(0, 22)}”`;

    fc.add(textObj);
    (textObj as unknown as FabricNS.IText).initDimensions();
    textObj.setCoords();
    fc.setActiveObject(textObj);
    fc.renderAll();
    if (document.fonts && 'ready' in document.fonts) {
      document.fonts.ready.then(() => {
        if (fabricCanvasRef.current === fc) {
          (textObj as unknown as FabricNS.IText).initDimensions();
          textObj.setCoords();
          fc.renderAll();
        }
      });
    }
    setSelectedLayerId(textObj.__dmId);
    syncLayerList();
    setLocalStatus('Added your words! Drag them anywhere or drag a corner to resize.');
  };

  // Update active selected text live when picking colour/style
  const updateSelectedTextStyle = (patch: {
    colour?: string;
    fontId?: (typeof FONT_STYLES)[number]['id'];
    shadow?: boolean;
  }) => {
    const fabric = fabricModRef.current;
    const fc = fabricCanvasRef.current;
    if (!fabric || !fc) return;
    const active = fc.getActiveObject() as TaggedFabricObject | undefined;
    if (!active || active.__dmKind !== 'text') return;
    const textObj = active as unknown as FabricNS.IText;

    if (patch.colour) {
      textObj.set('fill', patch.colour);
    }
    if (patch.fontId) {
      const fm = FONT_STYLES.find((f) => f.id === patch.fontId) ?? FONT_STYLES[0];
      textObj.set({ fontFamily: fm.family, fontWeight: fm.weight });
    }
    if (typeof patch.shadow === 'boolean') {
      textObj.set(
        'shadow',
        patch.shadow
          ? new fabric.Shadow({
              color: 'rgba(18, 17, 15, 0.65)',
              blur: 10,
              offsetX: 0,
              offsetY: 3,
            })
          : null
      );
    }
    fc.renderAll();
  };

  const handleSelectCollageLayout = (layout: CollageLayoutId | null) => {
    setCollageLayout(layout);
    rebuildBaseAndFrame(layout, collageImages, frameStyle);
    setLocalStatus(
      layout
        ? 'Switched to a collage layout — tap any photo slot button below to fill it.'
        : 'Returned to your single photo.'
    );
  };

  const handleSlotFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const slotIdx = pendingSlotIndexRef.current;
    try {
      const img = await loadFileToImage(file);
      const next = [...collageImages];
      next[slotIdx] = img;
      setCollageImages(next);
      const activeLayout = collageLayout ?? '2-side';
      if (!collageLayout) setCollageLayout(activeLayout);
      rebuildBaseAndFrame(activeLayout, next, frameStyle);
      setLocalStatus(`Placed Photo ${slotIdx + 1} into your collage.`);
    } catch {
      setLocalStatus('Could not open that file as a photo. Please try another.');
    }
  };

  const handleSelectFrame = (style: FrameStyleId) => {
    setFrameStyle(style);
    rebuildBaseAndFrame(collageLayout, collageImages, style);
    const label = FRAME_STYLES.find((f) => f.id === style)?.label ?? 'Frame';
    setLocalStatus(style === 'none' ? 'Removed the frame.' : `Added ${label.toLowerCase()}.`);
  };

  const handleReorderLayer = (layerId: string, direction: 'up' | 'down' | 'delete') => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;
    const obj = (fc.getObjects() as TaggedFabricObject[]).find((o) => o.__dmId === layerId);
    if (!obj) return;

    if (direction === 'delete') {
      if (obj.__dmKind === 'frame') {
        handleSelectFrame('none');
        return;
      }
      fc.remove(obj);
      fc.discardActiveObject();
      fc.renderAll();
      syncLayerList();
      setLocalStatus('Removed item.');
      return;
    }

    if (direction === 'up') {
      fc.bringObjectForward(obj);
    } else {
      // Never send below the base photo background
      const objs = fc.getObjects() as TaggedFabricObject[];
      const curIdx = objs.indexOf(obj);
      if (curIdx > 1) {
        fc.sendObjectBackwards(obj);
      }
    }
    fc.renderAll();
    syncLayerList();
  };

  // Flatten Fabric canvas cleanly at full resolution into an HTMLCanvasElement
  const flattenToFullResolutionCanvas = useCallback(async (): Promise<HTMLCanvasElement | null> => {
    const fc = fabricCanvasRef.current;
    if (!fc) return null;

    fc.discardActiveObject();
    fc.renderAll();

    const { width: stageW } = stageSizeRef.current;
    const targetFullW = Math.min(2400, Math.max(baseCanvas.width, stageW));
    const multiplier = Math.max(1, targetFullW / Math.max(1, stageW));

    const dataUrl = fc.toDataURL({
      format: 'png',
      multiplier,
    });

    return await new Promise<HTMLCanvasElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const out = document.createElement('canvas');
        out.width = img.naturalWidth || Math.round(stageW * multiplier);
        out.height = img.naturalHeight || Math.round(stageSizeRef.current.height * multiplier);
        const ctx = out.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          reject(new Error('Could not flatten image'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(out);
      };
      img.onerror = () => reject(new Error('Could not flatten creative canvas'));
      img.src = dataUrl;
    });
  }, [baseCanvas.width]);

  const handleApplyAndFinish = async () => {
    setIsSaving(true);
    try {
      const flattened = await flattenToFullResolutionCanvas();
      if (flattened) {
        onApplyCreativeCanvas(flattened, 'Applied your words, collage, and frame to your photo.');
        onBack();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDirectly = async () => {
    setIsSaving(true);
    try {
      const flattened = await flattenToFullResolutionCanvas();
      if (flattened) {
        onApplyCreativeCanvas(flattened, 'Applied your creative touches to your photo.');
        await onSavePhoto(flattened);
      } else {
        await onSavePhoto();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const activeCollageSlotCount =
    COLLAGE_OPTIONS.find((c) => c.id === collageLayout)?.slots ?? 0;

  return (
    <div
      className="min-h-screen bg-[var(--dm-bg)] text-[var(--dm-text)] flex flex-col"
      data-testid="focused-screen-creative"
    >
      <input
        ref={slotFileInputRef}
        data-testid="collage-slot-file-input"
        type="file"
        accept="image/*"
        onChange={handleSlotFileChange}
        className="hidden"
        aria-label="Choose a photo for your collage"
      />

      <header className="w-full border-b border-[var(--dm-border)] bg-[var(--dm-bg)] sticky top-0 z-30">
        <RainbowTopStrip />
        <div className="max-w-6xl mx-auto px-3.5 sm:px-8 h-14 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4">
          <button
            type="button"
            disabled={isSaving}
            onClick={onBack}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[44px] px-3 sm:px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm sm:text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
            <span>
              Back<span className="hidden sm:inline"> to all tools</span>
            </span>
          </button>

          <h1 className="font-serif text-base sm:text-2xl font-semibold text-[var(--dm-text)] truncate min-w-0 text-right">
            Add text or make a collage
          </h1>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
        {(localStatus || actionFeedback || studioError) && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-2xl border px-4 sm:px-5 py-3.5 ${
              studioError
                ? 'border-[#E5B8B8] dark:border-[#7A3535] bg-[#FCEEEE] dark:bg-[#311717] text-[#6E1F1F] dark:text-[#F8C2C2]'
                : 'border-[var(--dm-border)] bg-[var(--dm-surface-muted)] text-[var(--dm-text)]'
            }`}
          >
            <p className="text-base sm:text-lg font-medium leading-snug">
              {studioError || localStatus || actionFeedback}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
          {/* LEFT: Interactive creative canvas + Undo / Apply / Save */}
          <section className="lg:col-span-7 lg:sticky lg:top-24 space-y-4">
            <div className="relative rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-stage)] p-3 sm:p-4 flex items-center justify-center min-h-[260px] sm:min-h-[440px] overflow-hidden">
              <div className="relative max-w-full flex items-center justify-center [&_canvas]:max-w-full [&_canvas]:h-auto! [&_.canvas-container]:max-w-full [&_.canvas-container]:h-auto! rounded-xl overflow-hidden shadow-sm">
                <canvas
                  ref={canvasElRef}
                  data-testid="creative-studio-canvas"
                />
              </div>

              {isLoadingStudio && (
                <div
                  role="status"
                  className="absolute inset-0 bg-[var(--dm-bg)]/92 flex flex-col items-center justify-center p-6 text-center gap-4"
                >
                  <div className="w-full max-w-xs h-2 rounded-full bg-[var(--dm-border)] overflow-hidden">
                    <div className="h-full w-2/3 dm-rainbow-bar animate-pulse" />
                  </div>
                  <p className="font-serif text-xl font-semibold text-[var(--dm-text)]">
                    Opening your creative studio…
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-3">
              <button
                type="button"
                disabled={isLoadingStudio || isSaving}
                onClick={handleApplyAndFinish}
                className="sm:col-span-5 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border-2 border-[var(--dm-accent)] bg-[var(--dm-accent-tint)] text-base font-bold text-[var(--dm-accent-ink)] hover:bg-[var(--dm-accent-soft)] disabled:opacity-50 whitespace-nowrap"
              >
                <Check className="h-5 w-5" aria-hidden="true" />
                <span>Apply to photo</span>
              </button>

              <button
                type="button"
                disabled={!canUndo || isSaving}
                onClick={onUndo}
                className="sm:col-span-3 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45 whitespace-nowrap"
              >
                <Undo2 className="h-5 w-5" aria-hidden="true" />
                <span>Undo</span>
              </button>

              <button
                type="button"
                disabled={isLoadingStudio || isSaving}
                onClick={handleSaveDirectly}
                className="sm:col-span-4 inline-flex items-center justify-center gap-2 min-h-[52px] px-5 py-3 rounded-2xl bg-[var(--dm-accent)] text-white text-base font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="h-5 w-5" aria-hidden="true" />
                <span>{isSaving ? 'Saving…' : 'Save Photo'}</span>
              </button>
            </div>

            {savedConfirmation && (
              <PhotoSavedCelebration message={savedConfirmation} />
            )}
          </section>

          {/* RIGHT: 3 Big Friendly Buttons (Add Words, Make a Collage, Add a Frame) + Fine-tune */}
          <section className="lg:col-span-5 space-y-5">
            <div className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
              {/* 3 Big Clear Mode Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('words')}
                  className={`flex sm:flex-col items-center justify-center gap-2 min-h-[54px] sm:min-h-[58px] px-3 py-3 rounded-2xl border text-base font-bold transition-colors ${
                    activeTab === 'words'
                      ? 'bg-[var(--dm-accent)] text-white border-[var(--dm-accent)]'
                      : 'bg-[var(--dm-bg)] text-[var(--dm-text)] border-[var(--dm-border)] hover:border-[var(--dm-accent)]'
                  }`}
                >
                  <Type className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Add Words</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('collage')}
                  className={`flex sm:flex-col items-center justify-center gap-2 min-h-[54px] sm:min-h-[58px] px-3 py-3 rounded-2xl border text-base font-bold transition-colors ${
                    activeTab === 'collage'
                      ? 'bg-[var(--dm-accent)] text-white border-[var(--dm-accent)]'
                      : 'bg-[var(--dm-bg)] text-[var(--dm-text)] border-[var(--dm-border)] hover:border-[var(--dm-accent)]'
                  }`}
                >
                  <LayoutGrid className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Make a Collage</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('frame')}
                  className={`flex sm:flex-col items-center justify-center gap-2 min-h-[54px] sm:min-h-[58px] px-3 py-3 rounded-2xl border text-base font-bold transition-colors ${
                    activeTab === 'frame'
                      ? 'bg-[var(--dm-accent)] text-white border-[var(--dm-accent)]'
                      : 'bg-[var(--dm-bg)] text-[var(--dm-text)] border-[var(--dm-border)] hover:border-[var(--dm-accent)]'
                  }`}
                >
                  <Frame className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Add a Frame</span>
                </button>
              </div>

              {/* TAB 1: ADD WORDS */}
              {activeTab === 'words' && (
                <div className="space-y-4 pt-1">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="creative-words-input"
                      className="block text-base font-semibold text-[var(--dm-text)]"
                    >
                      What would you like it to say?
                    </label>
                    <input
                      id="creative-words-input"
                      type="text"
                      value={wordDraft}
                      onChange={(e) => setWordDraft(e.target.value)}
                      placeholder="e.g. Happy Birthday, Mum!"
                      className="w-full min-h-[50px] px-4 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] text-base text-[var(--dm-text)] placeholder:text-[var(--dm-text-subtle)] focus:bg-[var(--dm-surface)] focus:border-[var(--dm-accent)] focus:outline-none"
                    />
                  </div>

                  {/* Readable lettering style */}
                  <div className="space-y-2">
                    <p className="text-base font-semibold text-[var(--dm-text)]">
                      Lettering style
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {FONT_STYLES.map((style) => (
                        <button
                          key={style.id}
                          type="button"
                          onClick={() => {
                            setSelectedFontId(style.id);
                            updateSelectedTextStyle({ fontId: style.id });
                          }}
                          style={{ fontFamily: style.family }}
                          className={`min-h-[48px] px-2 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                            selectedFontId === style.id
                              ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                              : 'border-[var(--dm-border)] bg-[var(--dm-surface)] text-[var(--dm-text)] hover:border-[var(--dm-accent)]'
                          }`}
                        >
                          {style.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Readable text colours */}
                  <div className="space-y-2">
                    <p className="text-base font-semibold text-[var(--dm-text)]">
                      Word colour
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {TEXT_COLOURS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() => {
                            setSelectedColour(c.hex);
                            updateSelectedTextStyle({ colour: c.hex });
                          }}
                          className={`flex items-center gap-2 min-h-[48px] px-3 py-2 rounded-xl border text-sm font-semibold transition-colors ${
                            selectedColour === c.hex
                              ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                              : 'border-[var(--dm-border)] bg-[var(--dm-surface)] text-[var(--dm-text)] hover:border-[var(--dm-accent)]'
                          }`}
                        >
                          <span
                            className="h-5 w-5 rounded-full border border-black/20 shrink-0"
                            style={{ backgroundColor: c.hex }}
                            aria-hidden="true"
                          />
                          <span className="truncate">{c.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center gap-3 min-h-[48px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wordShadow}
                      onChange={(e) => {
                        setWordShadow(e.target.checked);
                        updateSelectedTextStyle({ shadow: e.target.checked });
                      }}
                      className="h-5 w-5 accent-[var(--dm-accent)] shrink-0"
                    />
                    <span className="text-base font-medium text-[var(--dm-text)]">
                      Soft shadow behind words (easier to read)
                    </span>
                  </label>

                  <button
                    type="button"
                    disabled={isLoadingStudio}
                    onClick={handleAddWords}
                    className="w-full inline-flex items-center justify-center gap-2 min-h-[56px] px-5 py-3 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50"
                  >
                    <Type className="h-5 w-5" aria-hidden="true" />
                    <span>Add words to photo</span>
                  </button>
                </div>
              )}

              {/* TAB 2: MAKE A COLLAGE */}
              {activeTab === 'collage' && (
                <div className="space-y-4 pt-1">
                  <p className="text-base text-[var(--dm-text-muted)] leading-snug">
                    Pick a 2, 3, or 4-photo layout, then tap any empty box below to add
                    more photos from your device.
                  </p>

                  <div className="grid grid-cols-1 gap-2.5">
                    {COLLAGE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isLoadingStudio}
                        onClick={() => handleSelectCollageLayout(opt.id)}
                        className={`w-full text-left min-h-[54px] px-4 py-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                          collageLayout === opt.id
                            ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                            : 'border-[var(--dm-border)] bg-[var(--dm-surface)] text-[var(--dm-text)] hover:border-[var(--dm-accent)]'
                        }`}
                      >
                        <span className="text-base font-bold">{opt.label}</span>
                        {collageLayout === opt.id && (
                          <Check className="h-5 w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
                        )}
                      </button>
                    ))}

                    {collageLayout && (
                      <button
                        type="button"
                        onClick={() => handleSelectCollageLayout(null)}
                        className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                      >
                        Back to single photo
                      </button>
                    )}
                  </div>

                  {collageLayout && activeCollageSlotCount > 1 && (
                    <div className="space-y-2.5 pt-3 border-t border-[var(--dm-border)]">
                      <p className="text-base font-semibold text-[var(--dm-text)]">
                        Fill your collage spaces
                      </p>
                      <div className="grid grid-cols-1 gap-2">
                        {Array.from({ length: activeCollageSlotCount - 1 }).map((_, i) => {
                          const slotIndex = i + 1;
                          const hasImg = Boolean(collageImages[slotIndex]);
                          return (
                            <button
                              key={`slot-btn-${slotIndex}`}
                              type="button"
                              onClick={() => {
                                pendingSlotIndexRef.current = slotIndex;
                                slotFileInputRef.current?.click();
                              }}
                              className={`w-full inline-flex items-center justify-between gap-3 min-h-[52px] px-4 py-2.5 rounded-xl border text-base font-semibold transition-colors ${
                                hasImg
                                  ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)] text-[var(--dm-accent-ink)]'
                                  : 'border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-[var(--dm-text)] hover:border-[var(--dm-accent)]'
                              }`}
                            >
                              <span className="inline-flex items-center gap-2">
                                <ImagePlus className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                                <span>
                                  {hasImg
                                    ? `Change Photo ${slotIndex + 1}`
                                    : `Choose Photo ${slotIndex + 1}`}
                                </span>
                              </span>
                              {hasImg && (
                                <span className="text-sm font-semibold text-[var(--dm-accent-ink)]">
                                  Added
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: ADD A FRAME */}
              {activeTab === 'frame' && (
                <div className="space-y-2.5 pt-1">
                  <p className="text-base text-[var(--dm-text-muted)] leading-snug pb-1">
                    Give your photo a neat printed border ready for sharing or framing.
                  </p>
                  {FRAME_STYLES.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      disabled={isLoadingStudio}
                      onClick={() => handleSelectFrame(style.id)}
                      className={`w-full text-left min-h-[60px] px-4 py-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                        frameStyle === style.id
                          ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-soft)]'
                          : 'border-[var(--dm-border)] bg-[var(--dm-surface)] hover:border-[var(--dm-accent)]'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block text-base font-bold text-[var(--dm-text)]">
                          {style.label}
                        </span>
                        <span className="block text-sm text-[var(--dm-text-muted)]">{style.desc}</span>
                      </span>
                      {frameStyle === style.id && (
                        <Check className="h-5 w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}

              {/* Quiet collapsible "Fine-tune" drawer for reordering layers */}
              <div className="pt-3 border-t border-[var(--dm-border)]">
                <button
                  type="button"
                  onClick={() => setIsFineTuneOpen((v) => !v)}
                  aria-expanded={isFineTuneOpen}
                  data-testid="creative-fine-tune-toggle"
                  className="inline-flex items-center gap-1.5 min-h-[44px] text-base font-semibold text-[var(--dm-accent-ink)] hover:opacity-80"
                >
                  <span>Fine-tune layers</span>
                  {isFineTuneOpen ? (
                    <ChevronUp className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-5 w-5" aria-hidden="true" />
                  )}
                </button>

                {isFineTuneOpen && (
                  <div className="pt-3 space-y-3" data-testid="creative-layers-panel">
                    <p className="text-sm text-[var(--dm-text-subtle)]">
                      Move words or borders in front of or behind each other.
                    </p>

                    {layers.length === 0 ? (
                      <p className="text-sm text-[var(--dm-text-subtle)] rounded-xl bg-[var(--dm-bg)] border border-[var(--dm-border)] px-4 py-3">
                        Add words, a collage, or a frame above to see your layers here.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {layers.map((layer) => (
                          <div
                            key={layer.id}
                            className={`rounded-xl border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                              selectedLayerId === layer.id
                                ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                                : 'border-[var(--dm-border)] bg-[var(--dm-bg)]'
                            }`}
                          >
                            <span className="text-sm font-semibold text-[var(--dm-text)] truncate min-w-0">
                              {layer.label}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleReorderLayer(layer.id, 'up')}
                                className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1 rounded-lg border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-xs font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                              >
                                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Forward</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReorderLayer(layer.id, 'down')}
                                className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1 rounded-lg border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-xs font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                              >
                                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Back</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReorderLayer(layer.id, 'delete')}
                                className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1 rounded-lg border border-[#E5B8B8] dark:border-[#7A3535] bg-[var(--dm-surface)] text-xs font-semibold text-[#8A2323] dark:text-[#F8C2C2] hover:bg-[#FCEEEE] dark:hover:bg-[#311717]"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Remove</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};

export default CreativeStudioTool;
