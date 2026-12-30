import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compositeBackgroundOnCanvas,
  segmentSubjectInCanvas,
  type BackgroundEditMode,
  type ForegroundSegmentation,
} from '../ai/backgroundSegmenter';
import type { ModelId } from '../ai/config';
import { detectFacesInCanvas, type FaceBox } from '../ai/faceLock';
import { UpscalerClient, type UpscaleProgress } from '../ai/upscalerClient';
import { analysePhoto, computeAutoEnhance } from '../engine/analyse';
import { exportPhotoWithHygiene } from '../engine/batchAndExport';
import { parsePlainEnglishCommand } from '../engine/commandParser';
import { clamp } from '../engine/math';
import {
  computeRestoreOldPhotoSettings,
  runOldPhotoCleanupOnCanvas,
} from '../engine/photoRestore';
import { renderToCanvas } from '../engine/pipeline';
import { createSamplePhotoCanvas } from '../engine/samplePhoto';
import {
  runMagicEraseOnCanvas,
  runQuickEraseOnCanvas,
} from '../engine/smartErase';
import {
  deleteSavedPhotoProject,
  listSavedPhotoProjects,
  loadSavedPhotoProject,
  savePhotoProjectForLater,
  type SavedPhotoSummary,
} from '../engine/storage';
import {
  applyTruthBrushRgba,
  buildFidelityProtectedCanvas,
  clearTruthStrokes,
  createEmptyTruthHistory,
  pushTruthStroke,
  rasterizeTruthMask,
  undoTruthStroke,
  type TruthBrushHistory,
  type TruthStroke,
} from '../engine/truthBrush';
import {
  cloneSettings,
  createDefaultGeometry,
  createDefaultSettings,
  hasNonDefaultEdits,
  type CropRect,
  type EditSettings,
  type ExportOptions,
  type PhotoAnalysis,
  type UpscaleRecord,
} from '../engine/types';
import { AddPersonTool } from './AddPersonTool';
import { BatchFixTool } from './BatchFixTool';
import { useDisplayPreferences } from './DisplayPrefsControls';
import { FixEyesTool } from './FixEyesTool';
import { FocusedToolView, type FocusedToolId } from './FocusedToolView';
import { MainEditor, type EnlargeGoal } from './MainEditor';
import { MoreToolsSheet } from './MoreToolsSheet';
import { OfflineIndicator } from './PWAInstallControl';
import { TidyBrushTool } from './TidyBrushTool';

// Lazy-load the Creative Studio (and Fabric.js) ONLY when the user taps "Add text or make a collage"
const LazyCreativeStudioTool = React.lazy(() =>
  import('./CreativeStudioTool').then((mod) => ({ default: mod.CreativeStudioTool }))
);

interface HistoryEntry {
  settings: EditSettings;
  workingBaseCanvas: HTMLCanvasElement | null;
  upscaledCanvas: HTMLCanvasElement | null;
  upscaleRecord: UpscaleRecord | null;
  backgroundMode: BackgroundEditMode;
  backgroundBlurStrength: number;
  customBgCanvas: HTMLCanvasElement | null;
  hasRestoredPhoto: boolean;
}

const PREVIEW_MAX_DIM = 1280;

function loadImageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not open that photo'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not open that file as a photo'));
    };
    img.src = url;
  });
}

