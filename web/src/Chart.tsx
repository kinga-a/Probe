import { useId, useMemo, useRef, useState } from 'react';
import { formatTime } from './format';

type Point = { timestamp: number; value?: number | null };

function niceCeil(value: number) {
  if (value <= 10) return Math.ceil(value);
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const normalized = value / base;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * base;
}

export function LineChart({
  data,
  color = 'var(--chart-primary)',
  height = 240,
  max,
  compact = false,
  unit = '',
}: {
  data: Point[];
  color?: string;
  height?: number;
  max?: number;
  compact?: boolean;
  unit?: string;
}) {
  const gradientId = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const width = 720;
  const paddingX = 10;
  const paddingY = 16;

  const points = useMemo(
    () => data.filter((item): item is { timestamp: number; value: number } =>
      Number.isFinite(Number(item.value)) && item.value != null
    ).map((item) => ({ timestamp: item.timestamp, value: Number(item.value) })),
    [data]
  );

  const upper = useMemo(() => {
    const rawMax = Math.max(max ?? 0, ...points.map((item) => item.value), 1);
    return max ? rawMax : niceCeil(rawMax);
  }, [max, points]);

  if (points.length < 2) {
    return <div className="chart-empty">暂无足够数据，等待持续上报后生成曲线。</div>;
  }

  const stepX = (width - paddingX * 2) / Math.max(1, points.length - 1);
  const coords = points.map((item, i) => {
    const x = paddingX + i * stepX;
    const y = height - paddingY - (item.value / upper) * (height - paddingY * 2);
    return { x, y, ...item };
  });

  const linePath = coords.reduce((path, point, index) => {
    if (index === 0) return `M ${point.x.toFixed(1)},${point.y.toFixed(1)}`;
    const previous = coords[index - 1];
    const midX = (previous.x + point.x) / 2;
    const midY = (previous.y + point.y) / 2;
    return `${path} Q ${previous.x.toFixed(1)},${previous.y.toFixed(1)} ${midX.toFixed(1)},${midY.toFixed(1)} T ${point.x.toFixed(1)},${point.y.toFixed(1)}`;
  }, '');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)},${height - paddingY} L ${coords[0].x.toFixed(1)},${height - paddingY} Z`;
  const hover = hoverIndex == null ? null : coords[hoverIndex];
  const timeLabels = [coords[0], coords[Math.floor(coords.length / 2)], coords[coords.length - 1]];

  function updateHover(event: React.MouseEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * width;
    let nearest = 0;
    let distance = Infinity;
    coords.forEach((point, index) => {
      const current = Math.abs(point.x - x);
      if (current < distance) {
        distance = current;
        nearest = index;
      }
    });
    setHoverIndex(nearest);
  }

  return (
    <div className={`interactive-chart ${compact ? 'compact' : ''}`}>
      <div className="chart-coordinates">
        <div className="chart-y-labels" style={{ height }}>
          <span>{Math.round(upper)}{unit}</span>
          <span>{Math.round(upper / 2)}{unit}</span>
          <span>0{unit}</span>
        </div>
        <div className="chart-plot" style={{ height }}>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            role="img"
            onMouseMove={updateHover}
            onMouseLeave={() => setHoverIndex(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity="0.22" style={{ stopColor: color }} />
                <stop offset="100%" stopColor={color} stopOpacity="0.02" style={{ stopColor: color }} />
              </linearGradient>
            </defs>
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = paddingY + ratio * (height - paddingY * 2);
              return (
                <line
                  key={ratio}
                  x1={paddingX}
                  x2={width - paddingX}
                  y1={y}
                  y2={y}
                  stroke="#e2e8f0"
                  style={{ stroke: 'var(--chart-grid)' }}
                  strokeWidth="1"
                  strokeDasharray={ratio === 1 ? undefined : '5 7'}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
            <path d={areaPath} fill={`url(#${gradientId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={color}
              style={{ stroke: color }}
              strokeWidth={compact ? 2 : 2.8}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            {hover && (
              <g>
                <line
                  x1={hover.x}
                  x2={hover.x}
                  y1={paddingY}
                  y2={height - paddingY}
                  stroke="#94a3b8"
                  style={{ stroke: 'var(--chart-crosshair)' }}
                  strokeWidth="1"
                  strokeDasharray="4 5"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={hover.x}
                  cy={hover.y}
                  r="5.5"
                  fill={color}
                  stroke="#ffffff"
                  strokeWidth="2.5"
                  style={{ fill: color, stroke: 'var(--panel)' }}
                />
              </g>
            )}
          </svg>
          {hover && (
            <div
              className="chart-tooltip"
              style={{
                left: `${Math.min(88, Math.max(12, (hover.x / width) * 100))}%`,
                top: `${Math.max(4, (hover.y / height) * 100)}%`,
              }}
            >
              <div className="chart-tooltip-time">{formatTime(hover.timestamp)}</div>
              <div className="chart-tooltip-value">
                <i style={{ background: color }} />
                <span>{compact ? '数值' : '响应时间'}</span>
                <strong>{Math.round(hover.value)}{unit}</strong>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="chart-x-labels">
        <span />
        <div className="chart-x-row">
          {timeLabels.map((point, index) => (
            <span key={`${point.timestamp}-${index}`} className={index === 1 ? 'middle' : index === 2 ? 'end' : ''}>
              {new Date(point.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
