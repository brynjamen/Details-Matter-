import React, { useRef } from 'react';
import type { CropRect } from '../engine/types';
import { clamp } from '../engine/math';

interface CropOverlayProps {
  crop: CropRect;
  onChange: (next: CropRect) => void;
  onCommit?: (next: CropRect) => void;
  aspectRatio?: number | null; // width / height in normalized image pixels
  imageWidth: number;
  imageHeight: number;
  theme?: 'easy' | 'studio';
}

type DragHandle = 'nw' | 'ne' | 'sw' | 'se' | 'move';

const MIN_SIZE = 0.12;

export const CropOverlay: React.FC<CropOverlayProps> = ({
  crop,
  onChange,
  onCommit,
  aspectRatio = null,
  imageWidth,
  imageHeight,
  theme = 'easy',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
    latestCrop: CropRect;
  } | null>(null);

  const imgAspect = imageWidth > 0 && imageHeight > 0 ? imageWidth / imageHeight : 1;

  const constrainAspect = (
    rect: CropRect,
    handle: DragHandle
  ): CropRect => {
    if (!aspectRatio || handle === 'move') return rect;
    // Convert desired pixel aspectRatio into normalized width/height ratio
    const normRatio = aspectRatio / imgAspect;
    let w = rect.width;
    let h = w / normRatio;

    if (h > 1) {
      h = 1;
      w = h * normRatio;
    }
    if (w > 1) {
      w = 1;
      h = w / normRatio;
    }

    let x = rect.x;
    let y = rect.y;
    if (handle === 'nw' || handle === 'sw') {
      x = rect.x + rect.width - w;
    }
    if (handle === 'nw' || handle === 'ne') {
      y = rect.y + rect.height - h;
    }

    x = clamp(x, 0, 1 - w);
    y = clamp(y, 0, 1 - h);
    return { x, y, width: w, height: h };
  };

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement | HTMLButtonElement>,
    handle: DragHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      latestCrop: { ...crop },
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement | HTMLButtonElement>) => {
    const state = dragStateRef.current;
    const container = containerRef.current;
    if (!state || !container) return;

    const bounds = container.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const dx = (e.clientX - state.startX) / bounds.width;
    const dy = (e.clientY - state.startY) / bounds.height;
    const sc = state.startCrop;
    let next: CropRect = { ...sc };

    if (state.handle === 'move') {
      next.x = clamp(sc.x + dx, 0, 1 - sc.width);
      next.y = clamp(sc.y + dy, 0, 1 - sc.height);
    } else {
      const right = sc.x + sc.width;
      const bottom = sc.y + sc.height;

      if (state.handle === 'nw') {
        const nx = clamp(sc.x + dx, 0, right - MIN_SIZE);
        const ny = clamp(sc.y + dy, 0, bottom - MIN_SIZE);
        next = { x: nx, y: ny, width: right - nx, height: bottom - ny };
      } else if (state.handle === 'ne') {
        const nRight = clamp(right + dx, sc.x + MIN_SIZE, 1);
        const ny = clamp(sc.y + dy, 0, bottom - MIN_SIZE);
        next = { x: sc.x, y: ny, width: nRight - sc.x, height: bottom - ny };
      } else if (state.handle === 'sw') {
        const nx = clamp(sc.x + dx, 0, right - MIN_SIZE);
        const nBottom = clamp(bottom + dy, sc.y + MIN_SIZE, 1);
        next = { x: nx, y: sc.y, width: right - nx, height: nBottom - sc.y };
      } else if (state.handle === 'se') {
        const nRight = clamp(right + dx, sc.x + MIN_SIZE, 1);
        const nBottom = clamp(bottom + dy, sc.y + MIN_SIZE, 1);
        next = { x: sc.x, y: sc.y, width: nRight - sc.x, height: nBottom - sc.y };
      }

      next = constrainAspect(next, state.handle);
    }

    state.latestCrop = next;
    onChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement | HTMLButtonElement>) => {
    const state = dragStateRef.current;
    if (!state) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const finalCrop = state.latestCrop;
    dragStateRef.current = null;
    onCommit?.(finalCrop);
  };

  const accentBorder =
    theme === 'easy' ? 'border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]' : 'border-white';
  const cornerBg =
    theme === 'easy'
      ? 'bg-white border-2 border-[#1F5C44] shadow-md'
      : 'bg-white border-2 border-blue-500 shadow-md';

  const leftPct = `${crop.x * 100}%`;
  const topPct = `${crop.y * 100}%`;
  const widthPct = `${crop.width * 100}%`;
  const heightPct = `${crop.height * 100}%`;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 select-none touch-none overflow-hidden"
      aria-label="Crop frame area"
    >
      {/* Dimmed exterior masks */}
      <div
        className="absolute left-0 right-0 top-0 bg-black/55 pointer-events-none"
        style={{ height: topPct }}
      />
      <div
        className="absolute left-0 right-0 bottom-0 bg-black/55 pointer-events-none"
        style={{ top: `${(crop.y + crop.height) * 100}%` }}
      />
      <div
        className="absolute left-0 bg-black/55 pointer-events-none"
        style={{ top: topPct, height: heightPct, width: leftPct }}
      />
      <div
        className="absolute right-0 bg-black/55 pointer-events-none"
        style={{
          top: topPct,
          height: heightPct,
          left: `${(crop.x + crop.width) * 100}%`,
        }}
      />

      {/* Draggable crop selection box */}
      <div
        role="group"
        aria-label="Drag to reposition crop area"
        onPointerDown={(e) => handlePointerDown(e, 'move')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className={`absolute cursor-move border-2 ${accentBorder}`}
        style={{
          left: leftPct,
          top: topPct,
          width: widthPct,
          height: heightPct,
        }}
      >
        {/* Subtle rule-of-thirds guides */}
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/40" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/40" />
          <div className="absolute top-1/3 left-0 right-0 h-px bg-white/40" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-white/40" />
        </div>

        {/* Large 44px touch-friendly corner handles */}
        {(
          [
            { id: 'nw', pos: '-left-5 -top-5 cursor-nwse-resize', label: 'Drag top-left crop corner' },
            { id: 'ne', pos: '-right-5 -top-5 cursor-nesw-resize', label: 'Drag top-right crop corner' },
            { id: 'sw', pos: '-left-5 -bottom-5 cursor-nesw-resize', label: 'Drag bottom-left crop corner' },
            { id: 'se', pos: '-right-5 -bottom-5 cursor-nwse-resize', label: 'Drag bottom-right crop corner' },
          ] as const
        ).map((corner) => (
          <button
            key={corner.id}
            type="button"
            aria-label={corner.label}
            onPointerDown={(e) => handlePointerDown(e, corner.id)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className={`absolute ${corner.pos} flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white`}
          >
            <span className={`block h-6 w-6 rounded-full ${cornerBg}`} />
          </button>
        ))}
      </div>
    </div>
  );
};
