import React, { useState } from 'react';

export function LineProgressionChart({
  data,
  title,
  subtitle,
}: {
  data: { meeting_number: number; average: number; attendance_rate?: number }[];
  title: string;
  subtitle?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 640;
  const h = 210;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const valid = data.length > 0 ? data : Array.from({ length: 20 }, (_, i) => ({ meeting_number: i + 1, average: 0, attendance_rate: 100 }));
  const points = valid.map((d, idx) => {
    const x = padL + (idx / Math.max(1, valid.length - 1)) * plotW;
    const y = padT + plotH - (Math.max(0, Math.min(100, d.average)) / 100) * plotH;
    return { ...d, x, y };
  });

  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${padT + plotH} L ${points[0].x.toFixed(1)} ${padT + plotH} Z`;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex items-start justify-between gap-4 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {hoverIdx !== null && points[hoverIdx] && (
          <div className="text-right font-mono text-xs text-slate-700 tabular-nums">
            Pertemuan {String(points[hoverIdx].meeting_number).padStart(2, '0')} · Nilai{' '}
            <span className="font-semibold text-[#0284C7]">{points[hoverIdx].average.toFixed(1)}</span>
          </div>
        )}
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto overflow-visible">
        <defs>
          <linearGradient id="melverseLineGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0284C7" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0284C7" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((tick) => {
          const y = padT + plotH - (tick / 100) * plotH;
          return (
            <g key={tick}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                {tick}
              </text>
            </g>
          );
        })}
        <path d={areaD} fill="url(#melverseLineGrad)" />
        <path d={pathD} fill="none" stroke="#0284C7" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        {points.map((p, idx) => (
          <g key={p.meeting_number}>
            <circle
              cx={p.x}
              cy={p.y}
              r={hoverIdx === idx ? 5 : 3.2}
              fill={hoverIdx === idx ? '#17325C' : '#0284C7'}
              stroke="#FFFFFF"
              strokeWidth="1.5"
              className="cursor-pointer transition-all"
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
            />
            {(idx === 0 || idx === 4 || idx === 9 || idx === 14 || idx === 19) && (
              <text x={p.x} y={h - 6} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
                P{String(p.meeting_number).padStart(2, '0')}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

export function HorizontalBarChart({
  items,
  title,
  subtitle,
}: {
  items: { label: string; value: number; color: string; extra?: string }[];
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      <div className="space-y-3">
        {items.map((item) => (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">{item.label}</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {item.value.toFixed(2)} {item.extra ? `· ${item.extra}` : ''}
              </span>
            </div>
            <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(2, Math.min(100, item.value))}%`,
                  backgroundColor: item.color,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DistributionChart({
  data,
  title,
}: {
  data: { label: string; range: string; count: number; color: string }[];
  title: string;
}) {
  const maxCount = Math.max(1, ...data.map((d) => d.count));
  const total = data.reduce((a, b) => a + b.count, 0);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">Sebaran predikat capaian belajar · Total {total} siswa</p>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-3 items-end h-40 pt-4">
        {data.map((d) => {
          const pct = Math.round((d.count / maxCount) * 100);
          return (
            <div key={d.label} className="flex flex-col items-center h-full justify-end">
              <span className="text-xs font-mono font-semibold text-slate-800 mb-1.5 tabular-nums">{d.count}</span>
              <div className="w-full max-w-[54px] bg-slate-100 rounded-t-md h-24 flex items-end overflow-hidden">
                <div
                  className="w-full rounded-t-md transition-all duration-300"
                  style={{ height: `${Math.max(d.count > 0 ? 12 : 3, pct)}%`, backgroundColor: d.color }}
                />
              </div>
              <span className="text-[11px] font-medium text-slate-800 mt-2 text-center leading-tight">{d.label}</span>
              <span className="text-[10px] font-mono text-slate-500">{d.range}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function InitialVsFinalChart({
  data,
}: {
  data: { class_name: string; initial_avg: number; final_avg: number }[];
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Asesmen Awal vs Asesmen Akhir Semester</h3>
          <p className="text-xs text-slate-500 mt-0.5">Pemetaan peningkatan capaian tiap rombongan belajar</p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706] inline-block" /> Awal
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#17325C] inline-block" /> AAS
          </span>
        </div>
      </div>
      {data.length === 0 ? (
        <div className="h-36 flex items-center justify-center text-xs text-slate-400">
          Belum ada data perbandingan antar kelas.
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 items-end h-40 pt-3">
          {data.map((c) => (
            <div key={c.class_name} className="flex flex-col items-center h-full justify-end">
              <div className="flex items-end gap-1.5 h-28">
                <div className="flex flex-col items-center">
                  <span className="text-[10px] font-mono text-slate-500 mb-1">{c.initial_avg.toFixed(0)}</span>
                  <div
                    className="w-4 rounded-t bg-[#D97706]"
                    style={{ height: `${Math.max(8, (c.initial_avg / 100) * 86)}px` }}
                  />
                </div>
                <div className="flex flex-col items-center">
                  <span className="text-[10px] font-mono font-semibold text-[#17325C] mb-1">{c.final_avg.toFixed(0)}</span>
                  <div
                    className="w-4 rounded-t bg-[#17325C]"
                    style={{ height: `${Math.max(8, (c.final_avg / 100) * 86)}px` }}
                  />
                </div>
              </div>
              <span className="text-xs font-semibold text-slate-800 mt-2">{c.class_name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GraduateProfileRadarChart({
  items,
  title = 'Peta 8 Dimensi Profil Lulusan',
  subtitle = 'Capaian terintegrasi dengan prinsip & pengalaman Pembelajaran Mendalam',
}: {
  items: { label: string; value: number }[];
  title?: string;
  subtitle?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const cx = 160;
  const cy = 135;
  const maxR = 82;
  const count = Math.max(3, items.length);

  const getPoint = (idx: number, val: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / count;
    const r = (Math.max(0, Math.min(100, val)) / 100) * maxR;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const polygonPoints = items
    .map((item, idx) => {
      const pt = getPoint(idx, item.value);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {hoverIdx !== null && items[hoverIdx] && (
          <div className="text-right font-mono text-xs tabular-nums">
            <div className="text-slate-600">{items[hoverIdx].label}</div>
            <div className="font-bold text-[#0284C7]">{items[hoverIdx].value.toFixed(1)}</div>
          </div>
        )}
      </div>

      <svg viewBox="0 0 320 270" className="w-full max-w-[330px] mx-auto h-auto overflow-visible">
        {[25, 50, 75, 100].map((ring) => {
          const pts = Array.from({ length: count }, (_, idx) => {
            const pt = getPoint(idx, ring);
            return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
          }).join(' ');
          return (
            <polygon
              key={ring}
              points={pts}
              fill="none"
              stroke={ring === 100 ? '#CBD5E1' : '#E2E8F0'}
              strokeDasharray={ring === 100 ? undefined : '2 2'}
              strokeWidth="1"
            />
          );
        })}

        {items.map((item, idx) => {
          const outer = getPoint(idx, 100);
          const labelPt = getPoint(idx, 122);
          const valPt = getPoint(idx, item.value);
          return (
            <g key={item.label}>
              <line x1={cx} y1={cy} x2={outer.x} y2={outer.y} stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={labelPt.x}
                y={labelPt.y}
                textAnchor={Math.abs(labelPt.x - cx) < 10 ? 'middle' : labelPt.x > cx ? 'start' : 'end'}
                dominantBaseline="middle"
                className="fill-slate-700 text-[9.5px] font-semibold"
              >
                {item.label}
              </text>
              <circle
                cx={valPt.x}
                cy={valPt.y}
                r={hoverIdx === idx ? 5 : 3.5}
                fill={hoverIdx === idx ? '#D97706' : '#17325C'}
                stroke="#FFFFFF"
                strokeWidth="1.5"
                className="cursor-pointer"
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            </g>
          );
        })}

        <polygon
          points={polygonPoints}
          fill="#0284C7"
          fillOpacity="0.20"
          stroke="#0284C7"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

