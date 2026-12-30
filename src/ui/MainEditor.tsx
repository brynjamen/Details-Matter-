import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Crop,
  Download,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  HelpCircle,
  History,
  ImagePlus,
  Images,
  Layers,
  LayoutGrid,
  MessageSquareText,
  Paintbrush,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  UserPlus,
  Wand2,
  ZoomIn,
  Eye,
} from 'lucide-react';
import type { BackgroundEditMode } from '../ai/backgroundSegmenter';
import type { FaceBox } from '../ai/faceLock';
import { clearModelCache } from '../ai/modelCache';
import type { UpscaleProgress } from '../ai/upscalerClient';
import { EXAMPLE_COMMANDS } from '../engine/commandParser';
import { computeOutputDimensions } from '../engine/pipeline';
import {
  computePosterCropRect,
  computePosterVerdict,
  type DpiVerdictTier,
  type PosterSizeId,
} from '../engine/printLab';
import {
  formatSavedDateLabel,
  type SavedPhotoSummary,
} from '../engine/storage';
import type { TruthStroke } from '../engine/truthBrush';
import type {
  CropRect,
  EditSettings,
  PhotoAnalysis,
  UpscaleRecord,
} from '../engine/types';
import { CanvasFidelityOverlay } from './CanvasFidelityOverlay';
import {
  AskHumanEditorCard,
  BrandWordmark,
  FACEBOOK_GROUP_URL,
  PhotoSavedCelebration,
  RainbowTopStrip,
  WelcomeCommunityCard,
} from './CommunitySignpost';
import { CropOverlay } from './CropOverlay';
import { DisplayPrefsControls } from './DisplayPrefsControls';
import type { FocusedToolId } from './FocusedToolView';
import { PWAInstallButton } from './PWAInstallControl';

export type EnlargeGoal = 'messages' | 'frame' | 'poster';

interface MainEditorProps {
  hasPhoto: boolean;
  photoName: string;
  baseDimensions: { width: number; height: number };
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  originalCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  previewDimensions: { width: number; height: number };
  analysis: PhotoAnalysis | null;
  actionFeedback: string | null;
  settings: EditSettings;
  canUndo: boolean;
  hasEdits: boolean;
  isShowingOriginal: boolean;
  compareBeforeAfter: boolean;
  isCropMode: boolean;
  isTruthBrushMode: boolean;
  brushRadius: number;
  truthStrokes: TruthStroke[];
  canUndoTruth: boolean;
  faceBoxes: FaceBox[];
  upscaleProgress: UpscaleProgress | null;
  upscaleRecord: UpscaleRecord | null;
  savedConfirmation: string | null;
  gentleMemoryMode: boolean;
  backgroundMode: BackgroundEditMode;
  hasRestoredPhoto: boolean;
  commandConfirmation: string | null;
  savedProjects: SavedPhotoSummary[];
  isSavingForLater: boolean;
  neverCropOnSave: boolean;
  isDark: boolean;
  isLargeText: boolean;
  onToggleDark: () => void;
  onToggleLargeText: () => void;
  onSelectFile: (file: File) => void;
  onLoadSamplePhoto: () => void;
  onMakeItLookBetter: () => void;
  onUpdateSettingsLive: (updater: (prev: EditSettings) => EditSettings) => void;
  onCommitSettings: (next: EditSettings, feedback?: string) => void;
  onRunEnlarge: (goal: EnlargeGoal) => void;
  onCancelUpscale: () => void;
  onToggleCropMode: (open: boolean) => void;
  onToggleTruthBrushMode: (open: boolean) => void;
  onChangeBrushRadius: (radius: number) => void;
  onCommitTruthStroke: (stroke: TruthStroke) => void;
  onUndoTruthStroke: () => void;
  onClearTruthStrokes: () => void;
  onUpdateCropLive: (crop: CropRect) => void;
  onCommitCrop: (crop: CropRect, feedback?: string) => void;
  onRotate90: () => void;
  onNudgeStraighten: (deltaDeg: number) => void;
  onResetCrop: () => void;
  onHoldOriginalStart: () => void;
  onHoldOriginalEnd: () => void;
  onToggleCompare: (enabled: boolean) => void;
  onUndo: () => void;
  onStartOver: () => void;
  onSavePhoto: () => Promise<void>;
  onSaveForLater: () => Promise<void>;
  onOpenSavedProject: (id: string) => Promise<void>;
  onDeleteSavedProject: (id: string) => Promise<void>;
  onToggleNeverCrop: (enabled: boolean) => void;
  onOpenBatchFix: () => void;
  onReturnHome: () => void;
  onOpenMoreTools: () => void;
  onToggleGentleMemoryMode: (enabled: boolean) => void;
  onOpenFocusedTool: (tool: FocusedToolId) => void;
  onRunPlainCommand: (text: string) => void;
}

const PRINT_SIZE_CHOICES: {
  id: Exclude<PosterSizeId, 'none'>;
  shortLabel: string;
  sizeNote: string;
}[] = [
  { id: 'a3', shortLabel: 'Small frame', sizeNote: 'About 12 × 16 inches' },
  { id: 'a2', shortLabel: 'Medium poster', sizeNote: 'About 16 × 23 inches' },
  { id: 'a1', shortLabel: 'Large poster', sizeNote: 'About 23 × 33 inches' },
  { id: '24x36', shortLabel: 'Giant poster', sizeNote: '24 × 36 inches' },
];

const CROP_SHAPE_CHOICES: { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'square', label: 'Square', ratio: 1 },
  { id: 'frame', label: 'Standard frame', ratio: 4 / 3 },
  { id: 'wide', label: 'Widescreen', ratio: 16 / 9 },
];

function getPlainPrintVerdict(tier: DpiVerdictTier): {
  headline: string;
  guidance: string;
  boxClass: string;
  dotClass: string;
} {
  switch (tier) {
    case 'gallery':
      return {
        headline: 'Crisp even up close',
        guidance: 'This photo has plenty of detail for framing and admiring up close.',
        boxClass: 'bg-[var(--dm-accent-soft)] border-[var(--dm-accent-border)] text-[var(--dm-accent-ink)]',
        dotClass: 'bg-[var(--dm-accent)]',
      };
    case 'poster-ready':
      return {
        headline: 'Great for a wall frame',
        guidance: 'Looks clear and sharp from normal viewing distance across a room.',
        boxClass: 'bg-[#EDF4FB] dark:bg-[#172638] border-[#BCD6EE] dark:border-[#2C4E73] text-[#1C3F60] dark:text-[#BFDDF8]',
        dotClass: 'bg-[#2B6CB0]',
      };
    case 'acceptable':
      return {
        headline: 'Good from a few steps back',
        guidance:
          'Fine for a wall print, or tap “For a big poster” above to make it even clearer.',
        boxClass: 'bg-[#FDF6E7] dark:bg-[#2F2512] border-[#E7CFA0] dark:border-[#6A5121] text-[#5C3F0D] dark:text-[#F6DCA2]',
        dotClass: 'bg-[#C4821A]',
      };
    case 'too-low':
      return {
        headline: 'Needs enlarging first',
        guidance:
          'Tap “For a big poster” above first so your print comes out sharp instead of soft.',
        boxClass: 'bg-[#FCEEEE] dark:bg-[#311717] border-[#E5B8B8] dark:border-[#7A3535] text-[#6E1F1F] dark:text-[#F8C2C2]',
        dotClass: 'bg-[#B93838]',
      };
  }
}

interface GentleSliderProps {
  id: string;
  label: string;
  helper: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  leftNote?: string;
  rightNote?: string;
  format?: (val: number) => string;
  onChange: (val: number) => void;
  onCommit: (val: number) => void;
  onReset?: () => void;
}

const GentleSlider: React.FC<GentleSliderProps> = ({
  id,
  label,
  helper,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  leftNote,
  rightNote,
  format,
  onChange,
  onCommit,
  onReset,
}) => {
  const isChanged = Math.abs(value - defaultValue) > 0.001;
  const display = format
    ? format(value)
    : `${value > 0 && min < 0 ? '+' : ''}${value}`;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-base font-semibold text-[var(--dm-text)]">
          {label}
        </label>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-sm font-semibold tabular-nums text-[var(--dm-text-muted)]">
            {display}
          </span>
          {isChanged && onReset && (
            <button
              type="button"
              onClick={onReset}
              className="text-sm font-medium text-[var(--dm-accent-ink)] underline underline-offset-2 hover:opacity-80"
            >
              Reset
            </button>
          )}
        </div>
      </div>
      <p className="text-sm text-[var(--dm-text-subtle)] leading-snug">{helper}</p>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
        className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
      />
      {(leftNote || rightNote) && (
        <div className="flex items-center justify-between text-sm text-[var(--dm-text-subtle)]">
          <span>{leftNote}</span>
          <span>{rightNote}</span>
        </div>
      )}
    </div>
  );
};

