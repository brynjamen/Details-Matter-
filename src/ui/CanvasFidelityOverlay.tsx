import React, { useEffect, useRef } from 'react';
import type { FaceBox } from '../ai/faceLock';
import type { TruthPoint, TruthStroke } from '../engine/truthBrush';
import type { CropRect } from '../engine/types';

interface CanvasFidelityOverlayProps {
  /** Whether pointer drawing for Truth Brush / "Fix a weird spot" is active */
  brushActive: boolean;
  brushRadius: number; // normalized 0.02..0.12
  strokes: TruthStroke[];
  showMaskOverlay: boolean;
  /** Optional Pro Studio Face Protection bounding boxes */
  faceBoxes?: FaceBox[];
  showFaceBoxes?: boolean;
  /** Optional Pro Studio Poster Crop aspect-ratio guide */
  posterCropGuide?: CropRect | null;
  posterGuideLabel?: string | null;
  onCommitStroke: (stroke: TruthStroke) => void;
}

export const CanvasFidelityOverlay: React.FC<CanvasFidelityOverlayProps> = ({
  brushActive,
  brushRadius,
  strokes,
  showMaskOverlay,
  faceBoxes = [],
  showFaceBoxes = false,
  posterCropGuide = null,
  posterGuideLabel = null,
  onCommitStroke,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const activePointsRef = useRef<TruthPoint[] | null>(null);
  const cursorRef = useRef<{ x: number; y: number } | null>(null);

  const redrawOverlay = () => {
    const canvas = maskCanvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    const shouldDrawStrokes =
      showMaskOverlay || (brushActive && activePointsRef.current !== null);
    if (shouldDrawStrokes) {
      const minDim = Math.min(w, h);
      const allStrokes: TruthStroke[] = [...strokes];
      if (activePointsRef.current && activePointsRef.current.length > 0) {
        allStrokes.push({
          points: activePointsRef.current,
          radius: brushRadius,
          softness: 0.5,
        });
      }

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Draw translucent amber mask overlay on a temporary buffer so overlapping strokes stay uniform
      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tCtx = tmp.getContext('2d');
      if (tCtx) {
        tCtx.lineCap = 'round';
        tCtx.lineJoin = 'round';
        tCtx.strokeStyle = '#F59E0B';
        tCtx.fillStyle = '#F59E0B';

        for (const stroke of allStrokes) {
          const pxRadius = Math.max(4, stroke.radius * minDim);
          tCtx.lineWidth = pxRadius * 2;
          if (stroke.points.length === 1) {
            tCtx.beginPath();
            tCtx.arc(
              stroke.points[0].x * w,
              stroke.points[0].y * h,
              pxRadius,
              0,
              Math.PI * 2
            );
            tCtx.fill();
          } else if (stroke.points.length > 1) {
            tCtx.beginPath();
            tCtx.moveTo(stroke.points[0].x * w, stroke.points[0].y * h);
            for (let i = 1; i < stroke.points.length; i++) {
              tCtx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
            }
            tCtx.stroke();
          }
        }
        ctx.globalAlpha = showMaskOverlay ? 0.46 : 0.32;
        ctx.drawImage(tmp, 0, 0);
      }
      ctx.restore();
    }

    // Draw live brush cursor ring when hovering/painting
    if (brushActive && cursorRef.current) {
      const minDim = Math.min(w, h);
      const rPx = Math.max(6, brushRadius * minDim);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cursorRef.current.x, cursorRef.current.y, rPx, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cursorRef.current.x, cursorRef.current.y, Math.max(1, rPx - 2), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(17, 18, 20, 0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  };

  useEffect(() => {
    redrawOverlay();
  });

  const toNormalized = (e: React.PointerEvent<HTMLDivElement>): TruthPoint | null => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    cursorRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!brushActive) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNormalized(e);
    if (!pt) return;
    activePointsRef.current = [pt];
    redrawOverlay();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!brushActive) return;
    const pt = toNormalized(e);
    if (!pt) return;
    if (activePointsRef.current) {
      const last = activePointsRef.current[activePointsRef.current.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.004) {
        activePointsRef.current.push(pt);
      }
    }
    redrawOverlay();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!brushActive || !activePointsRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const pts = activePointsRef.current;
    activePointsRef.current = null;
    onCommitStroke({
      points: pts,
      radius: brushRadius,
      softness: 0.5,
    });
    redrawOverlay();
  };

  const hasAnyVisual =
    brushActive ||
    showMaskOverlay ||
    (showFaceBoxes && faceBoxes.length > 0) ||
    Boolean(posterCropGuide);

  if (!hasAnyVisual) return null;

  return (
    <div
      ref={containerRef}
      data-testid="fidelity-overlay"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        cursorRef.current = null;
        redrawOverlay();
      }}
      className={`absolute inset-0 select-none overflow-hidden ${
        brushActive ? 'cursor-crosshair touch-none pointer-events-auto' : 'pointer-events-none'
      }`}
      aria-label={brushActive ? 'Paint over areas to restore original detail' : undefined}
    >
      {/* Amber Truth Brush mask & brush cursor canvas */}
      <canvas
        ref={maskCanvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
        aria-hidden="true"
      />

      {/* Protected face frames */}
      {showFaceBoxes &&
        faceBoxes.map((box, idx) => (
          <div
            key={`face-box-${idx}`}
            data-testid="face-protection-box"
            className="pointer-events-none absolute border-2 border-emerald-400/90 rounded-[45%] shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
            }}
          >
            <span className="absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-[#143D2D]/90 px-2 py-0.5 text-xs font-medium text-white">
              Protected face
            </span>
          </div>
        ))}

      {/* Print Frame Guide Overlay */}
      {posterCropGuide && (
        <div className="pointer-events-none absolute inset-0" data-testid="poster-crop-overlay">
          {/* Dim areas outside the target print frame shape */}
          <div
            className="absolute left-0 right-0 top-0 bg-black/45"
            style={{ height: `${posterCropGuide.y * 100}%` }}
          />
          <div
            className="absolute left-0 right-0 bottom-0 bg-black/45"
            style={{ top: `${(posterCropGuide.y + posterCropGuide.height) * 100}%` }}
          />
          <div
            className="absolute left-0 bg-black/45"
            style={{
              top: `${posterCropGuide.y * 100}%`,
              height: `${posterCropGuide.height * 100}%`,
              width: `${posterCropGuide.x * 100}%`,
            }}
          />
          <div
            className="absolute right-0 bg-black/45"
            style={{
              top: `${posterCropGuide.y * 100}%`,
              height: `${posterCropGuide.height * 100}%`,
              left: `${(posterCropGuide.x + posterCropGuide.width) * 100}%`,
            }}
          />
          <div
            className="absolute border-2 border-dashed border-amber-300/95"
            style={{
              left: `${posterCropGuide.x * 100}%`,
              top: `${posterCropGuide.y * 100}%`,
              width: `${posterCropGuide.width * 100}%`,
              height: `${posterCropGuide.height * 100}%`,
            }}
          >
            {posterGuideLabel && (
              <span className="absolute bottom-2.5 right-2.5 rounded-lg bg-[#1A1918]/85 px-2.5 py-1 text-xs font-semibold text-white">
                {posterGuideLabel}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
