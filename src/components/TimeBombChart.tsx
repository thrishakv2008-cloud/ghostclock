import { useState } from 'react';
import type { TimelinePoint } from '../types/scanner';

interface TimeBombChartProps {
  points: TimelinePoint[];
  activeTrapCount: number;
}

function safeFinite(n: number, fallback = 0): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

export function TimeBombChart({ points, activeTrapCount }: TimeBombChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (points.length === 0 || activeTrapCount === 0) {
    return (
      <div className="h-[180px] bg-[#060b14] border border-[#1e2d44] rounded-xs flex flex-col items-center justify-center text-center px-4">
        <p className="text-[13px] font-medium text-[#4ade80]">
          No active Future Bugs found (0% estimate)
        </p>
        <p className="mt-1 text-[11px] text-[#8fa3bf] max-w-md">
          Static checks didn’t find active traffic or cost smells right now. Real servers should still be tested before launch.
        </p>
      </div>
    );
  }

  const width = 780;
  const height = 252;
  const padLeft = 58;
  const padRight = 64;
  const padTop = 22;
  const padBottom = 48;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const getX = (i: number) =>
    points.length === 1 ? padLeft + plotW / 2 : padLeft + (i / (points.length - 1)) * plotW;
  const getRiskY = (risk: number) =>
    padTop + plotH - (Math.min(100, Math.max(0, safeFinite(risk))) / 100) * plotH;

  const maxWaste = Math.max(1, ...points.map((p) => safeFinite(p.estimatedWastedUsd)));
  const getWasteY = (usd: number) =>
    padTop + plotH - (Math.min(maxWaste, Math.max(0, safeFinite(usd))) / maxWaste) * plotH;

  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getRiskY(pt.failureProbability).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${getX(points.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${getX(0).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const wastePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getWasteY(pt.estimatedWastedUsd).toFixed(1)}`)
    .join(' ');

  const yTicks = [0, 25, 50, 75, 100];
  const rightTicks = [0, maxWaste * 0.5, maxWaste];
  const lastPoint = points[points.length - 1];
  const activePoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : lastPoint;

  const strokeColor =
    safeFinite(lastPoint.failureProbability) >= 60
      ? '#f87171'
      : safeFinite(lastPoint.failureProbability) >= 30
        ? '#fbbf24'
        : '#4ade80';

  const fillColor =
    safeFinite(lastPoint.failureProbability) >= 60
      ? 'rgba(248, 113, 113, 0.14)'
      : safeFinite(lastPoint.failureProbability) >= 30
        ? 'rgba(251, 191, 36, 0.14)'
        : 'rgba(74, 222, 128, 0.12)';

  return (
    <div>
      {/* Focused readout & plain-English legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
          <span className="text-[#e6edf7] font-semibold">{activePoint.label}</span>
          <span className="text-[#2c405e]">|</span>
          <span className="text-[#c5d4e8]">
            Chance of breaking <strong style={{ color: strokeColor }}>{safeFinite(activePoint.failureProbability)}%</strong>
          </span>
          <span className="text-[#2c405e]">|</span>
          <span className="text-[#c5d4e8]">
            Users <strong className="text-[#e6edf7]">{safeFinite(activePoint.dailyUsers).toLocaleString()}</strong>
          </span>
          <span className="text-[#2c405e]">|</span>
          <span className="text-[#c5d4e8]">
            Extra cost <strong className="text-[#60a5fa]">${safeFinite(activePoint.estimatedWastedUsd).toFixed(2)}</strong>
          </span>
        </div>

        <div className="flex items-center gap-4 text-[10.5px] font-mono text-[#8fa3bf]">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5" style={{ backgroundColor: strokeColor }} />
            Chance of breaking
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 border-t border-dashed border-[#60a5fa]" />
            Extra cost
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto max-h-[268px] select-none bg-[#060b14] border border-[#1e2d44] rounded-xs"
        role="img"
        aria-label="Estimated chance of breaking and extra cost over time"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Left Y-axis ticks (%) */}
        {yTicks.map((tick) => {
          const y = getRiskY(tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#182438"
                strokeDasharray={tick === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 10}
                y={y + 3.5}
                textAnchor="end"
                className="fill-[#8fa3bf] text-[10px] font-mono"
              >
                {tick}%
              </text>
            </g>
          );
        })}

        {/* Right Y-axis ticks ($) */}
        {rightTicks.map((usd, idx) => {
          const y = getWasteY(usd);
          return (
            <text
              key={idx}
              x={width - padRight + 10}
              y={y + 3.5}
              textAnchor="start"
              className="fill-[#60a5fa] text-[10px] font-mono"
            >
              ${usd >= 100 ? Math.round(usd) : usd.toFixed(usd === 0 ? 0 : 1)}
            </text>
          );
        })}

        <path d={areaPath} fill={fillColor} />
        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          d={wastePath}
          fill="none"
          stroke="#60a5fa"
          strokeWidth="1.5"
          strokeDasharray="4 3"
          opacity="0.9"
        />

        {points.map((pt, i) => {
          const cx = getX(i);
          const cy = getRiskY(pt.failureProbability);
          const wy = getWasteY(pt.estimatedWastedUsd);
          const isSelected = activePoint.day === pt.day;
          return (
            <g
              key={pt.day}
              className="cursor-pointer focus:outline-none"
              tabIndex={0}
              role="button"
              aria-label={`${pt.label}: ${pt.failureProbability}% chance of breaking, $${pt.estimatedWastedUsd.toFixed(2)} extra cost`}
              onMouseEnter={() => setHoverIdx(i)}
              onFocus={() => setHoverIdx(i)}
              onClick={() => setHoverIdx(i)}
            >
              <rect x={cx - 34} y={padTop} width={68} height={plotH + 38} fill="transparent" />
              {isSelected && (
                <line
                  x1={cx}
                  y1={padTop}
                  x2={cx}
                  y2={padTop + plotH}
                  stroke="#334663"
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={cx}
                cy={wy}
                r={isSelected ? 3.5 : 2}
                fill="#0c1422"
                stroke="#60a5fa"
                strokeWidth="1.5"
              />
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 4.5 : 3}
                fill="#0c1422"
                stroke={strokeColor}
                strokeWidth={isSelected ? 2 : 1.5}
              />
              <text
                x={cx}
                y={height - 18}
                textAnchor="middle"
                className={`text-[10px] font-mono ${isSelected ? 'fill-[#e6edf7] font-semibold' : 'fill-[#8fa3bf]'}`}
              >
                {pt.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