export const AppShell: React.FC = () => {
  const { isDark, isLargeText, toggleDark, toggleLargeText } = useDisplayPreferences();
  const [photoName, setPhotoName] = useState<string>('');
  const [originalCanvas, setOriginalCanvas] = useState<HTMLCanvasElement | null>(null);
  const [workingBaseCanvas, setWorkingBaseCanvas] = useState<HTMLCanvasElement | null>(null);
  const [upscaledCanvas, setUpscaledCanvas] = useState<HTMLCanvasElement | null>(null);
  const [upscaleRecord, setUpscaleRecord] = useState<UpscaleRecord | null>(null);

  const [settings, setSettings] = useState<EditSettings>(createDefaultSettings);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [analysis, setAnalysis] = useState<PhotoAnalysis | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [commandConfirmation, setCommandConfirmation] = useState<string | null>(null);

  const [isShowingOriginal, setIsShowingOriginal] = useState(false);
  const [compareBeforeAfter, setCompareBeforeAfter] = useState(false);
  const [isMoreToolsOpen, setIsMoreToolsOpen] = useState(false);
  const [gentleMemoryMode, setGentleMemoryMode] = useState(false);
  const [activeFocusedTool, setActiveFocusedTool] = useState<FocusedToolId | null>(null);

  // Intelligent Suite state
  const [segmentation, setSegmentation] = useState<ForegroundSegmentation | null>(null);
  const [backgroundMode, setBackgroundMode] = useState<BackgroundEditMode>('none');
  const [backgroundBlurStrength, setBackgroundBlurStrength] = useState(55);
  const [customBgCanvas, setCustomBgCanvas] = useState<HTMLCanvasElement | null>(null);
  const [eraseHistory, setEraseHistory] = useState<TruthBrushHistory>(
    createEmptyTruthHistory
  );
  const [eraseBrushRadius, setEraseBrushRadius] = useState(0.055);
  const [removeNotice, setRemoveNotice] = useState<string | null>(null);
  const [hasRestoredPhoto, setHasRestoredPhoto] = useState(false);
  const [toolBusyMessage, setToolBusyMessage] = useState<string | null>(null);

  // Existing Crop & Spot-restore state
  const [isCropMode, setIsCropMode] = useState(false);
  const [isTruthBrushMode, setIsTruthBrushMode] = useState(false);
  const [brushRadius, setBrushRadius] = useState(0.05);
  const [truthHistory, setTruthHistory] = useState<TruthBrushHistory>(
    createEmptyTruthHistory
  );
  const [faceBoxes, setFaceBoxes] = useState<FaceBox[]>([]);
  const [previewDimensions, setPreviewDimensions] = useState({ width: 0, height: 0 });
  const [savedConfirmation, setSavedConfirmation] = useState<string | null>(null);
  const [upscaleProgress, setUpscaleProgress] = useState<UpscaleProgress | null>(null);

  // Saved projects (IndexedDB) & Export Hygiene
  const [savedProjects, setSavedProjects] = useState<SavedPhotoSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | undefined>(undefined);
  const [isSavingForLater, setIsSavingForLater] = useState(false);
  const [neverCropOnSave, setNeverCropOnSave] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compareOriginalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const upscalerRef = useRef<UpscalerClient | null>(null);
  const renderRafRef = useRef<number | null>(null);
  const faceDetectGenerationRef = useRef(0);

  // Live fidelity-protected + background-composited pixel source
  const activeSourceCanvas = useMemo(() => {
    const base = workingBaseCanvas || originalCanvas;
    if (!base) return null;

    const fidelityCanvas =
      upscaledCanvas && base
        ? buildFidelityProtectedCanvas(
            upscaledCanvas,
            base,
            faceBoxes,
            settings.faceBlend,
            truthHistory.strokes
          )
        : base;

    if (backgroundMode !== 'none' && segmentation) {
      return compositeBackgroundOnCanvas(fidelityCanvas, segmentation, backgroundMode, {
        blurStrength: backgroundBlurStrength,
        customBgCanvas,
      });
    }

    return fidelityCanvas;
  }, [
    workingBaseCanvas,
    originalCanvas,
    upscaledCanvas,
    faceBoxes,
    settings.faceBlend,
    truthHistory.strokes,
    backgroundMode,
    segmentation,
    backgroundBlurStrength,
    customBgCanvas,
  ]);

  useEffect(() => {
    upscalerRef.current = new UpscalerClient();
    listSavedPhotoProjects()
      .then((items) => setSavedProjects(items))
      .catch(() => {});
    return () => {
      upscalerRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeFocusedTool]);

  const pushHistory = useCallback(() => {
    setHistory((stack) => [
      ...stack.slice(-24),
      {
        settings: cloneSettings(settings),
        workingBaseCanvas,
        upscaledCanvas,
        upscaleRecord,
        backgroundMode,
        backgroundBlurStrength,
        customBgCanvas,
        hasRestoredPhoto,
      },
    ]);
  }, [
    settings,
    workingBaseCanvas,
    upscaledCanvas,
    upscaleRecord,
    backgroundMode,
    backgroundBlurStrength,
    customBgCanvas,
    hasRestoredPhoto,
  ]);

  // Load a new source canvas and run instant local analysis
  const initializeWithCanvas = useCallback(
    (canvas: HTMLCanvasElement, name: string) => {
      upscalerRef.current?.cancel();
      setUpscaleProgress(null);
      setOriginalCanvas(canvas);
      setWorkingBaseCanvas(canvas);
      setUpscaledCanvas(null);
      setUpscaleRecord(null);
      setPhotoName(name);
      setActiveProjectId(undefined);
      setSettings(createDefaultSettings());
      setHistory([]);
      setTruthHistory(createEmptyTruthHistory());
      setEraseHistory(createEmptyTruthHistory());
      setFaceBoxes([]);
      setSegmentation(null);
      setBackgroundMode('none');
      setBackgroundBlurStrength(55);
      setCustomBgCanvas(null);
      setHasRestoredPhoto(false);
      setRemoveNotice(null);
      setToolBusyMessage(null);
      setActiveFocusedTool(null);
      setIsCropMode(false);
      setIsTruthBrushMode(false);
      setIsShowingOriginal(false);
      setCompareBeforeAfter(false);
      setIsMoreToolsOpen(false);
      setActionFeedback(null);
      setCommandConfirmation(null);
      setSavedConfirmation(null);

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const result = analysePhoto(imgData.data, canvas.width, canvas.height);
        setAnalysis(result);
      }

      // Silently run face detection in the background so faces stay natural
      const gen = ++faceDetectGenerationRef.current;
      detectFacesInCanvas(canvas)
        .then((boxes) => {
          if (faceDetectGenerationRef.current === gen) {
            setFaceBoxes(boxes);
          }
        })
        .catch(() => {});
    },
    []
  );

  const handleLoadSamplePhoto = useCallback(() => {
    const sample = createSamplePhotoCanvas(1200, 840);
    initializeWithCanvas(sample, 'coastal-garden-sample.jpg');
  }, [initializeWithCanvas]);

  // Support ?autostart=1 and ?demo=upscaled query params for fast direct inspection
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const sample = createSamplePhotoCanvas(1200, 840);
      initializeWithCanvas(sample, 'coastal-garden-sample.jpg');
      if (params.get('demo') === 'upscaled') {
        const up = document.createElement('canvas');
        up.width = 2400;
        up.height = 1680;
        const ctx = up.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(sample, 0, 0, up.width, up.height);
        }
        setUpscaledCanvas(up);
        setUpscaleRecord({
          scale: 2,
          modelId: 'span-2x',
          presetLabel: 'a big poster',
          provider: 'wasm',
          printFinishApplied: true,
        });
        setSettings((prev) => ({
          ...prev,
          printFinish: true,
          microClarity: 20,
          printGrain: 1.5,
        }));
      }
    }
  }, [initializeWithCanvas]);

  // Render preview canvas whenever source, settings, overlays, or active focused tool changes
  useEffect(() => {
    if (!activeSourceCanvas) return;

    if (renderRafRef.current !== null) {
      cancelAnimationFrame(renderRafRef.current);
    }

    renderRafRef.current = requestAnimationFrame(() => {
      renderRafRef.current = null;
      const target = previewCanvasRef.current;
      if (!target) return;

      const sourceForPreview =
        isShowingOriginal && originalCanvas ? originalCanvas : activeSourceCanvas;

      const rendered = renderToCanvas(sourceForPreview, target, settings, {
        ignoreCrop: isCropMode,
        maxDimension: PREVIEW_MAX_DIM,
        originalOnly: isShowingOriginal,
      });

      // Preserve pre-enlarge "Fix a weird spot" strokes in preview
      if (
        rendered &&
        !isShowingOriginal &&
        !upscaledCanvas &&
        originalCanvas &&
        truthHistory.strokes.length > 0
      ) {
        const origPreview = document.createElement('canvas');
        const origRendered = renderToCanvas(originalCanvas, origPreview, settings, {
          ignoreCrop: isCropMode,
          maxDimension: PREVIEW_MAX_DIM,
          originalOnly: true,
        });
        if (
          origRendered &&
          origRendered.width === rendered.width &&
          origRendered.height === rendered.height
        ) {
          const mask = rasterizeTruthMask(
            truthHistory.strokes,
            rendered.width,
            rendered.height
          );
          const restored = applyTruthBrushRgba(rendered.data, origRendered.data, mask);
          const tCtx = target.getContext('2d');
          if (tCtx) {
            tCtx.putImageData(
              new ImageData(restored, rendered.width, rendered.height),
              0,
              0
            );
          }
        }
      }

      if (rendered) {
        setPreviewDimensions({ width: rendered.width, height: rendered.height });
      }

      // Sync the "Before" original canvas whenever split compare is active on main screen
      if (
        !activeFocusedTool &&
        compareBeforeAfter &&
        compareOriginalCanvasRef.current &&
        originalCanvas
      ) {
        renderToCanvas(originalCanvas, compareOriginalCanvasRef.current, settings, {
          ignoreCrop: isCropMode,
          maxDimension: PREVIEW_MAX_DIM,
          originalOnly: true,
        });
      }
    });

    return () => {
      if (renderRafRef.current !== null) {
        cancelAnimationFrame(renderRafRef.current);
      }
    };
  }, [
    activeSourceCanvas,
    originalCanvas,
    upscaledCanvas,
    settings,
    truthHistory.strokes,
    isShowingOriginal,
    isCropMode,
    compareBeforeAfter,
    activeFocusedTool,
  ]);

  const handleSelectFile = useCallback(
    async (file: File) => {
      try {
        const canvas = await loadImageFileToCanvas(file);
        initializeWithCanvas(canvas, file.name);
      } catch {
        setActionFeedback('That file could not be opened as a photo. Please try another.');
      }
    },
    [initializeWithCanvas]
  );

  const handleCommitSettings = useCallback(
    (next: EditSettings, feedback?: string) => {
      pushHistory();
      setSettings(cloneSettings(next));
      if (feedback) {
        setActionFeedback(feedback);
      }
      setSavedConfirmation(null);
    },
    [pushHistory]
  );

  const handleUpdateSettingsLive = useCallback(
    (updater: (prev: EditSettings) => EditSettings) => {
      setSettings((prev) => updater(prev));
      setSavedConfirmation(null);
    },
    []
  );

  const handleMakeItLookBetter = useCallback(() => {
    if (!analysis) return;
    pushHistory();
    if (settings.autoEnhanced) {
      setSettings((prev) => ({
        ...cloneSettings(prev),
        autoEnhanced: false,
        autoEnhanceStrength: 50,
        autoEnhanceProfile: null,
      }));
      setActionFeedback('Removed the one-tap brightness and colour boost.');
    } else {
      setSettings(computeAutoEnhance(settings, analysis, 50));
      setActionFeedback('Brightened and balanced.');
    }
    setSavedConfirmation(null);
  }, [analysis, pushHistory, settings]);

  const runEnlargeInternal = useCallback(
    async (
      modelId: ModelId,
      presetLabel: string,
      options?: { tileSize?: 128 | 192; applyPrintFinish?: boolean }
    ) => {
      const sourceForEnlarge = workingBaseCanvas || originalCanvas;
      if (!sourceForEnlarge || !upscalerRef.current) return;
      setIsCropMode(false);
      setSavedConfirmation(null);

      setUpscaleProgress({
        phase: 'downloading',
        percent: 4,
      });

      try {
        const result = await upscalerRef.current.upscale(sourceForEnlarge, {
          modelId,
          tileSize: options?.tileSize,
          onProgress: (p) => setUpscaleProgress(p),
        });

        pushHistory();
        setUpscaledCanvas(result.canvas);
        setUpscaleRecord({
          scale: result.scale,
          modelId,
          presetLabel,
          provider: result.provider,
          printFinishApplied: Boolean(options?.applyPrintFinish),
        });

        if (options?.applyPrintFinish) {
          setSettings((prev) => ({
            ...prev,
            printFinish: true,
            microClarity: 20,
            printGrain: 1.5,
          }));
          setActionFeedback('Ready for a big poster — clear and smooth.');
        } else {
          setActionFeedback(`Made your photo clearer for ${presetLabel}.`);
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'CANCELLED') {
          setActionFeedback('Stopped enlarging. Your photo was not changed.');
        }
      } finally {
        setUpscaleProgress(null);
      }
    },
    [workingBaseCanvas, originalCanvas, pushHistory]
  );

  const handleRunEnlarge = useCallback(
    (goal: EnlargeGoal) => {
      const quickTile: 128 | 192 = gentleMemoryMode ? 128 : 192;
      if (goal === 'messages') {
        runEnlargeInternal('span-2x', 'messages', { tileSize: quickTile });
      } else if (goal === 'frame') {
        runEnlargeInternal('clear-reality-4x', 'a frame', { tileSize: 128 });
      } else {
        runEnlargeInternal('clear-reality-4x', 'a big poster', {
          tileSize: 128,
          applyPrintFinish: true,
        });
      }
    },
    [gentleMemoryMode, runEnlargeInternal]
  );

  const handleCancelUpscale = useCallback(() => {
    upscalerRef.current?.cancel();
    setUpscaleProgress(null);
  }, []);

  // --- Intelligent Suite: 1. Change the background ---
  const ensureSegmentation = useCallback(async (): Promise<ForegroundSegmentation | null> => {
    if (segmentation) return segmentation;
    const base = workingBaseCanvas || originalCanvas;
    if (!base) return null;

    setToolBusyMessage('Finding the subject privately on your device…');
    try {
      const seg = await segmentSubjectInCanvas(base);
      setSegmentation(seg);
      return seg;
    } finally {
      setToolBusyMessage(null);
    }
  }, [segmentation, workingBaseCanvas, originalCanvas]);

  const handleSelectBackgroundMode = useCallback(
    async (mode: BackgroundEditMode) => {
      setSavedConfirmation(null);
      if (mode === 'none') {
        if (backgroundMode === 'none') return;
        pushHistory();
        setBackgroundMode('none');
        setActionFeedback('Restored the original background.');
        return;
      }

      const seg = await ensureSegmentation();
      if (!seg) return;

      pushHistory();
      setBackgroundMode(mode);
      if (mode === 'blur') {
        setActionFeedback('Softly blurred the background.');
      } else if (mode === 'white') {
        setActionFeedback('Changed the background to clean plain white.');
      } else if (mode === 'transparent') {
        setActionFeedback('Cut out the subject with a see-through background.');
      }
    },
    [backgroundMode, ensureSegmentation, pushHistory]
  );

  const handlePickBackgroundPhoto = useCallback(
    async (file: File) => {
      try {
        const bgCanvas = await loadImageFileToCanvas(file);
        const seg = await ensureSegmentation();
        if (!seg) return;
        pushHistory();
        setCustomBgCanvas(bgCanvas);
        setBackgroundMode('custom');
        setActionFeedback('Placed your new background photo behind the subject.');
        setSavedConfirmation(null);
      } catch {
        setActionFeedback('That file could not be opened as a background photo.');
      }
    },
    [ensureSegmentation, pushHistory]
  );

  // --- Intelligent Suite: 2. Remove something (Two-Speed Smart Erase) ---
  const handleRunQuickErase = useCallback(() => {
    const base = workingBaseCanvas || originalCanvas;
    if (!base || eraseHistory.strokes.length === 0) return;

    setRemoveNotice(null);
    setToolBusyMessage('Erasing privately on your device…');

    // Run on next animation frame so the calm indicator paints cleanly
    requestAnimationFrame(() => {
      try {
        pushHistory();
        const cleaned = runQuickEraseOnCanvas(base, eraseHistory.strokes);
        setWorkingBaseCanvas(cleaned);
        setUpscaledCanvas(null);
        setUpscaleRecord(null);
        setSegmentation(null);
        setEraseHistory(createEmptyTruthHistory());
        setActionFeedback('Removed the marked spot.');
        setSavedConfirmation(null);
      } finally {
        setToolBusyMessage(null);
      }
    });
  }, [workingBaseCanvas, originalCanvas, eraseHistory.strokes, pushHistory]);

  const handleRunMagicErase = useCallback(async () => {
    const base = workingBaseCanvas || originalCanvas;
    if (!base || eraseHistory.strokes.length === 0) return;

    setRemoveNotice(null);
    setToolBusyMessage('Checking with the magic background helper…');
    try {
      const result = await runMagicEraseOnCanvas(base, eraseHistory.strokes);
      if (result.ok) {
        pushHistory();
        setWorkingBaseCanvas(result.canvas);
        setUpscaledCanvas(null);
        setUpscaleRecord(null);
        setSegmentation(null);
        setEraseHistory(createEmptyTruthHistory());
        setActionFeedback(result.message);
        setSavedConfirmation(null);
      } else {
        setRemoveNotice(result.message);
      }
    } finally {
      setToolBusyMessage(null);
    }
  }, [workingBaseCanvas, originalCanvas, eraseHistory.strokes, pushHistory]);

  // --- Intelligent Suite: 3. Restore an old photo ---
  const handleRunRestoreOldPhoto = useCallback(() => {
    const base = workingBaseCanvas || originalCanvas;
    if (!base) return;

    setToolBusyMessage('Cleaning up grain, dust, and faded colours on your device…');
    requestAnimationFrame(() => {
      try {
        pushHistory();
        const cleaned = runOldPhotoCleanupOnCanvas(base, faceBoxes);
        const restoredSettings = computeRestoreOldPhotoSettings(settings, analysis);
        setWorkingBaseCanvas(cleaned);
        setUpscaledCanvas(null);
        setUpscaleRecord(null);
        setSettings(restoredSettings);
        setHasRestoredPhoto(true);
        setActionFeedback(
          'Restored your photo — cleaned dust and grain, revived colours, and protected faces.'
        );
        setSavedConfirmation(null);
      } finally {
        setToolBusyMessage(null);
      }
    });
  }, [workingBaseCanvas, originalCanvas, faceBoxes, settings, analysis, pushHistory]);

  // --- Intelligent Suite: 4. Plain-English Command Box ---
  const handleOpenFocusedTool = useCallback((tool: FocusedToolId) => {
    setIsCropMode(false);
    setIsTruthBrushMode(false);
    setCompareBeforeAfter(false);
    setIsMoreToolsOpen(false);
    setRemoveNotice(null);
    setSavedConfirmation(null);
    setActiveFocusedTool(tool);
  }, []);

  const handleApplyWorkingBaseCanvas = useCallback(
    (resultCanvas: HTMLCanvasElement, feedback: string) => {
      pushHistory();
      setWorkingBaseCanvas(resultCanvas);
      setUpscaledCanvas(null);
      setUpscaleRecord(null);
      setSegmentation(null);
      setBackgroundMode('none');
      setActionFeedback(feedback);
      setSavedConfirmation(null);

      const ctx = resultCanvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const data = ctx.getImageData(0, 0, resultCanvas.width, resultCanvas.height);
        setAnalysis(analysePhoto(data.data, resultCanvas.width, resultCanvas.height));
      }
    },
    [pushHistory]
  );

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    const last = history[history.length - 1];
    setHistory((stack) => stack.slice(0, -1));
    setSettings(last.settings);
    setWorkingBaseCanvas(last.workingBaseCanvas);
    setUpscaledCanvas(last.upscaledCanvas);
    setUpscaleRecord(last.upscaleRecord);
    setBackgroundMode(last.backgroundMode);
    setBackgroundBlurStrength(last.backgroundBlurStrength);
    setCustomBgCanvas(last.customBgCanvas);
    setHasRestoredPhoto(last.hasRestoredPhoto);
    setActionFeedback('Undid your last change.');
    setCommandConfirmation(null);
    setSavedConfirmation(null);
  }, [history]);

  const handleStartOver = useCallback(() => {
    if (
      !hasNonDefaultEdits(settings) &&
      !upscaleRecord &&
      truthHistory.strokes.length === 0 &&
      backgroundMode === 'none' &&
      !hasRestoredPhoto &&
      workingBaseCanvas === originalCanvas
    ) {
      return;
    }
    pushHistory();
    setSettings(createDefaultSettings());
    setWorkingBaseCanvas(originalCanvas);
    setUpscaledCanvas(null);
    setUpscaleRecord(null);
    setTruthHistory(createEmptyTruthHistory());
    setEraseHistory(createEmptyTruthHistory());
    setBackgroundMode('none');
    setBackgroundBlurStrength(55);
    setCustomBgCanvas(null);
    setHasRestoredPhoto(false);
    setRemoveNotice(null);
    setIsCropMode(false);
    setIsTruthBrushMode(false);
    setIsShowingOriginal(false);
    setCompareBeforeAfter(false);
    setActionFeedback('Back to your original photo.');
    setCommandConfirmation(null);
    setSavedConfirmation(null);
  }, [
    pushHistory,
    settings,
    upscaleRecord,
    truthHistory.strokes.length,
    backgroundMode,
    hasRestoredPhoto,
    workingBaseCanvas,
    originalCanvas,
  ]);

  const handleRotate90 = useCallback(() => {
    pushHistory();
    const nextRot = ((settings.geometry.rotate90 + 90) % 360) as 0 | 90 | 180 | 270;
    setSettings((prev) => ({
      ...prev,
      geometry: { ...prev.geometry, rotate90: nextRot },
    }));
    setActionFeedback('Turned your photo.');
    setSavedConfirmation(null);
  }, [pushHistory, settings]);

  const handleRunPlainCommand = useCallback(
    (rawText: string) => {
      const parsed = parsePlainEnglishCommand(rawText);
      setSavedConfirmation(null);

      switch (parsed.kind) {
        case 'adjust': {
          pushHistory();
          setSettings((prev) => parsed.patch(cloneSettings(prev)));
          setActionFeedback(parsed.summary);
          setCommandConfirmation(parsed.summary);
          break;
        }
        case 'auto-enhance': {
          if (analysis) {
            pushHistory();
            setSettings((prev) => computeAutoEnhance(prev, analysis));
            setActionFeedback(parsed.summary);
            setCommandConfirmation(parsed.summary);
          }
          break;
        }
        case 'background': {
          handleOpenFocusedTool('background');
          setCommandConfirmation(parsed.summary);
          if (parsed.mode === 'open') {
            setActionFeedback(parsed.summary);
          } else {
            void handleSelectBackgroundMode(parsed.mode);
          }
          break;
        }
        case 'enlarge': {
          setActionFeedback(parsed.summary);
          setCommandConfirmation(parsed.summary);
          handleRunEnlarge(parsed.goal);
          break;
        }
        case 'remove': {
          handleOpenFocusedTool('remove');
          setActionFeedback(parsed.summary);
          setCommandConfirmation(parsed.summary);
          break;
        }
        case 'restore': {
          handleOpenFocusedTool('restore');
          setCommandConfirmation(parsed.summary);
          handleRunRestoreOldPhoto();
          break;
        }
        case 'rotate': {
          handleRotate90();
          setCommandConfirmation(parsed.summary);
          break;
        }
        case 'crop': {
          if (parsed.square && activeSourceCanvas) {
            pushHistory();
            const aspect = activeSourceCanvas.width / activeSourceCanvas.height;
            const crop: CropRect =
              aspect > 1
                ? { x: (1 - 1 / aspect) / 2, y: 0, width: 1 / aspect, height: 1 }
                : { x: 0, y: (1 - aspect) / 2, width: 1, height: aspect };
            setSettings((prev) => ({
              ...prev,
              geometry: { ...prev.geometry, crop },
            }));
            setActionFeedback(parsed.summary);
            setCommandConfirmation(parsed.summary);
          } else {
            setIsTruthBrushMode(false);
            setCompareBeforeAfter(false);
            setIsCropMode(true);
            setActionFeedback(parsed.summary);
            setCommandConfirmation(parsed.summary);
          }
          break;
        }
        case 'undo': {
          handleUndo();
          break;
        }
        case 'reset': {
          handleStartOver();
          break;
        }
        case 'unknown': {
          setActionFeedback(parsed.summary);
          setCommandConfirmation(parsed.summary);
          break;
        }
      }
    },
    [
      activeSourceCanvas,
      analysis,
      handleOpenFocusedTool,
      handleRotate90,
      handleRunEnlarge,
      handleRunRestoreOldPhoto,
      handleSelectBackgroundMode,
      handleStartOver,
      handleUndo,
      pushHistory,
    ]
  );

  // Existing Spot brush / Compare / Crop handlers
  const handleCommitTruthStroke = useCallback((stroke: TruthStroke) => {
    setTruthHistory((prev) => pushTruthStroke(prev, stroke));
    setActionFeedback('Restored the original spot.');
    setSavedConfirmation(null);
  }, []);

  const handleUndoTruthStroke = useCallback(() => {
    setTruthHistory((prev) => undoTruthStroke(prev));
    setActionFeedback('Undid the last brush stroke.');
    setSavedConfirmation(null);
  }, []);

  const handleClearTruthStrokes = useCallback(() => {
    setTruthHistory((prev) => clearTruthStrokes(prev));
    setActionFeedback('Cleared all brushed spots.');
    setSavedConfirmation(null);
  }, []);

  const handleToggleCompare = useCallback(
    (enabled: boolean) => {
      if (enabled === compareBeforeAfter) return;
      if (enabled) {
        setIsCropMode(false);
        setIsTruthBrushMode(false);
        setIsMoreToolsOpen(false);
        setActionFeedback(
          'Drag the middle handle left or right to compare before and after.'
        );
      } else {
        setActionFeedback('Returned to normal view.');
      }
      setCompareBeforeAfter(enabled);
    },
    [compareBeforeAfter]
  );

  const handleNudgeStraighten = useCallback(
    (deltaDeg: number) => {
      pushHistory();
      setSettings((prev) => ({
        ...prev,
        geometry: {
          ...prev.geometry,
          straighten: clamp(prev.geometry.straighten + deltaDeg, -45, 45),
        },
      }));
      setActionFeedback(
        deltaDeg < 0 ? 'Tilted slightly left.' : 'Tilted slightly right.'
      );
      setSavedConfirmation(null);
    },
    [pushHistory]
  );

  const handleResetCrop = useCallback(() => {
    pushHistory();
    setSettings((prev) => ({
      ...prev,
      geometry: createDefaultGeometry(),
    }));
    setActionFeedback('Restored the full edges of your photo.');
    setSavedConfirmation(null);
  }, [pushHistory]);

  const handleUpdateCropLive = useCallback((crop: CropRect) => {
    setSettings((prev) => ({
      ...prev,
      geometry: { ...prev.geometry, crop },
    }));
  }, []);

  const handleCommitCrop = useCallback(
    (crop: CropRect, feedback?: string) => {
      pushHistory();
      setSettings((prev) => ({
        ...prev,
        geometry: { ...prev.geometry, crop },
      }));
      if (feedback) {
        setActionFeedback(feedback);
      }
      setSavedConfirmation(null);
    },
    [pushHistory]
  );

  const exportWithAllEdits = useCallback(
    async (options: ExportOptions, overrideCanvas?: HTMLCanvasElement) => {
      const sourceToExport = overrideCanvas || activeSourceCanvas;
      if (!sourceToExport) return;

      const isCropped =
        settings.geometry.crop.x > 0.001 ||
        settings.geometry.crop.y > 0.001 ||
        settings.geometry.crop.width < 0.999 ||
        settings.geometry.crop.height < 0.999;

      const safeFrameAspect =
        neverCropOnSave && isCropped && !overrideCanvas
          ? (sourceToExport.width * settings.geometry.crop.width) /
            Math.max(1, sourceToExport.height * settings.geometry.crop.height)
          : null;

      if (overrideCanvas) {
        await exportPhotoWithHygiene(overrideCanvas, createDefaultSettings(), {
          ...options,
          neverCrop: false,
          stripCameraMetadata: true,
        });
        return;
      }

      if (!upscaledCanvas && originalCanvas && truthHistory.strokes.length > 0) {
        const editedFull = document.createElement('canvas');
        const origFull = document.createElement('canvas');
        const renderedEdited = renderToCanvas(sourceToExport, editedFull, settings, {
          ignoreCrop: neverCropOnSave,
        });
        const renderedOrig = renderToCanvas(originalCanvas, origFull, settings, {
          ignoreCrop: neverCropOnSave,
          originalOnly: true,
        });

        if (
          renderedEdited &&
          renderedOrig &&
          renderedEdited.width === renderedOrig.width &&
          renderedEdited.height === renderedOrig.height
        ) {
          const mask = rasterizeTruthMask(
            truthHistory.strokes,
            renderedEdited.width,
            renderedEdited.height
          );
          const blended = applyTruthBrushRgba(
            renderedEdited.data,
            renderedOrig.data,
            mask
          );
          const ctx = editedFull.getContext('2d');
          if (ctx) {
            ctx.putImageData(
              new ImageData(blended, renderedEdited.width, renderedEdited.height),
              0,
              0
            );
          }
          await exportPhotoWithHygiene(editedFull, createDefaultSettings(), {
            ...options,
            neverCrop: neverCropOnSave,
            safeFrameAspect,
            stripCameraMetadata: true,
          });
          return;
        }
      }

      await exportPhotoWithHygiene(sourceToExport, settings, {
        ...options,
        neverCrop: neverCropOnSave,
        safeFrameAspect,
        stripCameraMetadata: true,
      });
    },
    [
      activeSourceCanvas,
      neverCropOnSave,
      originalCanvas,
      settings,
      truthHistory.strokes,
      upscaledCanvas,
    ]
  );

  const handleQuickSavePhoto = useCallback(
    async (overrideCanvas?: HTMLCanvasElement) => {
      const autoFormat =
        backgroundMode === 'transparent' && !overrideCanvas ? 'image/png' : 'image/jpeg';
      await exportWithAllEdits(
        {
          format: autoFormat,
          quality: 0.94,
          dpi: 300,
          filename: photoName || 'details-matter-photo',
        },
        overrideCanvas
      );
      const message = 'Saved! Check your Downloads or Photos folder.';
      setSavedConfirmation(message);
      setActionFeedback(message);
    },
    [backgroundMode, exportWithAllEdits, photoName]
  );

  const handleCustomExportPhoto = useCallback(
    async (options: ExportOptions) => {
      await exportWithAllEdits(options);
      const message = 'Saved! Check your Downloads or Photos folder.';
      setSavedConfirmation(message);
      setActionFeedback(message);
      setIsMoreToolsOpen(false);
    },
    [exportWithAllEdits]
  );

  const handleSaveForLater = useCallback(async () => {
    if (!activeSourceCanvas) return;
    setIsSavingForLater(true);
    try {
      const saved = await savePhotoProjectForLater({
        id: activeProjectId,
        name: photoName || 'My photo',
        sourceCanvas: activeSourceCanvas,
        previewCanvas: previewCanvasRef.current,
        settings,
      });
      setActiveProjectId(saved.id);
      const refreshed = await listSavedPhotoProjects();
      setSavedProjects(refreshed);
      const msg = 'Saved to My Saved Photos on this device so you can finish later.';
      setSavedConfirmation(msg);
      setActionFeedback(msg);
    } catch {
      setActionFeedback(
        'Could not save a draft in this browser. You can still use Save Photo above.'
      );
    } finally {
      setIsSavingForLater(false);
    }
  }, [activeProjectId, activeSourceCanvas, photoName, settings]);

  const handleOpenSavedProject = useCallback(async (id: string) => {
    try {
      const loaded = await loadSavedPhotoProject(id);
      if (!loaded) return;
      initializeWithCanvas(loaded.canvas, loaded.project.name);
      setActiveProjectId(loaded.project.id);
      setSettings(loaded.project.settings);
      setActionFeedback('Reopened your saved photo right where you left off.');
    } catch {
      setActionFeedback('Could not reopen that saved photo.');
    }
  }, [initializeWithCanvas]);

  const handleDeleteSavedProject = useCallback(async (id: string) => {
    try {
      await deleteSavedPhotoProject(id);
      setSavedProjects((prev) => prev.filter((item) => item.id !== id));
      if (activeProjectId === id) {
        setActiveProjectId(undefined);
      }
    } catch {
      // Ignore deletion errors silently
    }
  }, [activeProjectId]);

  const handleReturnHome = useCallback(() => {
    upscalerRef.current?.cancel();
    setUpscaleProgress(null);
    setOriginalCanvas(null);
    setWorkingBaseCanvas(null);
    setUpscaledCanvas(null);
    setUpscaleRecord(null);
    setActiveFocusedTool(null);
    setIsCropMode(false);
    setIsTruthBrushMode(false);
    setCompareBeforeAfter(false);
    setIsMoreToolsOpen(false);
    listSavedPhotoProjects()
      .then((items) => setSavedProjects(items))
      .catch(() => {});
  }, []);

  const hasPhoto = Boolean(activeSourceCanvas);
  const editsExist =
    hasNonDefaultEdits(settings) ||
    backgroundMode !== 'none' ||
    hasRestoredPhoto ||
    workingBaseCanvas !== originalCanvas;

  // Batch photo fixer (accessible straight from the welcome screen)
  if (activeFocusedTool === 'batch') {
    return (
      <>
        <OfflineIndicator />
        <BatchFixTool onBack={() => setActiveFocusedTool(null)} />
      </>
    );
  }

  // Lazy-loaded Creative Studio ("Add text or make a collage")
  if (hasPhoto && activeSourceCanvas && activeFocusedTool === 'creative') {
    return (
      <>
        <OfflineIndicator />
        <React.Suspense
          fallback={
            <div className="min-h-screen bg-[#FAF9F6] text-[#1A1918] flex flex-col items-center justify-center p-8 text-center gap-4">
              <div
                className="h-10 w-10 rounded-full border-4 border-[#DDD7CA] border-t-[#1F5C44] animate-spin"
                aria-hidden="true"
              />
              <p className="font-serif text-2xl font-semibold text-[#1A1918]">
                Opening words, collage &amp; frame studio…
              </p>
            </div>
          }
        >
          <LazyCreativeStudioTool
            baseCanvas={activeSourceCanvas}
            canUndo={history.length > 0}
            actionFeedback={actionFeedback}
            savedConfirmation={savedConfirmation}
            onApplyCreativeCanvas={handleApplyWorkingBaseCanvas}
            onUndo={handleUndo}
            onSavePhoto={handleQuickSavePhoto}
            onBack={() => {
              setIsShowingOriginal(false);
              setActiveFocusedTool(null);
            }}
          />
        </React.Suspense>
      </>
    );
  }

  // Calm, focused single-tool workspaces for everyday fixes & Intelligent Editing Suite
  if (hasPhoto && activeSourceCanvas && activeFocusedTool === 'add-person') {
    return (
      <>
        <OfflineIndicator />
        <AddPersonTool
          baseCanvas={activeSourceCanvas}
          originalCanvas={originalCanvas}
          isShowingOriginal={isShowingOriginal}
          canUndo={history.length > 0}
          actionFeedback={actionFeedback}
          savedConfirmation={savedConfirmation}
          onApplyComposite={handleApplyWorkingBaseCanvas}
          onHoldOriginalStart={() => setIsShowingOriginal(true)}
          onHoldOriginalEnd={() => setIsShowingOriginal(false)}
          onUndo={handleUndo}
          onSavePhoto={handleQuickSavePhoto}
          onBack={() => {
            setIsShowingOriginal(false);
            setActiveFocusedTool(null);
          }}
        />
      </>
    );
  }

  if (hasPhoto && activeSourceCanvas && activeFocusedTool === 'fix-eyes') {
    return (
      <FixEyesTool
        baseCanvas={activeSourceCanvas}
        originalCanvas={originalCanvas}
        initialMainFaces={faceBoxes}
        isShowingOriginal={isShowingOriginal}
        canUndo={history.length > 0}
        actionFeedback={actionFeedback}
        savedConfirmation={savedConfirmation}
        onApplyFaceFix={handleApplyWorkingBaseCanvas}
        onHoldOriginalStart={() => setIsShowingOriginal(true)}
        onHoldOriginalEnd={() => setIsShowingOriginal(false)}
        onUndo={handleUndo}
        onSavePhoto={handleQuickSavePhoto}
        onBack={() => {
          setIsShowingOriginal(false);
          setActiveFocusedTool(null);
        }}
      />
    );
  }

  if (hasPhoto && activeSourceCanvas && activeFocusedTool === 'tidy') {
    return (
      <TidyBrushTool
        baseCanvas={activeSourceCanvas}
        originalCanvas={originalCanvas}
        isShowingOriginal={isShowingOriginal}
        canUndo={history.length > 0}
        actionFeedback={actionFeedback}
        savedConfirmation={savedConfirmation}
        onApplyTidyCanvas={handleApplyWorkingBaseCanvas}
        onHoldOriginalStart={() => setIsShowingOriginal(true)}
        onHoldOriginalEnd={() => setIsShowingOriginal(false)}
        onUndo={handleUndo}
        onSavePhoto={handleQuickSavePhoto}
        onBack={() => {
          setIsShowingOriginal(false);
          setActiveFocusedTool(null);
        }}
      />
    );
  }

  if (
    hasPhoto &&
    (activeFocusedTool === 'background' ||
      activeFocusedTool === 'remove' ||
      activeFocusedTool === 'restore')
  ) {
    return (
      <FocusedToolView
        tool={activeFocusedTool}
        previewCanvasRef={previewCanvasRef}
        isShowingOriginal={isShowingOriginal}
        canUndo={history.length > 0}
        actionFeedback={actionFeedback}
        savedConfirmation={savedConfirmation}
        isBusy={toolBusyMessage !== null || upscaleProgress !== null}
        busyMessage={toolBusyMessage}
        backgroundMode={backgroundMode}
        backgroundBlurStrength={backgroundBlurStrength}
        hasCustomBackground={Boolean(customBgCanvas)}
        onSelectBackgroundMode={handleSelectBackgroundMode}
        onChangeBackgroundBlur={(strength) => {
          setBackgroundBlurStrength(strength);
          setSavedConfirmation(null);
        }}
        onPickBackgroundPhoto={handlePickBackgroundPhoto}
        eraseStrokes={eraseHistory.strokes}
        eraseBrushRadius={eraseBrushRadius}
        canUndoEraseStroke={eraseHistory.undoStack.length > 0}
        removeNotice={removeNotice}
        onChangeEraseBrushRadius={setEraseBrushRadius}
        onCommitEraseStroke={(stroke) => {
          setEraseHistory((prev) => pushTruthStroke(prev, stroke));
          setRemoveNotice(null);
        }}
        onUndoEraseStroke={() =>
          setEraseHistory((prev) => undoTruthStroke(prev))
        }
        onClearEraseStrokes={() =>
          setEraseHistory((prev) => clearTruthStrokes(prev))
        }
        onRunQuickErase={handleRunQuickErase}
        onRunMagicErase={handleRunMagicErase}
        hasRestoredPhoto={hasRestoredPhoto}
        onRunRestoreOldPhoto={handleRunRestoreOldPhoto}
        onHoldOriginalStart={() => setIsShowingOriginal(true)}
        onHoldOriginalEnd={() => setIsShowingOriginal(false)}
        onUndo={handleUndo}
        onSavePhoto={handleQuickSavePhoto}
        onBack={() => {
          setIsShowingOriginal(false);
          setRemoveNotice(null);
          setActiveFocusedTool(null);
        }}
      />
    );
  }

  return (
    <>
      <OfflineIndicator />
      <MainEditor
        hasPhoto={hasPhoto}
        photoName={photoName}
        baseDimensions={{
          width: activeSourceCanvas?.width ?? 0,
          height: activeSourceCanvas?.height ?? 0,
        }}
        previewCanvasRef={previewCanvasRef}
        originalCanvasRef={compareOriginalCanvasRef}
        previewDimensions={previewDimensions}
        analysis={analysis}
        actionFeedback={actionFeedback}
        settings={settings}
        canUndo={history.length > 0}
        hasEdits={editsExist}
        isShowingOriginal={isShowingOriginal}
        compareBeforeAfter={compareBeforeAfter}
        isCropMode={isCropMode}
        isTruthBrushMode={isTruthBrushMode}
        brushRadius={brushRadius}
        truthStrokes={truthHistory.strokes}
        canUndoTruth={truthHistory.undoStack.length > 0}
        faceBoxes={faceBoxes}
        upscaleProgress={upscaleProgress}
        upscaleRecord={upscaleRecord}
        savedConfirmation={savedConfirmation}
        gentleMemoryMode={gentleMemoryMode}
        backgroundMode={backgroundMode}
        hasRestoredPhoto={hasRestoredPhoto}
        commandConfirmation={commandConfirmation}
        savedProjects={savedProjects}
        isSavingForLater={isSavingForLater}
        neverCropOnSave={neverCropOnSave}
        isDark={isDark}
        isLargeText={isLargeText}
        onToggleDark={toggleDark}
        onToggleLargeText={toggleLargeText}
        onSelectFile={handleSelectFile}
        onLoadSamplePhoto={handleLoadSamplePhoto}
        onMakeItLookBetter={handleMakeItLookBetter}
        onUpdateSettingsLive={handleUpdateSettingsLive}
        onCommitSettings={handleCommitSettings}
        onRunEnlarge={handleRunEnlarge}
        onCancelUpscale={handleCancelUpscale}
        onToggleCropMode={setIsCropMode}
        onToggleTruthBrushMode={setIsTruthBrushMode}
        onChangeBrushRadius={setBrushRadius}
        onCommitTruthStroke={handleCommitTruthStroke}
        onUndoTruthStroke={handleUndoTruthStroke}
        onClearTruthStrokes={handleClearTruthStrokes}
        onUpdateCropLive={handleUpdateCropLive}
        onCommitCrop={handleCommitCrop}
        onRotate90={handleRotate90}
        onNudgeStraighten={handleNudgeStraighten}
        onResetCrop={handleResetCrop}
        onHoldOriginalStart={() => setIsShowingOriginal(true)}
        onHoldOriginalEnd={() => setIsShowingOriginal(false)}
        onToggleCompare={handleToggleCompare}
        onUndo={handleUndo}
        onStartOver={handleStartOver}
        onSavePhoto={() => handleQuickSavePhoto()}
        onSaveForLater={handleSaveForLater}
        onOpenSavedProject={handleOpenSavedProject}
        onDeleteSavedProject={handleDeleteSavedProject}
        onToggleNeverCrop={(enabled) => {
          setNeverCropOnSave(enabled);
          setActionFeedback(
            enabled
              ? 'Never crop my photo is on — your full picture will stay intact when saved.'
              : 'Normal crop mode restored.'
          );
        }}
        onOpenBatchFix={() => setActiveFocusedTool('batch')}
        onReturnHome={handleReturnHome}
        onOpenMoreTools={() => setIsMoreToolsOpen(true)}
        onToggleGentleMemoryMode={(enabled) => {
          setGentleMemoryMode(enabled);
          setActionFeedback(
            enabled
              ? 'Turned on gentler memory mode.'
              : 'Returned to standard speed.'
          );
        }}
        onOpenFocusedTool={handleOpenFocusedTool}
        onRunPlainCommand={handleRunPlainCommand}
      />

      <MoreToolsSheet
        isOpen={isMoreToolsOpen}
        photoName={photoName}
        settings={settings}
        compareBeforeAfter={compareBeforeAfter}
        isBusy={upscaleProgress !== null}
        neverCropOnSave={neverCropOnSave}
        onToggleNeverCrop={setNeverCropOnSave}
        onClose={() => setIsMoreToolsOpen(false)}
        onToggleCompare={handleToggleCompare}
        onUpdateSettingsLive={handleUpdateSettingsLive}
        onCommitSettings={handleCommitSettings}
        onExportPhoto={handleCustomExportPhoto}
      />
    </>
  );
};
