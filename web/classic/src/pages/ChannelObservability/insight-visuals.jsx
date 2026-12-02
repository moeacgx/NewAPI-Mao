import React from 'react';

export const Notice = ({ tone = 'muted', children }) => (
  <div className={`cq-conclusion cq-notice-${tone}`} role='status'>
    {children}
  </div>
);

export const Sparkline = ({ values, label, height = 64 }) => {
  const list = (values || []).map((value) => Number(value) || 0);
  if (!list.length) return null;
  const maximum = Math.max(1, ...list);
  const width = 320;
  const step = list.length > 1 ? width / (list.length - 1) : width;
  const points = list
    .map(
      (value, index) =>
        `${(index * step).toFixed(1)},${(height - (value / maximum) * (height - 12) - 6).toFixed(1)}`,
    )
    .join(' ');
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width='100%'
      height={height}
      role='img'
      aria-label={label}
      className='cq-spark'
    >
      <line
        x1='0'
        x2={width}
        y1={height - 6}
        y2={height - 6}
        stroke='var(--border, #dce3eb)'
      />
      <polyline
        points={points}
        fill='none'
        stroke='var(--chart-1, #397ad3)'
        strokeWidth='2'
      />
      {list.map((value, index) => {
        const occurrence =
          list.slice(0, index).filter((item) => item === value).length + 1;
        return (
          <circle
            key={`${value}-${occurrence}`}
            cx={(index * step).toFixed(1)}
            cy={(height - (value / maximum) * (height - 12) - 6).toFixed(1)}
            r='2.5'
            fill='var(--chart-1, #397ad3)'
          >
            <title>{`${value}`}</title>
          </circle>
        );
      })}
    </svg>
  );
};
