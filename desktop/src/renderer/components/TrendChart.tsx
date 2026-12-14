import React from 'react'

interface TrendChartProps {
  labels: string[]
  brandSeries: number[]
  lines: { name: string; values: number[]; color: string }[]
}

export const TrendChart: React.FC<TrendChartProps> = ({ labels, brandSeries, lines }) => {
  const w = 520
  const h = 156
  const padL = 32
  const padR = 16
  const padT = 16
  const padB = 24
  const plotW = w - padL - padR
  const plotH = h - padT - padB

  const xAt = (i: number) => padL + (labels.length <= 1 ? 0 : (i / (labels.length - 1)) * plotW)
  const yAt = (v: number) => padT + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH
  const pts = (arr: number[]) => arr.map((v, i) => Number.isFinite(v) ?
    (Number.isFinite(arr[i-1]) ? 'L' : 'M') + xAt(i).toFixed(1) + ',' + yAt(v).toFixed(1) : '').join(' ')

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[156px] text-zinc-700 dark:text-zinc-300">
      {[0, 25, 50, 75, 100].map((v) => {
        const y = Number(yAt(v).toFixed(1))
        return (
          <g key={v}>
            <line
              x1={padL}
              y1={y}
              x2={w - padR}
              y2={y}
              stroke="currentColor"
              strokeOpacity={0.1}
              strokeDasharray="2 3"
            />
            <text
              x={padL - 6}
              y={y + 3}
              textAnchor="end"
              fontSize="9.5"
              fill="currentColor"
              fillOpacity={0.45}
            >
              {v}%
            </text>
          </g>
        )
      })}
      {labels.map((lb, i) => (
        <text
          key={`${lb}-${i}`}
          x={xAt(i).toFixed(1)}
          y={h - 6}
          textAnchor="middle"
          fontSize="10"
          fill="currentColor"
          fillOpacity={0.5}
        >
          {lb}
        </text>
      ))}
      {lines.map((l) => (
        <g key={l.name}>
          <path
            fill="none"
            stroke={l.color}
            strokeWidth="1.8"
            strokeDasharray="4 3"
            d={pts(l.values)}
          />
          {l.values.map((v, i) => Number.isFinite(v) && (
            <circle key={i} cx={xAt(i)} cy={yAt(v)} r="2.8" fill={l.color}>
              <title>
                {l.name} · {labels[i]} · {v}%
              </title>
            </circle>
          ))}
        </g>
      ))}
      <path fill="none" stroke="#0969DA" strokeWidth="2.2" d={pts(brandSeries)} />
      {brandSeries.map((v, i) => Number.isFinite(v) && (
        <circle key={`b-${i}`} cx={xAt(i).toFixed(1)} cy={yAt(v).toFixed(1)} r="3.2" fill="#0969DA" />
      ))}
    </svg>
  )
}
