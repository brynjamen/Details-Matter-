import React, { useMemo, useRef, useState } from 'react';
import { buildCurveLUT, clamp } from '../engine/math';
import type { CurvePoint, ToneCurves } from '../engine/types';

type CurveChannel = keyof ToneCurves;

interface LightShadeCurveProps {
  curves: ToneCurves;
  onChange: (next: ToneCurves) => void;
  onCommit: (next: ToneCurves) => void;
}

const CHANNEL_META: Record<
  CurveChannel,
  { label: string; stroke: string; activeCls: string }
> = {
  rgb: {
    label: 'All light',
    stroke: 'var(--dm-text)',
    activeCls: 'bg-[var(--dm-accent)] text-white',
  },
  r: {
    label: 'Reds',
    stroke: '#C53030',
    activeCls: 'bg-[#C53030] text-white',
  },
  g: {
    label: 'Greens',
    stroke: '#1F5C44',
    activeCls: 'bg-[#1F5C44] text-white',
  },
  b: {
    label: 'Blues',
    stroke: '#2563EB',
    activeCls: 'bg-[#2563EB] text-white',
  },
};

export const LightShadeCurve: React.FC<LightShadeCurveProps> = ({
  curves,
  onChange,
  onCommit,
}) => {
  const [channel, setChannel] = useState<CurveChannel>('rgb');
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const latestCurvesRef = useRef(curves);
  latestCurvesRef.current = curves;

  const points = curves[channel];

  const pathD = useMemo(() => {
    const lut = buildCurveLUT(points);
    const cmds: string[] = [];
    for (let i = 0; i < 256; i += 4) {
      const x = (i / 255) * 200;
      const y = (1 - lut[i]) * 200;
      cmds.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const lastY = (1 - lut[255]) * 200;
    cmds.push(`L200,${lastY.toFixed(1)}`);
    return cmds.join(' ');
  }, [points]);

  const toNormalized = (clientX: number, clientY: number): CurvePoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((clientX - rect.left) / rect.width, 0, 1),
      y: clamp(1 - (clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = toNormalized(e.clientX, e.clientY);
    let hitIdx = -1;
    let bestDist = 0.09;
    points.forEach((p, idx) => {
      const d = Math.hypot(p.x - pt.x, p.y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        hitIdx = idx;
      }
    });

    let nextPoints: CurvePoint[];
    let targetIdx: number;

    if (hitIdx !== -1) {
      nextPoints = [...points];
      targetIdx = hitIdx;
    } else if (points.length < 7) {
      nextPoints = [...points, pt].sort((a, b) => a.x - b.x);
      targetIdx = nextPoints.findIndex((p) => p === pt);
    } else {
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingIdx(targetIdx);
    const nextCurves = { ...curves, [channel]: nextPoints };
    latestCurvesRef.current = nextCurves;
    onChange(nextCurves);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingIdx === null) return;
    const pt = toNormalized(e.clientX, e.clientY);
    const curPts = latestCurvesRef.current[channel];
    const nextPts = curPts.map((p) => ({ ...p }));

    if (draggingIdx === 0) {
      nextPts[0] = { x: 0, y: pt.y };
    } else if (draggingIdx === nextPts.length - 1) {
      nextPts[nextPts.length - 1] = { x: 1, y: pt.y };
    } else {
      const minX = nextPts[draggingIdx - 1].x + 0.04;
      const maxX = nextPts[draggingIdx + 1].x - 0.04;
      nextPts[draggingIdx] = { x: clamp(pt.x, minX, maxX), y: pt.y };
    }

    const nextCurves = { ...latestCurvesRef.current, [channel]: nextPts };
    latestCurvesRef.current = nextCurves;
    onChange(nextCurves);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingIdx === null) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDraggingIdx(null);
    onCommit(latestCurvesRef.current);
  };

  const handlePointDoubleClick = (idx: number) => {
    if (idx === 0 || idx === points.length - 1) return;
    const nextPts = points.filter((_, i) => i !== idx);
    const nextCurves = { ...curves, [channel]: nextPts };
    onChange(nextCurves);
    onCommit(nextCurves);
  };

  const handleReset = () => {
    const nextCurves = {
      ...curves,
      [channel]: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    };
    onChange(nextCurves);
    onCommit(nextCurves);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl bg-[var(--dm-surface-muted)] p-1 border border-[var(--dm-border)]">
          {(['rgb', 'r', 'g', 'b'] as CurveChannel[]).map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannel(ch)}
              className={`min-h-[38px] px-2.5 sm:px-3 py-1 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                channel === ch
                  ? CHANNEL_META[ch].activeCls
                  : 'text-[var(--dm-text-muted)] hover:text-[var(--dm-text)]'
              }`}
            >
              {CHANNEL_META[ch].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="min-h-[40px] px-2 text-sm font-semibold text-[var(--dm-accent-ink)] underline underline-offset-4 hover:opacity-80"
        >
          Reset line
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox="0 0 200 200"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="w-full max-w-[280px] aspect-square rounded-2xl bg-[var(--dm-surface)] border border-[var(--dm-border-strong)] cursor-crosshair touch-none select-none"
        aria-label={`${CHANNEL_META[channel].label} light and shade graph. Tap to add a dot and drag it up for brighter or down for darker.`}
      >
        {[50, 100, 150].map((v) => (
          <g key={v} stroke="var(--dm-border)" strokeWidth="1">
            <line x1={v} y1={0} x2={v} y2={200} />
            <line x1={0} y1={v} x2={200} y2={v} />
          </g>
        ))}
        <line
          x1={0}
          y1={200}
          x2={200}
          y2={0}
          stroke="var(--dm-border-strong)"
          strokeDasharray="4 4"
          strokeWidth="1.2"
        />
        <text x="10" y="190" fill="var(--dm-text-subtle)" fontSize="10" fontFamily="sans-serif">
          Shadows
        </text>
        <text x="148" y="18" fill="var(--dm-text-subtle)" fontSize="10" fontFamily="sans-serif">
          Brights
        </text>

        <path
          d={pathD}
          fill="none"
          stroke={CHANNEL_META[channel].stroke}
          strokeWidth="2.6"
          strokeLinecap="round"
        />

        {points.map((p, idx) => (
          <circle
            key={`${channel}-${idx}`}
            cx={p.x * 200}
            cy={(1 - p.y) * 200}
            r={draggingIdx === idx ? 7.5 : 6}
            fill="var(--dm-surface)"
            stroke={CHANNEL_META[channel].stroke}
            strokeWidth="2.5"
            onDoubleClick={(e) => {
              e.stopPropagation();
              handlePointDoubleClick(idx);
            }}
          />
        ))}
      </svg>

      <p className="text-sm text-[var(--dm-text-subtle)]">
        Tap the line and drag up to brighten or down to darken. Double-tap any middle
        dot to remove it.
      </p>
    </div>
  );
};