export const MainEditor: React.FC<MainEditorProps> = ({
  hasPhoto,
  photoName,
  baseDimensions,
  previewCanvasRef,
  originalCanvasRef,
  previewDimensions,
  analysis,
  actionFeedback,
  settings,
  canUndo,
  hasEdits,
  isShowingOriginal,
  compareBeforeAfter,
  isCropMode,
  isTruthBrushMode,
  brushRadius,
  truthStrokes,
  canUndoTruth,
  faceBoxes,
  upscaleProgress,
  upscaleRecord,
  savedConfirmation,
  gentleMemoryMode,
  backgroundMode,
  hasRestoredPhoto,
  commandConfirmation,
  savedProjects,
  isSavingForLater,
  neverCropOnSave,
  isDark,
  isLargeText,
  onToggleDark,
  onToggleLargeText,
  onSelectFile,
  onLoadSamplePhoto,
  onMakeItLookBetter,
  onUpdateSettingsLive,
  onCommitSettings,
  onRunEnlarge,
  onCancelUpscale,
  onToggleCropMode,
  onToggleTruthBrushMode,
  onChangeBrushRadius,
  onCommitTruthStroke,
  onUndoTruthStroke,
  onClearTruthStrokes,
  onUpdateCropLive,
  onCommitCrop,
  onRotate90,
  onNudgeStraighten,
  onResetCrop,
  onHoldOriginalStart,
  onHoldOriginalEnd,
  onToggleCompare,
  onUndo,
  onStartOver,
  onSavePhoto,
  onSaveForLater,
  onOpenSavedProject,
  onDeleteSavedProject,
  onToggleNeverCrop,
  onOpenBatchFix,
  onReturnHome,
  onOpenMoreTools,
  onToggleGentleMemoryMode,
  onOpenFocusedTool,
  onRunPlainCommand,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    startZoom: number;
    midX: number;
    midY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isEnlargeOpen, setIsEnlargeOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [commandInput, setCommandInput] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  // Quiet inline "Fine-tune" drawers inside each tool card
  const [openFineTune, setOpenFineTune] = useState<{
    better: boolean;
    enlarge: boolean;
    spot: boolean;
    crop: boolean;
  }>({
    better: false,
    enlarge: false,
    spot: false,
    crop: false,
  });

  // Gentle helper overlays inside Fine-tune
  const [showTouchedSpots, setShowTouchedSpots] = useState(false);
  const [showFaceFrames, setShowFaceFrames] = useState(false);
  const [selectedPrintSize, setSelectedPrintSize] = useState<PosterSizeId>('none');
  const [showFrameGuide, setShowFrameGuide] = useState(false);
  const [cropAspect, setCropAspect] = useState<number | null>(null);

  // Compare before & after curtain position (0..100%)
  const [splitPercent, setSplitPercent] = useState(50);

  // Quiet footer disclosure
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [cacheNote, setCacheNote] = useState<string | null>(null);

  const isBusy = upscaleProgress !== null;
  const pinchZoomAllowed =
    hasPhoto && !isCropMode && !isTruthBrushMode && !compareBeforeAfter && !isBusy;

  useEffect(() => {
    if (!pinchZoomAllowed) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      activePointersRef.current.clear();
      pinchStartRef.current = null;
      panStartRef.current = null;
    }
  }, [pinchZoomAllowed, photoName]);

  const clampPan = (x: number, y: number, currentZoom: number) => {
    const maxOffset = Math.max(0, (currentZoom - 1) * 240);
    return {
      x: Math.max(-maxOffset, Math.min(maxOffset, x)),
      y: Math.max(-maxOffset, Math.min(maxOffset, y)),
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pinchZoomAllowed) return;
    const pts = activePointersRef.current;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 2) {
      const [a, b] = Array.from(pts.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      pinchStartRef.current = {
        dist,
        startZoom: zoom,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        startPanX: pan.x,
        startPanY: pan.y,
      };
      panStartRef.current = null;
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (pts.size === 1 && zoom > 1.02) {
      panStartRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pinchZoomAllowed) return;
    const pts = activePointersRef.current;
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 2 && pinchStartRef.current) {
      const [a, b] = Array.from(pts.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const start = pinchStartRef.current;
      const nextZoom = Math.min(4, Math.max(1, start.startZoom * (dist / start.dist)));
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      setZoom(nextZoom);
      setPan(
        nextZoom <= 1.02
          ? { x: 0, y: 0 }
          : clampPan(
              start.startPanX + (midX - start.midX),
              start.startPanY + (midY - start.midY),
              nextZoom
            )
      );
    } else if (
      pts.size === 1 &&
      panStartRef.current &&
      panStartRef.current.pointerId === e.pointerId &&
      zoom > 1.02
    ) {
      const dx = e.clientX - panStartRef.current.startX;
      const dy = e.clientY - panStartRef.current.startY;
      setPan(
        clampPan(
          panStartRef.current.startPanX + dx,
          panStartRef.current.startPanY + dy,
          zoom
        )
      );
    }
  };

  const handleStagePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const pts = activePointersRef.current;
    pts.delete(e.pointerId);
    if (pts.size < 2) {
      pinchStartRef.current = null;
    }
    if (panStartRef.current?.pointerId === e.pointerId) {
      panStartRef.current = null;
    }
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!pinchZoomAllowed || (!e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.9;
    setZoom((prev) => {
      const next = Math.min(4, Math.max(1, prev * factor));
      if (next <= 1.02) {
        setPan({ x: 0, y: 0 });
        return 1;
      }
      setPan((p) => clampPan(p.x, p.y, next));
      return next;
    });
  };

  const outputDims = useMemo(() => {
    if (baseDimensions.width <= 0 || baseDimensions.height <= 0) {
      return { width: 0, height: 0 };
    }
    return computeOutputDimensions(
      baseDimensions.width,
      baseDimensions.height,
      settings.geometry
    );
  }, [baseDimensions, settings.geometry]);

  const printVerdict = useMemo(() => {
    if (
      selectedPrintSize === 'none' ||
      outputDims.width <= 0 ||
      outputDims.height <= 0
    ) {
      return null;
    }
    const raw = computePosterVerdict(
      outputDims.width,
      outputDims.height,
      selectedPrintSize
    );
    return {
      raw,
      plain: getPlainPrintVerdict(raw.tier),
      choice: PRINT_SIZE_CHOICES.find((c) => c.id === selectedPrintSize),
    };
  }, [selectedPrintSize, outputDims]);

  const frameGuideRect = useMemo(() => {
    if (
      !showFrameGuide ||
      selectedPrintSize === 'none' ||
      isCropMode ||
      previewDimensions.width <= 0 ||
      previewDimensions.height <= 0
    ) {
      return null;
    }
    return computePosterCropRect(
      previewDimensions.width,
      previewDimensions.height,
      selectedPrintSize
    );
  }, [showFrameGuide, selectedPrintSize, isCropMode, previewDimensions]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onSelectFile(file);
    }
  };

  const handleSaveClick = async () => {
    setIsSaving(true);
    try {
      await onSavePhoto();
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearSavedHelpers = async () => {
    await clearModelCache();
    setCacheNote('Cleared saved helper files from this device.');
  };

  const updateSplitFromPointer = (clientX: number) => {
    const el = splitContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.min(96, Math.max(4, ((clientX - rect.left) / rect.width) * 100));
    setSplitPercent(pct);
  };

  const handleFitPhotoToFrame = () => {
    if (selectedPrintSize === 'none' || baseDimensions.width <= 0 || baseDimensions.height <= 0) {
      return;
    }
    const crop = computePosterCropRect(
      baseDimensions.width,
      baseDimensions.height,
      selectedPrintSize
    );
    const label =
      PRINT_SIZE_CHOICES.find((c) => c.id === selectedPrintSize)?.shortLabel ??
      'frame';
    onCommitCrop(crop, `Fitted photo to ${label.toLowerCase()} shape.`);
    setShowFrameGuide(false);
  };

  const applyCropShapePreset = (ratio: number | null, label: string) => {
    setCropAspect(ratio);
    if (!ratio || baseDimensions.width <= 0 || baseDimensions.height <= 0) {
      return;
    }
    const imgAspect = baseDimensions.width / baseDimensions.height;
    let nextCrop: CropRect;
    if (imgAspect > ratio) {
      const w = ratio / imgAspect;
      nextCrop = { x: (1 - w) / 2, y: 0, width: w, height: 1 };
    } else {
      const h = imgAspect / ratio;
      nextCrop = { x: 0, y: (1 - h) / 2, width: 1, height: h };
    }
    onCommitCrop(nextCrop, `Set edges to ${label.toLowerCase()} shape.`);
  };

  const topMessage =
    actionFeedback ||
    analysis?.friendlySuggestion ||
    'Your photo is ready whenever you are.';

  const showFidelityOverlay =
    !isCropMode &&
    !isShowingOriginal &&
    !compareBeforeAfter &&
    (isTruthBrushMode ||
      showTouchedSpots ||
      (showFaceFrames && faceBoxes.length > 0) ||
      Boolean(frameGuideRect));

  const footerDisclosure = (
    <footer className="max-w-6xl mx-auto w-full px-4 sm:px-8 pt-5 pb-8">
      <div className="border-t border-[var(--dm-border)] pt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <button
            type="button"
            onClick={() => setIsHelpOpen((v) => !v)}
            aria-expanded={isHelpOpen}
            className="inline-flex items-center gap-2 min-h-[44px] px-1 text-sm sm:text-base font-medium text-[var(--dm-text-subtle)] hover:text-[var(--dm-text)] transition-colors"
          >
            <HelpCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Help &amp; device info</span>
            {isHelpOpen ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <PWAInstallButton variant="footer-link" />
        </div>

        <p className="text-sm text-[var(--dm-text-muted)] leading-relaxed px-1">
          Built with love for{' '}
          <a
            href={FACEBOOK_GROUP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[var(--dm-accent-ink)] underline underline-offset-4 hover:opacity-85"
          >
            FREE!! Photoshop Edits &amp; Requests
          </a>{' '}
          — Everyone is welcome.
        </p>

        {isHelpOpen && (
          <div className="mt-3 max-w-2xl rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-4 sm:p-5 space-y-4">
            <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
              Your photos stay completely private on this device. Nothing is ever sent
              to another computer, and there are no accounts, fees, or watermarks.
            </p>

            <label className="flex items-start gap-3 min-h-[44px] cursor-pointer">
              <input
                type="checkbox"
                checked={gentleMemoryMode}
                onChange={(e) => onToggleGentleMemoryMode(e.target.checked)}
                className="mt-1 h-5 w-5 accent-[#1F5C44] shrink-0"
              />
              <span>
                <span className="block text-base font-semibold text-[var(--dm-text)]">
                  Use gentler memory mode for older phones or tablets
                </span>
                <span className="block text-sm text-[var(--dm-text-subtle)]">
                  Takes a few seconds longer when enlarging, so older devices stay smooth.
                </span>
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleClearSavedHelpers}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] text-base font-medium text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors"
              >
                <span>Clear saved helper files</span>
              </button>
              {cacheNote && (
                <span className="text-sm font-medium text-[var(--dm-accent-ink)]">
                  {cacheNote}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </footer>
  );

  return (
    <div className="min-h-screen bg-[var(--dm-bg)] text-[var(--dm-text)] flex flex-col">
      {/* Hidden shared file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Choose a photo from your device"
      />

      {/* Top Navigation Bar — clean, spacious, never crowds "Details Matter" on narrow phones */}
      <header className="w-full border-b border-[var(--dm-border)] bg-[var(--dm-bg)] sticky top-0 z-30">
        <RainbowTopStrip />
        <div className="max-w-6xl mx-auto px-3.5 sm:px-8 h-14 sm:h-[72px] flex items-center justify-between gap-2 sm:gap-4">
          <BrandWordmark asButton={hasPhoto} onClick={onReturnHome} />

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <DisplayPrefsControls
              isDark={isDark}
              isLargeText={isLargeText}
              onToggleDark={onToggleDark}
              onToggleLargeText={onToggleLargeText}
            />

            {hasPhoto && (
              <button
                type="button"
                onClick={onOpenMoreTools}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-2.5 sm:px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm sm:text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
              >
                <SlidersHorizontal
                  className="h-4 w-4 sm:h-5 sm:w-5 text-[var(--dm-accent-ink)] shrink-0"
                  aria-hidden="true"
                />
                <span>
                  More<span className="hidden sm:inline"> tools</span>
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* STEP 1: Welcome / Pick a Photo — fits comfortably on one phone screen without clipping */}
      {!hasPhoto ? (
        <main
          className="flex-1 flex flex-col items-center justify-start sm:justify-center px-4 sm:px-6 pt-4 pb-6 sm:py-10"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDrop}
        >
          <div className="w-full max-w-2xl text-center space-y-4 sm:space-y-6">
            <div className="space-y-2 sm:space-y-3">
              <h1 className="font-serif text-[26px] sm:text-5xl font-semibold tracking-tight text-[var(--dm-text)] leading-[1.14]">
                Details Matter — Make your photos look their best.
              </h1>
              <p className="text-base sm:text-xl text-[var(--dm-text-muted)] leading-snug sm:leading-relaxed max-w-lg mx-auto">
                Brighten dark snapshots, sharpen old favourites, and fix small flaws in
                plain English. Free and private on your device.
              </p>
            </div>

            <div
              className={`rounded-3xl border overflow-hidden transition-colors ${
                isDraggingFile
                  ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-soft)]'
                  : 'border-[var(--dm-border-strong)] bg-[var(--dm-surface)]'
              }`}
            >
              <div className="h-[3px] w-full dm-rainbow-bar" aria-hidden="true" />
              <div className="p-5 sm:p-8 flex flex-col items-center gap-3.5 sm:gap-5">
                <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-2xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center">
                  <Upload className="h-6 w-6 sm:h-7 sm:w-7" aria-hidden="true" />
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2.5 min-h-[54px] sm:min-h-[60px] px-7 sm:px-9 py-3.5 rounded-2xl bg-[var(--dm-accent)] text-white text-lg sm:text-xl font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] active:scale-[0.99] transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <ImagePlus className="h-5 w-5 sm:h-6 sm:w-6 shrink-0" aria-hidden="true" />
                  <span>Choose a photo</span>
                </button>

                <p className="text-sm sm:text-base text-[var(--dm-text-subtle)]">
                  Or drag and drop a photo into this box.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 sm:gap-4">
              <button
                type="button"
                onClick={onLoadSamplePhoto}
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 text-base sm:text-lg font-semibold text-[var(--dm-accent-ink)] underline underline-offset-4 hover:opacity-80 transition-opacity whitespace-nowrap"
              >
                Try with a sample photo
              </button>

              <button
                type="button"
                onClick={onOpenBatchFix}
                data-testid="open-batch-fix-btn"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-2.5 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] hover:border-[var(--dm-accent)] transition-colors whitespace-nowrap"
              >
                <Images className="h-5 w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
                <span>Fix multiple photos at once</span>
              </button>
            </div>

            {/* Warm Community Signpost Card */}
            <WelcomeCommunityCard />

            {/* My Saved Photos (100% private drafts stored on this device) */}
            {savedProjects.length > 0 && (
              <section
                data-testid="my-saved-photos"
                className="pt-5 border-t border-[var(--dm-border)] text-left space-y-4"
              >
                <div className="flex items-center gap-2.5">
                  <FolderOpen className="h-6 w-6 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
                  <div>
                    <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                      My Saved Photos
                    </h2>
                    <p className="text-base text-[var(--dm-text-muted)]">
                      Unfinished edits kept privately on this device. Tap one to pick up
                      right where you left off.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {savedProjects.map((project) => (
                    <div
                      key={project.id}
                      data-testid={`saved-project-card-${project.id}`}
                      className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] overflow-hidden flex flex-col shadow-xs"
                    >
                      <div className="aspect-[16/10] bg-[var(--dm-stage)] overflow-hidden flex items-center justify-center">
                        <img
                          src={project.thumbnailDataUrl}
                          alt={project.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                        <div>
                          <p className="text-base font-bold text-[var(--dm-text)] truncate">
                            {project.name}
                          </p>
                          <p className="text-sm text-[var(--dm-text-subtle)]">
                            Saved {formatSavedDateLabel(project.savedAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => void onOpenSavedProject(project.id)}
                            className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-[var(--dm-accent)] text-white text-base font-bold hover:bg-[var(--dm-accent-hover)] transition-colors"
                          >
                            Continue editing
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteSavedProject(project.id)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] text-sm font-semibold text-[var(--dm-text-muted)] hover:bg-[var(--dm-surface-hover)] transition-colors"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </main>
      ) : (
        /* STEP 2 & 3: Main Photo Editor */
        <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
          {/* Calm 1-sentence suggestion or confirmation banner */}
          <div
            role="status"
            aria-live="polite"
            data-testid="friendly-status"
            className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface-muted)] px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3"
          >
            <p className="text-base sm:text-lg font-medium text-[var(--dm-text)] leading-snug">
              {topMessage}
            </p>
            {compareBeforeAfter && (
              <button
                type="button"
                onClick={() => onToggleCompare(false)}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] whitespace-nowrap shrink-0"
              >
                <Columns2 className="h-4 w-4 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                <span>Stop comparing</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
            {/* LEFT COLUMN: Photo stage + Safety Net */}
            <section className="lg:col-span-7 lg:sticky lg:top-24 space-y-4">
              <div
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUpOrCancel}
                onPointerCancel={handleStagePointerUpOrCancel}
                onWheel={handleStageWheel}
                data-testid="photo-preview-stage"
                className={`relative rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-stage)] p-3 sm:p-4 flex items-center justify-center min-h-[260px] sm:min-h-[420px] overflow-hidden ${
                  pinchZoomAllowed ? 'touch-none' : ''
                }`}
              >
                <div
                  ref={splitContainerRef}
                  className="relative inline-block max-w-full max-h-[62vh] leading-none rounded-xl overflow-hidden shadow-sm transition-transform duration-75 ease-out origin-center"
                  style={{
                    ...(backgroundMode === 'transparent' && !isShowingOriginal
                      ? {
                          backgroundColor: '#FFFFFF',
                          backgroundImage:
                            'linear-gradient(45deg, #E2DFD7 25%, transparent 25%), linear-gradient(-45deg, #E2DFD7 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #E2DFD7 75%), linear-gradient(-45deg, transparent 75%, #E2DFD7 75%)',
                          backgroundSize: '20px 20px',
                          backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
                        }
                      : {}),
                    transform:
                      zoom > 1.01
                        ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
                        : undefined,
                  }}
                >
                  <canvas
                    ref={previewCanvasRef}
                    data-testid="photo-preview-canvas"
                    className="block max-w-full max-h-[62vh] w-auto h-auto select-none"
                  />

                  {/* Compare before & after curtain */}
                  {compareBeforeAfter && !isCropMode && !isShowingOriginal && (
                    <div
                      data-testid="compare-curtain"
                      className="absolute inset-0 select-none touch-none"
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        updateSplitFromPointer(e.clientX);
                      }}
                      onPointerMove={(e) => {
                        if (e.buttons === 1) {
                          updateSplitFromPointer(e.clientX);
                        }
                      }}
                    >
                      <div
                        className="absolute inset-0 overflow-hidden pointer-events-none"
                        style={{
                          clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
                        }}
                      >
                        <canvas
                          ref={originalCanvasRef}
                          className="block w-full h-full object-contain"
                        />
                      </div>

                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(0,0,0,0.65)] pointer-events-none"
                        style={{ left: `${splitPercent}%` }}
                      >
                        <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-11 w-11 rounded-full bg-white border-2 border-[#1F5C44] shadow-md flex items-center justify-center text-[#1F5C44]">
                          <Columns2 className="h-5 w-5" aria-hidden="true" />
                        </div>
                      </div>

                      <span className="pointer-events-none absolute top-3 left-3 rounded-lg bg-[#1A1918]/80 px-2.5 py-1 text-sm font-semibold text-white">
                        Before
                      </span>
                      <span className="pointer-events-none absolute top-3 right-3 rounded-lg bg-[#1F5C44]/90 px-2.5 py-1 text-sm font-semibold text-white">
                        After
                      </span>
                    </div>
                  )}

                  {/* Crop handles overlay */}
                  {isCropMode && !isShowingOriginal && (
                    <CropOverlay
                      crop={settings.geometry.crop}
                      aspectRatio={cropAspect}
                      imageWidth={previewDimensions.width}
                      imageHeight={previewDimensions.height}
                      onChange={onUpdateCropLive}
                      onCommit={(c) => onCommitCrop(c, 'Trimmed the edges.')}
                      theme="easy"
                    />
                  )}

                  {/* Spot brush, face protection frames, or print frame guide */}
                  {showFidelityOverlay && (
                    <CanvasFidelityOverlay
                      brushActive={isTruthBrushMode}
                      brushRadius={brushRadius}
                      strokes={truthStrokes}
                      showMaskOverlay={showTouchedSpots}
                      faceBoxes={faceBoxes}
                      showFaceBoxes={showFaceFrames}
                      posterCropGuide={frameGuideRect}
                      posterGuideLabel={
                        printVerdict?.choice
                          ? `${printVerdict.choice.shortLabel} shape`
                          : null
                      }
                      onCommitStroke={onCommitTruthStroke}
                    />
                  )}

                  {/* Hold-to-see-original gentle indicator */}
                  {isShowingOriginal && (
                    <div className="pointer-events-none absolute top-3 left-3 rounded-lg bg-[#1A1918]/85 px-3 py-1.5 text-sm font-semibold text-white">
                      Showing original photo
                    </div>
                  )}
                </div>

                {/* Calm progress overlay while enlarging with celebratory rainbow progress bar */}
                {upscaleProgress && (
                  <div
                    role="status"
                    className="absolute inset-0 bg-[var(--dm-bg)]/94 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center gap-5"
                  >
                    <p className="font-serif text-xl sm:text-2xl font-semibold text-[var(--dm-text)] max-w-md">
                      Making your photo clearer privately on your device…
                    </p>
                    <div className="w-full max-w-sm space-y-2">
                      <div className="h-3.5 w-full rounded-full bg-[var(--dm-border)] overflow-hidden">
                        <div
                          className="h-full dm-rainbow-bar transition-all duration-300"
                          style={{ width: `${Math.max(6, upscaleProgress.percent)}%` }}
                        />
                      </div>
                      <p className="text-base font-medium text-[var(--dm-text-muted)] tabular-nums">
                        {upscaleProgress.percent}% complete
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onCancelUpscale}
                      className="min-h-[48px] px-6 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {zoom > 1.02 && (
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-[#1A1918]/85 text-white text-sm font-semibold shadow-md hover:bg-[#1A1918]"
                  >
                    <span>Reset zoom ({Math.round(zoom * 100)}%)</span>
                  </button>
                )}
              </div>

              {/* Safety Net: Hold to see original, Undo, Start Over */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                <button
                  type="button"
                  disabled={isBusy}
                  onPointerDown={onHoldOriginalStart}
                  onPointerUp={onHoldOriginalEnd}
                  onPointerLeave={onHoldOriginalEnd}
                  onPointerCancel={onHoldOriginalEnd}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') onHoldOriginalStart();
                  }}
                  onKeyUp={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') onHoldOriginalEnd();
                  }}
                  className="col-span-2 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-50 select-none whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <Eye className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                  <span>Hold to see original</span>
                </button>

                <button
                  type="button"
                  disabled={!canUndo || isBusy}
                  onClick={onUndo}
                  className="inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45 whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <Undo2 className="h-5 w-5" aria-hidden="true" />
                  <span>Undo</span>
                </button>

                <button
                  type="button"
                  disabled={(!hasEdits && !upscaleRecord && truthStrokes.length === 0) || isBusy}
                  onClick={onStartOver}
                  className="inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45 whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <RotateCcw className="h-5 w-5" aria-hidden="true" />
                  <span>Start Over</span>
                </button>
              </div>

              {/* Quiet row to switch photos or stop comparing */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 min-h-[44px] px-2 text-base font-medium text-[var(--dm-text-muted)] hover:text-[var(--dm-text)] underline underline-offset-4 transition-colors"
                >
                  <ImagePlus className="h-5 w-5" aria-hidden="true" />
                  <span>Choose a different photo</span>
                </button>

                {compareBeforeAfter ? (
                  <button
                    type="button"
                    onClick={() => onToggleCompare(false)}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] whitespace-nowrap"
                  >
                    <Columns2 className="h-4 w-4 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                    <span>Stop comparing</span>
                  </button>
                ) : (
                  photoName && (
                    <span className="text-sm text-[var(--dm-text-subtle)] truncate max-w-[240px]">
                      {photoName}
                    </span>
                  )
                )}
              </div>
            </section>

            {/* RIGHT COLUMN: Plain-English Command Box + Action Cards + Save Photo */}
            <section className="lg:col-span-5 space-y-4">
              {/* Plain-English Request Box ("Tell us what you'd like to change") */}
              <div className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="h-9 w-9 rounded-xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center shrink-0">
                    <MessageSquareText className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <label
                    htmlFor="plain-command-input"
                    className="font-serif text-lg sm:text-xl font-semibold text-[var(--dm-text)]"
                  >
                    Tell us what you&apos;d like to change
                  </label>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!commandInput.trim() || isBusy) return;
                    onRunPlainCommand(commandInput);
                    setCommandInput('');
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    id="plain-command-input"
                    type="text"
                    value={commandInput}
                    disabled={isBusy}
                    onChange={(e) => setCommandInput(e.target.value)}
                    placeholder="e.g. Make it brighter"
                    className="flex-1 min-w-0 min-h-[50px] px-4 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] text-base text-[var(--dm-text)] placeholder:text-[var(--dm-text-subtle)] focus:bg-[var(--dm-surface)] focus:border-[var(--dm-accent)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isBusy || !commandInput.trim()}
                    className="min-h-[50px] px-5 py-2.5 rounded-xl bg-[var(--dm-accent)] text-white text-base font-bold hover:bg-[var(--dm-accent-hover)] disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
                  >
                    Apply
                  </button>
                </form>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {EXAMPLE_COMMANDS.map((example) => (
                    <button
                      key={example}
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setCommandInput('');
                        onRunPlainCommand(example);
                      }}
                      className="text-left min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--dm-border)] bg-[var(--dm-bg)] text-sm font-semibold text-[var(--dm-text)] hover:border-[var(--dm-accent)] hover:bg-[var(--dm-accent-tint)] disabled:opacity-45 transition-colors"
                    >
                      {example}
                    </button>
                  ))}
                </div>

                {commandConfirmation && (
                  <div
                    role="status"
                    data-testid="command-confirmation"
                    className="rounded-xl border border-[var(--dm-accent-border)] bg-[var(--dm-accent-soft)] px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <span className="text-sm font-semibold text-[var(--dm-accent-ink)] leading-snug">
                      {commandConfirmation}
                    </span>
                    {canUndo && (
                      <button
                        type="button"
                        onClick={onUndo}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[var(--dm-surface)] border border-[var(--dm-accent-border)] text-sm font-bold text-[var(--dm-accent-ink)] hover:bg-[var(--dm-accent-tint)] whitespace-nowrap shrink-0"
                      >
                        Undo
                      </button>
                    )}
                  </div>
                )}
              </div>

              <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)] pt-1">
                What would you like to do?
              </h2>

              {/* CARD 1: Make it look better */}
              <div
                className={`rounded-2xl border transition-colors ${
                  settings.autoEnhanced
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
                }`}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onMakeItLookBetter}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span
                    className={`mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                      settings.autoEnhanced
                        ? 'bg-[var(--dm-accent)] text-white'
                        : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                    }`}
                  >
                    {settings.autoEnhanced ? (
                      <Check className="h-6 w-6" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-6 w-6" aria-hidden="true" />
                    )}
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold text-[var(--dm-text)]">
                        Make it look better
                      </span>
                      {settings.autoEnhanced && (
                        <span className="text-sm font-semibold text-[var(--dm-accent-ink)] shrink-0">
                          Applied
                        </span>
                      )}
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Brighten, balance colours, and clear up dullness in one tap.
                    </span>
                  </span>
                </button>

                {/* Single real-time Strength slider directly underneath Make it look better */}
                {settings.autoEnhanced && settings.autoEnhanceProfile && (
                  <div
                    data-testid="auto-enhance-strength-control"
                    className="px-4 sm:px-5 pt-3 pb-4 border-t border-[var(--dm-accent-border)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="auto-enhance-strength"
                        className="text-base font-semibold text-[var(--dm-text)]"
                      >
                        Strength
                      </label>
                      <span
                        data-testid="auto-enhance-strength-value"
                        className="text-sm font-semibold tabular-nums text-[var(--dm-accent-ink)]"
                      >
                        {settings.autoEnhanceStrength === 50
                          ? '50% (Natural)'
                          : `${settings.autoEnhanceStrength}%`}
                      </span>
                    </div>
                    <input
                      id="auto-enhance-strength"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={settings.autoEnhanceStrength}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        onUpdateSettingsLive((p) => ({
                          ...p,
                          autoEnhanceStrength: val,
                        }));
                      }}
                      onPointerUp={(e) => {
                        const val = Number((e.target as HTMLInputElement).value);
                        onCommitSettings(
                          { ...settings, autoEnhanceStrength: val },
                          val === 50
                            ? 'Set enhancement strength to 50% (Natural).'
                            : `Set enhancement strength to ${val}%.`
                        );
                      }}
                      onKeyUp={(e) => {
                        const val = Number((e.target as HTMLInputElement).value);
                        onCommitSettings(
                          { ...settings, autoEnhanceStrength: val },
                          val === 50
                            ? 'Set enhancement strength to 50% (Natural).'
                            : `Set enhancement strength to ${val}%.`
                        );
                      }}
                      className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-sm text-[var(--dm-text-subtle)]">
                      <span>Original</span>
                      <span>Full</span>
                    </div>
                  </div>
                )}

                {/* Quiet inline Fine-tune drawer */}
                <div className="px-4 sm:px-5 pb-3 border-t border-[var(--dm-border)]">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenFineTune((prev) => ({ ...prev, better: !prev.better }))
                    }
                    aria-expanded={openFineTune.better}
                    className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[var(--dm-accent-ink)] hover:opacity-80"
                  >
                    <span>Fine-tune light &amp; colour</span>
                    {openFineTune.better ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  {openFineTune.better && (
                    <div className="pt-3 pb-2 space-y-4">
                      <GentleSlider
                        id="ft-brightness"
                        label="Brightness"
                        helper="Make the whole photo lighter or darker."
                        value={Math.round(settings.exposure * 50)}
                        min={-100}
                        max={100}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, exposure: v / 50 }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, exposure: v / 50 },
                            'Adjusted brightness.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, exposure: 0 },
                            'Reset brightness.'
                          )
                        }
                      />
                      <GentleSlider
                        id="ft-contrast"
                        label="Contrast"
                        helper="Make light and dark areas stand out more from each other."
                        value={settings.contrast}
                        min={-100}
                        max={100}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, contrast: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, contrast: v },
                            'Adjusted contrast.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, contrast: 0 },
                            'Reset contrast.'
                          )
                        }
                      />
                      <GentleSlider
                        id="ft-highlights"
                        label="Bright areas"
                        helper="Soften overly bright skies or sunlit spots."
                        value={settings.highlights}
                        min={-100}
                        max={100}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, highlights: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, highlights: v },
                            'Adjusted bright areas.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, highlights: 0 },
                            'Reset bright areas.'
                          )
                        }
                      />
                      <GentleSlider
                        id="ft-shadows"
                        label="Dark areas"
                        helper="Lift dark shadows so hidden details show up."
                        value={settings.shadows}
                        min={-100}
                        max={100}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, shadows: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, shadows: v },
                            'Lifted dark areas.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, shadows: 0 },
                            'Reset dark areas.'
                          )
                        }
                      />
                      <GentleSlider
                        id="ft-dehaze"
                        label="Clear haze"
                        helper="Remove milky fog or dullness from distant views."
                        value={settings.dehaze}
                        min={0}
                        max={100}
                        format={(v) => `${v}%`}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, dehaze: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, dehaze: v },
                            'Cleared haze.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, dehaze: 0 },
                            'Reset haze clearing.'
                          )
                        }
                      />
                      <GentleSlider
                        id="ft-warmth"
                        label="Warmth"
                        helper="Make the photo feel cosier and sunnier, or cooler and crisper."
                        value={settings.warmth}
                        min={-100}
                        max={100}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, warmth: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, warmth: v },
                            'Adjusted warmth.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, warmth: 0 },
                            'Reset warmth.'
                          )
                        }
                      />
                      <GentleSlider
                        id="ft-colour"
                        label="Colour richness"
                        helper="Make colours look livelier or calmer."
                        value={settings.vibrance}
                        min={-100}
                        max={100}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, vibrance: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, vibrance: v },
                            'Adjusted colour richness.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, vibrance: 0 },
                            'Reset colour richness.'
                          )
                        }
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* CARD 2: Make it bigger & clearer */}
              <div
                className={`rounded-2xl border transition-colors ${
                  upscaleRecord
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
                }`}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setIsEnlargeOpen((v) => !v)}
                  aria-expanded={isEnlargeOpen}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span
                    className={`mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                      upscaleRecord
                        ? 'bg-[var(--dm-accent)] text-white'
                        : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                    }`}
                  >
                    {upscaleRecord ? (
                      <Check className="h-6 w-6" aria-hidden="true" />
                    ) : (
                      <ZoomIn className="h-6 w-6" aria-hidden="true" />
                    )}
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold text-[var(--dm-text)]">
                        Make it bigger &amp; clearer
                      </span>
                      {isEnlargeOpen ? (
                        <ChevronUp className="h-5 w-5 text-[var(--dm-text-subtle)] shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-5 w-5 text-[var(--dm-text-subtle)] shrink-0" aria-hidden="true" />
                      )}
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      {upscaleRecord
                        ? `Enlarged for ${upscaleRecord.presetLabel.toLowerCase()}.`
                        : 'Sharpen small or soft photos for sharing, framing, or wall posters.'}
                    </span>
                  </span>
                </button>

                {isEnlargeOpen && (
                  <div className="px-4 sm:px-5 pb-4 pt-1 space-y-3 border-t border-[var(--dm-border)]">
                    <p className="text-base font-semibold text-[var(--dm-text)] pt-2">
                      What is this photo for?
                    </p>
                    <div className="grid grid-cols-1 gap-2.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRunEnlarge('messages')}
                        className="w-full text-left min-h-[60px] px-4 py-3 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] hover:border-[var(--dm-accent)] hover:bg-[var(--dm-accent-tint)] transition-colors"
                      >
                        <span className="block text-base font-bold text-[var(--dm-text)]">
                          For messages
                        </span>
                        <span className="block text-sm text-[var(--dm-text-muted)]">
                          Quick, crisp size for phones, emails, and family chats.
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRunEnlarge('frame')}
                        className="w-full text-left min-h-[60px] px-4 py-3 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] hover:border-[var(--dm-accent)] hover:bg-[var(--dm-accent-tint)] transition-colors"
                      >
                        <span className="block text-base font-bold text-[var(--dm-text)]">
                          For a frame
                        </span>
                        <span className="block text-sm text-[var(--dm-text-muted)]">
                          Extra detail for printing and framing at home.
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRunEnlarge('poster')}
                        className="w-full text-left min-h-[60px] px-4 py-3 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] hover:border-[var(--dm-accent)] hover:bg-[var(--dm-accent-tint)] transition-colors"
                      >
                        <span className="block text-base font-bold text-[var(--dm-text)]">
                          For a big poster
                        </span>
                        <span className="block text-sm text-[var(--dm-text-muted)]">
                          Maximum detail with a smooth paper-ready finish for big prints.
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Quiet inline Fine-tune drawer for face protection, crispness, print smoothness, and print size check */}
                <div className="px-4 sm:px-5 pb-3 border-t border-[var(--dm-border)]">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenFineTune((prev) => ({ ...prev, enlarge: !prev.enlarge }))
                    }
                    aria-expanded={openFineTune.enlarge}
                    className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[var(--dm-accent-ink)] hover:opacity-80"
                  >
                    <span>Fine-tune faces &amp; print finish</span>
                    {openFineTune.enlarge ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  {openFineTune.enlarge && (
                    <div className="pt-3 pb-2 space-y-5">
                      <div className="space-y-2.5">
                        <GentleSlider
                          id="ft-keep-faces"
                          label="Keep real faces"
                          helper="Keeps faces looking natural and true to the real person when enlarging."
                          value={settings.faceBlend}
                          min={0}
                          max={100}
                          defaultValue={65}
                          leftNote="More AI help"
                          rightNote="Keep original"
                          format={(v) => `${v}%`}
                          onChange={(v) =>
                            onUpdateSettingsLive((p) => ({ ...p, faceBlend: v }))
                          }
                          onCommit={(v) =>
                            onCommitSettings(
                              { ...settings, faceBlend: v },
                              'Updated face protection.'
                            )
                          }
                          onReset={() =>
                            onCommitSettings(
                              { ...settings, faceBlend: 65 },
                              'Reset face protection to natural default.'
                            )
                          }
                        />
                        <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showFaceFrames}
                            onChange={(e) => setShowFaceFrames(e.target.checked)}
                            className="h-5 w-5 accent-[var(--dm-accent)] shrink-0"
                          />
                          <span className="text-sm font-medium text-[var(--dm-text)]">
                            {faceBoxes.length > 0
                              ? `Show protected face ${faceBoxes.length === 1 ? 'frame' : `frames (${faceBoxes.length})`}`
                              : 'Show protected face frames (none found in this photo)'}
                          </span>
                        </label>
                      </div>

                      <GentleSlider
                        id="ft-crispness"
                        label="Crispness"
                        helper="Brings out fine texture without creating harsh bright outlines."
                        value={settings.microClarity}
                        min={0}
                        max={100}
                        format={(v) => `${v}%`}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, microClarity: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, microClarity: v },
                            'Adjusted crispness.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, microClarity: 0 },
                            'Reset crispness.'
                          )
                        }
                      />

                      <GentleSlider
                        id="ft-print-smooth"
                        label="Print smoothness"
                        helper="Adds a gentle paper-like finish so large skies print smoothly."
                        value={settings.printGrain}
                        min={0}
                        max={4}
                        step={0.1}
                        format={(v) => `${v.toFixed(1)}%`}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({ ...p, printGrain: v }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            { ...settings, printGrain: v },
                            'Adjusted print smoothness.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            { ...settings, printGrain: 0 },
                            'Reset print smoothness.'
                          )
                        }
                      />

                      {/* Print size check — plain-English verdicts, zero DPI jargon */}
                      <div className="space-y-3 pt-2 border-t border-[var(--dm-border)]">
                        <div>
                          <p className="text-base font-semibold text-[var(--dm-text)]">
                            Print size check
                          </p>
                          <p className="text-sm text-[var(--dm-text-subtle)]">
                            Pick a print size to see how sharp your photo will look on paper.
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          {PRINT_SIZE_CHOICES.map((choice) => {
                            const active = selectedPrintSize === choice.id;
                            return (
                              <button
                                key={choice.id}
                                type="button"
                                onClick={() => {
                                  if (active) {
                                    setSelectedPrintSize('none');
                                    setShowFrameGuide(false);
                                  } else {
                                    setSelectedPrintSize(choice.id);
                                  }
                                }}
                                className={`text-left min-h-[54px] px-3 py-2 rounded-xl border transition-colors ${
                                  active
                                    ? 'bg-[var(--dm-accent-soft)] border-[var(--dm-accent)] text-[var(--dm-accent-ink)]'
                                    : 'bg-[var(--dm-surface)] border-[var(--dm-border)] text-[var(--dm-text)] hover:border-[var(--dm-accent)]'
                                }`}
                              >
                                <span className="block text-sm font-bold">
                                  {choice.shortLabel}
                                </span>
                                <span className="block text-xs text-[var(--dm-text-subtle)]">
                                  {choice.sizeNote}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        {printVerdict && (
                          <div
                            data-testid="print-suitability-card"
                            className={`rounded-xl border p-3.5 space-y-2.5 ${printVerdict.plain.boxClass}`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-2.5 w-2.5 rounded-full shrink-0 ${printVerdict.plain.dotClass}`}
                                aria-hidden="true"
                              />
                              <span className="text-base font-bold">
                                {printVerdict.plain.headline}
                              </span>
                            </div>
                            <p className="text-sm leading-snug">
                              {printVerdict.plain.guidance}
                            </p>

                            <div className="flex flex-wrap items-center gap-3 pt-1">
                              <label className="inline-flex items-center gap-2 min-h-[40px] cursor-pointer text-sm font-semibold">
                                <input
                                  type="checkbox"
                                  checked={showFrameGuide}
                                  onChange={(e) => setShowFrameGuide(e.target.checked)}
                                  className="h-4 w-4 accent-[var(--dm-accent)]"
                                />
                                <span>Show frame guide</span>
                              </label>
                              <button
                                type="button"
                                onClick={handleFitPhotoToFrame}
                                className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[var(--dm-surface)] border border-current/25 text-sm font-semibold hover:opacity-85 transition-opacity"
                              >
                                Fit photo to frame
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* CARD 3: Fix a weird spot — ALWAYS VISIBLE IMMEDIATELY */}
              <div
                className={`rounded-2xl border transition-colors ${
                  isTruthBrushMode || truthStrokes.length > 0
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
                }`}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    const next = !isTruthBrushMode;
                    if (next) {
                      onToggleCropMode(false);
                      onToggleCompare(false);
                    }
                    onToggleTruthBrushMode(next);
                  }}
                  aria-expanded={isTruthBrushMode}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span
                    className={`mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                      isTruthBrushMode || truthStrokes.length > 0
                        ? 'bg-[var(--dm-accent)] text-white'
                        : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                    }`}
                  >
                    <Eraser className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold text-[var(--dm-text)]">
                        Fix a weird spot
                      </span>
                      {truthStrokes.length > 0 && !isTruthBrushMode && (
                        <span className="text-sm font-semibold text-[var(--dm-accent-ink)] shrink-0">
                          {truthStrokes.length === 1
                            ? '1 spot fixed'
                            : `${truthStrokes.length} spots fixed`}
                        </span>
                      )}
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Rub over anything that looks odd to bring back the original.
                    </span>
                  </span>
                </button>

                {isTruthBrushMode && (
                  <div className="px-4 sm:px-5 pb-4 pt-2 space-y-4 border-t border-[var(--dm-border)]">
                    <p className="text-sm text-[var(--dm-text-muted)]">
                      Drag your finger or mouse across the photo to restore any spot.
                    </p>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="spot-brush-size"
                          className="text-base font-semibold text-[var(--dm-text)]"
                        >
                          Brush size
                        </label>
                        <span className="text-sm font-semibold text-[var(--dm-text-muted)]">
                          {brushRadius < 0.04
                            ? 'Small'
                            : brushRadius < 0.08
                              ? 'Medium'
                              : 'Large'}
                        </span>
                      </div>
                      <input
                        id="spot-brush-size"
                        type="range"
                        min={0.02}
                        max={0.12}
                        step={0.005}
                        value={brushRadius}
                        onChange={(e) => onChangeBrushRadius(Number(e.target.value))}
                        className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={!canUndoTruth}
                        onClick={onUndoTruthStroke}
                        className="min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45"
                      >
                        Undo
                      </button>
                      <button
                        type="button"
                        disabled={truthStrokes.length === 0}
                        onClick={onClearTruthStrokes}
                        className="min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleTruthBrushMode(false)}
                        className="min-h-[48px] px-3 py-2 rounded-xl bg-[var(--dm-accent)] text-base font-semibold text-white hover:bg-[var(--dm-accent-hover)]"
                      >
                        Done
                      </button>
                    </div>

                    <AskHumanEditorCard compact />
                  </div>
                )}

                {/* Quiet Fine-tune toggle for seeing touched spots */}
                <div className="px-4 sm:px-5 pb-3 border-t border-[var(--dm-border)]">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenFineTune((prev) => ({ ...prev, spot: !prev.spot }))
                    }
                    aria-expanded={openFineTune.spot}
                    className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[var(--dm-accent-ink)] hover:opacity-80"
                  >
                    <span>Fine-tune spot brush</span>
                    {openFineTune.spot ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  {openFineTune.spot && (
                    <div className="pt-2 pb-1">
                      <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showTouchedSpots}
                          onChange={(e) => setShowTouchedSpots(e.target.checked)}
                          className="h-5 w-5 accent-[var(--dm-accent)] shrink-0"
                        />
                        <span>
                          <span className="block text-base font-semibold text-[var(--dm-text)]">
                            Show touched spots
                          </span>
                          <span className="block text-sm text-[var(--dm-text-subtle)]">
                            Highlights every place you brushed in warm amber.
                          </span>
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              {/* CARD 4: Crop or straighten */}
              <div
                className={`rounded-2xl border transition-colors ${
                  isCropMode
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
                }`}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    const next = !isCropMode;
                    if (next) {
                      onToggleTruthBrushMode(false);
                      onToggleCompare(false);
                    }
                    onToggleCropMode(next);
                  }}
                  aria-expanded={isCropMode}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span
                    className={`mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                      isCropMode
                        ? 'bg-[var(--dm-accent)] text-white'
                        : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                    }`}
                  >
                    <Crop className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="block text-lg font-bold text-[var(--dm-text)]">
                      Crop or straighten
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Trim edges, turn the photo upright, or level a tilted horizon.
                    </span>
                  </span>
                </button>

                {isCropMode && (
                  <div className="px-4 sm:px-5 pb-4 pt-2 space-y-3 border-t border-[var(--dm-border)]">
                    <p className="text-sm text-[var(--dm-text-subtle)]">
                      Drag the white corners on your photo to trim the edges.
                    </p>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={onRotate90}
                        className="col-span-2 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                      >
                        <RotateCw className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                        <span>Rotate</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onNudgeStraighten(-2)}
                        className="min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                      >
                        Tilt Left
                      </button>
                      <button
                        type="button"
                        onClick={() => onNudgeStraighten(2)}
                        className="min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                      >
                        Tilt Right
                      </button>

                      <button
                        type="button"
                        onClick={onResetCrop}
                        className="min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                      >
                        Reset edges
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleCropMode(false)}
                        className="min-h-[48px] px-3 py-2 rounded-xl bg-[var(--dm-accent)] text-base font-semibold text-white hover:bg-[var(--dm-accent-hover)]"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                )}

                {/* Quiet inline Fine-tune drawer for shape, flips, and leaning walls */}
                <div className="px-4 sm:px-5 pb-3 border-t border-[var(--dm-border)]">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenFineTune((prev) => ({ ...prev, crop: !prev.crop }))
                    }
                    aria-expanded={openFineTune.crop}
                    className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[var(--dm-accent-ink)] hover:opacity-80"
                  >
                    <span>Fine-tune shape &amp; walls</span>
                    {openFineTune.crop ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  {openFineTune.crop && (
                    <div className="pt-3 pb-2 space-y-4">
                      <div className="space-y-2">
                        <p className="text-base font-semibold text-[var(--dm-text)]">
                          Photo shape
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {CROP_SHAPE_CHOICES.map((choice) => {
                            const active = cropAspect === choice.ratio;
                            return (
                              <button
                                key={choice.id}
                                type="button"
                                onClick={() =>
                                  applyCropShapePreset(choice.ratio, choice.label)
                                }
                                className={`min-h-[46px] px-3 py-2 rounded-xl border text-sm font-semibold transition-colors ${
                                  active
                                    ? 'bg-[var(--dm-accent-soft)] border-[var(--dm-accent)] text-[var(--dm-accent-ink)]'
                                    : 'bg-[var(--dm-surface)] border-[var(--dm-border)] text-[var(--dm-text)] hover:border-[var(--dm-accent)]'
                                }`}
                              >
                                {choice.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onCommitSettings(
                              {
                                ...settings,
                                geometry: {
                                  ...settings.geometry,
                                  flipH: !settings.geometry.flipH,
                                },
                              },
                              'Flipped photo sideways.'
                            )
                          }
                          className="inline-flex items-center justify-center gap-2 min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                        >
                          <FlipHorizontal2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Flip sideways</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            onCommitSettings(
                              {
                                ...settings,
                                geometry: {
                                  ...settings.geometry,
                                  flipV: !settings.geometry.flipV,
                                },
                              },
                              'Flipped photo upside down.'
                            )
                          }
                          className="inline-flex items-center justify-center gap-2 min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                        >
                          <FlipVertical2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Flip upside down</span>
                        </button>
                      </div>

                      <GentleSlider
                        id="ft-leaning-v"
                        label="Fix leaning walls (up & down)"
                        helper="Straighten tall buildings or doorways that look tilted backwards."
                        value={settings.geometry.perspectiveV}
                        min={-30}
                        max={30}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({
                            ...p,
                            geometry: { ...p.geometry, perspectiveV: v },
                          }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            {
                              ...settings,
                              geometry: { ...settings.geometry, perspectiveV: v },
                            },
                            'Straightened vertical lines.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            {
                              ...settings,
                              geometry: { ...settings.geometry, perspectiveV: 0 },
                            },
                            'Reset vertical straightening.'
                          )
                        }
                      />

                      <GentleSlider
                        id="ft-leaning-h"
                        label="Fix leaning walls (side to side)"
                        helper="Level out walls or frames photographed slightly from the side."
                        value={settings.geometry.perspectiveH}
                        min={-30}
                        max={30}
                        onChange={(v) =>
                          onUpdateSettingsLive((p) => ({
                            ...p,
                            geometry: { ...p.geometry, perspectiveH: v },
                          }))
                        }
                        onCommit={(v) =>
                          onCommitSettings(
                            {
                              ...settings,
                              geometry: { ...settings.geometry, perspectiveH: v },
                            },
                            'Straightened horizontal lines.'
                          )
                        }
                        onReset={() =>
                          onCommitSettings(
                            {
                              ...settings,
                              geometry: { ...settings.geometry, perspectiveH: 0 },
                            },
                            'Reset horizontal straightening.'
                          )
                        }
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* INTELLIGENT SUITE CARD 5: Change the background (opens focused screen) */}
              <div
                className={`rounded-2xl border transition-colors ${
                  backgroundMode !== 'none'
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
                }`}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenFocusedTool('background')}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span
                    className={`mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                      backgroundMode !== 'none'
                        ? 'bg-[var(--dm-accent)] text-white'
                        : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                    }`}
                  >
                    {backgroundMode !== 'none' ? (
                      <Check className="h-6 w-6" aria-hidden="true" />
                    ) : (
                      <Layers className="h-6 w-6" aria-hidden="true" />
                    )}
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold text-[var(--dm-text)]">
                        Change the background
                      </span>
                      {backgroundMode !== 'none' && (
                        <span className="text-sm font-semibold text-[var(--dm-accent-ink)] shrink-0">
                          Applied
                        </span>
                      )}
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Softly blur the background, make it plain white, cut it out, or pick
                      a new scene.
                    </span>
                  </span>
                </button>
              </div>

              {/* INTELLIGENT SUITE CARD 6: Remove something (opens focused screen) */}
              <div className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] transition-colors">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenFocusedTool('remove')}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span className="mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center shrink-0">
                    <Wand2 className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="block text-lg font-bold text-[var(--dm-text)]">
                      Remove something
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Rub over a wire, bin, or unwanted person to make it disappear.
                    </span>
                  </span>
                </button>
              </div>

              {/* INTELLIGENT SUITE CARD 7: Restore an old photo (opens focused screen) */}
              <div
                className={`rounded-2xl border transition-colors ${
                  hasRestoredPhoto
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
                }`}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenFocusedTool('restore')}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span
                    className={`mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                      hasRestoredPhoto
                        ? 'bg-[var(--dm-accent)] text-white'
                        : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                    }`}
                  >
                    {hasRestoredPhoto ? (
                      <Check className="h-6 w-6" aria-hidden="true" />
                    ) : (
                      <History className="h-6 w-6" aria-hidden="true" />
                    )}
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold text-[var(--dm-text)]">
                        Restore an old photo
                      </span>
                      {hasRestoredPhoto && (
                        <span className="text-sm font-semibold text-[var(--dm-accent-ink)] shrink-0">
                          Restored
                        </span>
                      )}
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Clean up grain, dust, and faded colours while keeping faces natural.
                    </span>
                  </span>
                </button>
              </div>

              {/* EVERYDAY FIX CARD 8: Add someone from another photo */}
              <div className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] transition-colors">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenFocusedTool('add-person')}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span className="mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center shrink-0">
                    <UserPlus className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="block text-lg font-bold text-[var(--dm-text)]">
                      Add someone from another photo
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Cut out a person from a second photo, place them in, and match the
                      lighting.
                    </span>
                  </span>
                </button>
              </div>

              {/* EVERYDAY FIX CARD 9: Fix closed eyes or expression */}
              <div className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] transition-colors">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenFocusedTool('fix-eyes')}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span className="mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center shrink-0">
                    <Smile className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="block text-lg font-bold text-[var(--dm-text)]">
                      Fix closed eyes or expression
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Swap in open eyes or a better smile from another photo taken at the
                      same moment.
                    </span>
                  </span>
                </button>
              </div>

              {/* EVERYDAY FIX CARD 10: Tidy clothes, straps & glare */}
              <div className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] transition-colors">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenFocusedTool('tidy')}
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span className="mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center shrink-0">
                    <Paintbrush className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="block text-lg font-bold text-[var(--dm-text)]">
                      Tidy clothes, straps &amp; glare
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Tap a clean spot, then rub over bra straps, glasses glare, stray
                      hairs, or creases.
                    </span>
                  </span>
                </button>
              </div>

              {/* CREATIVE STUDIO CARD 11: Add text or make a collage (lazy-loaded) */}
              <div className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] transition-colors">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenFocusedTool('creative')}
                  data-testid="open-creative-studio-btn"
                  className="w-full text-left p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4 min-h-[76px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <span className="mt-0.5 h-11 w-11 sm:h-12 sm:w-12 rounded-xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center shrink-0">
                    <LayoutGrid className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0 space-y-1">
                    <span className="block text-lg font-bold text-[var(--dm-text)]">
                      Add text or make a collage
                    </span>
                    <span className="block text-base text-[var(--dm-text-muted)] leading-snug">
                      Add readable words, put 2 to 4 photos together, or wrap a clean
                      frame around your picture.
                    </span>
                  </span>
                </button>
              </div>

              {/* STEP 3: Save Photo & Save for later */}
              <div className="pt-2 space-y-3.5">
                <label className="flex items-start gap-3 p-4 rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] cursor-pointer min-h-[60px]">
                  <input
                    type="checkbox"
                    data-testid="never-crop-toggle"
                    checked={neverCropOnSave}
                    onChange={(e) => onToggleNeverCrop(e.target.checked)}
                    className="mt-1 h-5 w-5 accent-[var(--dm-accent)] shrink-0"
                  />
                  <span className="flex-1 min-w-0">
                    <span className="block text-base font-bold text-[var(--dm-text)]">
                      Never crop my photo
                    </span>
                    <span className="block text-sm text-[var(--dm-text-muted)] leading-snug">
                      Keeps the whole picture intact so heads and feet are never cut off
                      when saving for sharing or printing.
                    </span>
                  </span>
                </label>

                <button
                  type="button"
                  disabled={isBusy || isSaving}
                  onClick={handleSaveClick}
                  className="w-full inline-flex items-center justify-center gap-3 min-h-[58px] px-6 py-4 rounded-2xl bg-[var(--dm-accent)] text-white text-xl font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] active:scale-[0.99] disabled:opacity-50 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
                >
                  <Download className="h-6 w-6" aria-hidden="true" />
                  <span>{isSaving ? 'Saving your photo…' : 'Save Photo'}</span>
                </button>

                <button
                  type="button"
                  disabled={isBusy || isSavingForLater}
                  onClick={() => void onSaveForLater()}
                  data-testid="save-for-later-btn"
                  className="w-full inline-flex items-center justify-center gap-2.5 min-h-[54px] px-5 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] hover:border-[var(--dm-accent)] disabled:opacity-50 transition-colors"
                >
                  <Bookmark className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                  <span>
                    {isSavingForLater ? 'Saving draft on this device…' : 'Save for later'}
                  </span>
                </button>

                <p className="flex items-start gap-2 text-sm text-[var(--dm-text-subtle)] leading-snug px-1">
                  <ShieldCheck
                    className="h-4 w-4 text-[var(--dm-accent-ink)] mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    Camera details and location are automatically removed when you save.
                  </span>
                </p>

                {savedConfirmation && (
                  <PhotoSavedCelebration message={savedConfirmation} />
                )}
              </div>
            </section>
          </div>
        </main>
      )}

      {footerDisclosure}
    </div>
  );
};
