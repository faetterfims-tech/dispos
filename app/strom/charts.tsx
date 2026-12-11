"use client";

import { useState } from "react";
import { fmtPrice } from "./format";

export type Level = "low" | "mid" | "high";

/** Billig/middel/dyr i forhold til gennemsnittet for perioden. */
export function levelOf(p: number | null, avg: number): Level | null {
  if (p == null || !(avg > 0)) return null;
  if (p < avg * 0.9) return "low";
  if (p > avg * 1.15) return "high";
  return "mid";
}

export interface Col {
  key: string;
  label: string;
  top: number | null;
  topText: string;
  bottom: number | null;
  bottomText: string;
  level: Level | null;
  current?: boolean;
  dim?: boolean;
}

/**
 * Søjler som i Min Strøm: udgift opad, pris nedad (hængende), med værdien skrevet lodret
 * over/under hver søjle. Tryk på en søjle viser værdierne i en linje over grafen.
 */
export function DualBars({ cols, onPick, wide }: { cols: Col[]; onPick?: (key: string) => void; wide?: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const topMax = Math.max(0, ...cols.map((c) => c.top ?? 0)) || 1;
  const botMax = Math.max(0, ...cols.map((c) => c.bottom ?? 0)) || 1;
  const s = cols.find((c) => c.key === sel);
  const many = cols.length > 16;

  return (
    <div className={`st-bars${many ? " st-bars-many" : ""}${wide ? " st-bars-wide" : ""}`}>
      <div className="st-bars-info" aria-live="polite">
        {s ? (
          <>
            <strong>{s.label}</strong>
            <span>Udgift {s.topText || "–"} kr</span>
            <span>Pris {s.bottomText || "–"} kr/kWh</span>
            {onPick && s.top != null && (
              <button className="st-link" onClick={() => onPick(s.key)}>
                Se dagen ›
              </button>
            )}
          </>
        ) : (
          <span className="st-muted">Tryk på en søjle for detaljer</span>
        )}
      </div>
      <div className="st-bars-grid" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((c, i) => (
          <button
            key={c.key}
            className={`st-col${c.current ? " st-col-cur" : ""}${c.dim ? " st-col-dim" : ""}${sel === c.key ? " st-col-sel" : ""}${i % 2 ? " st-odd" : ""}`}
            onClick={() => setSel(sel === c.key ? null : c.key)}
            aria-label={`${c.label}: udgift ${c.topText || "ingen"} kr, pris ${c.bottomText || "ingen"} kr/kWh`}
          >
            <span className="st-vl">{c.topText}</span>
            <span className="st-track st-track-top">
              {c.top != null && c.top > 0 && <i className="st-bar-cost" style={{ height: `${Math.max(3, (c.top / topMax) * 100)}%` }} />}
            </span>
            <span className="st-xl">{c.label}</span>
            <span className="st-track st-track-bot">
              {c.bottom != null && c.bottom > 0 && <i className={`st-bar-price st-${c.level ?? "mid"}`} style={{ height: `${Math.max(3, (c.bottom / botMax) * 100)}%` }} />}
            </span>
            <span className="st-vl">{c.bottomText}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function niceStep(max: number, n = 4) {
  const raw = max / n;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const r = raw / mag;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" });

/** Dagens priser som søjler farvet efter niveau. */
export function PriceChart({ rows, stepMin, avg, now }: { rows: { t: number; total: number | null }[]; stepMin: number; avg: number; now: number }) {
  const [sel, setSel] = useState<number | null>(null);
  const W = 340;
  const H = 170;
  const P = { l: 30, r: 4, t: 8, b: 20 };
  const vals = rows.map((r) => r.total ?? 0);
  const minV = Math.min(0, ...vals);
  const step = niceStep(Math.max(...vals, 0.1) - minV);
  const yMax = Math.ceil(Math.max(...vals, 0.1) / step) * step;
  const yMin = Math.floor(minV / step) * step;
  const iw = W - P.l - P.r;
  const ih = H - P.t - P.b;
  const y = (v: number) => P.t + ((yMax - v) / (yMax - yMin)) * ih;
  const slot = iw / rows.length;
  const gap = rows.length > 48 ? 0.6 : 2;
  const bw = Math.max(1, slot - gap);
  const ticks: number[] = [];
  for (let v = yMin; v <= yMax + 1e-9; v += step) ticks.push(v);
  const s = sel != null ? rows[sel] : rows.find((r) => r.t <= now && now < r.t + stepMin * 60_000);
  const perHour = 60 / stepMin;

  const pick = (clientX: number, el: SVGSVGElement) => {
    const box = el.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * W - P.l;
    const i = Math.floor(x / slot);
    if (i >= 0 && i < rows.length) setSel(i);
  };

  return (
    <div className="st-pchart">
      <div className="st-bars-info">
        {s ? (
          <>
            <strong>
              {hhmm(s.t)}–{hhmm(s.t + stepMin * 60_000)}
            </strong>
            <span>{fmtPrice(s.total)} kr/kWh</span>
          </>
        ) : (
          <span className="st-muted">Tryk på grafen</span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Elpris over døgnet"
        onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
        onPointerMove={(e) => e.buttons && pick(e.clientX, e.currentTarget)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="st-grid" />
            <text x={P.l - 4} y={y(v) + 3} textAnchor="end" className="st-axis">
              {fmtPrice(v, step < 0.5 ? 2 : 1)}
            </text>
          </g>
        ))}
        {avg > 0 && <line x1={P.l} x2={W - P.r} y1={y(avg)} y2={y(avg)} className="st-avgline" />}
        {rows.map((r, i) => {
          if (r.total == null) return null;
          const lvl = levelOf(r.total, avg) ?? "mid";
          const top = y(Math.max(0, r.total));
          const bot = y(Math.min(0, r.total));
          const isNow = r.t <= now && now < r.t + stepMin * 60_000;
          const isSel = s === r;
          return (
            <rect
              key={r.t}
              x={P.l + i * slot + gap / 2}
              y={top}
              width={bw}
              height={Math.max(1, bot - top)}
              rx={Math.min(2, bw / 2)}
              className={`st-fill-${lvl}${isNow ? " st-rect-now" : ""}${isSel ? " st-rect-sel" : ""}`}
            />
          );
        })}
        {rows.map((r, i) =>
          i % (perHour * 3) === 0 ? (
            <text key={`x${r.t}`} x={P.l + i * slot + (slot * perHour) / 2} y={H - 5} textAnchor="middle" className="st-axis">
              {hhmm(r.t).slice(0, 2)}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}

/** Akkumuleret udgift i måneden mod samme måned sidste år. */
export function Comparison({ now, prev, days, labels }: { now: number[]; prev: number[]; days: number; labels: [string, string] }) {
  const [sel, setSel] = useState<number | null>(null);
  const W = 340;
  const H = 180;
  const P = { l: 6, r: 40, t: 26, b: 22 };
  const max = Math.max(1, ...now, ...prev);
  const step = niceStep(max, 3);
  const yMax = Math.ceil(max / step) * step;
  const iw = W - P.l - P.r;
  const ih = H - P.t - P.b;
  const x = (i: number) => P.l + (days <= 1 ? 0 : (i / (days - 1)) * iw);
  const y = (v: number) => P.t + ((yMax - v) / yMax) * ih;
  const path = (pts: number[]) => pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = (pts: number[]) => (pts.length ? `${path(pts)}L${x(pts.length - 1).toFixed(1)},${y(0)}L${x(0)},${y(0)}Z` : "");
  const ticks: number[] = [];
  for (let v = 0; v <= yMax + 1e-9; v += step) ticks.push(v);
  const li = now.length - 1;
  const diff = li >= 0 && prev[li] != null ? now[li] - prev[li] : null;
  const si = sel ?? li;

  const pick = (clientX: number, el: SVGSVGElement) => {
    const box = el.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * W;
    const i = Math.round(((px - P.l) / iw) * (days - 1));
    setSel(Math.max(0, Math.min(days - 1, i)));
  };

  return (
    <div className="st-cmp">
      <div className="st-bars-info">
        {si >= 0 && (
          <>
            <strong>{si + 1}. </strong>
            {now[si] != null && <span>{labels[0]}: {fmtPrice(now[si], 0)} kr</span>}
            {prev[si] != null && <span>{labels[1]}: {fmtPrice(prev[si], 0)} kr</span>}
          </>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Udgift i måneden sammenlignet med sidste år" onPointerDown={(e) => pick(e.clientX, e.currentTarget)} onPointerMove={(e) => e.buttons && pick(e.clientX, e.currentTarget)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="st-grid" />
            <text x={W - P.r + 4} y={y(v) + 3} className="st-axis">
              {fmtPrice(v, 0)}
            </text>
          </g>
        ))}
        {[7, 14, 21, 28].filter((d) => d <= days).map((d) => (
          <g key={d}>
            <line x1={x(d - 1)} x2={x(d - 1)} y1={P.t} y2={y(0)} className="st-grid st-dash" />
            <text x={x(d - 1) + 3} y={H - 6} className="st-axis">
              {d}.
            </text>
          </g>
        ))}
        <path d={area(prev)} className="st-area-prev" />
        <path d={path(prev)} className="st-line-prev" />
        <path d={area(now)} className="st-area-now" />
        <path d={path(now)} className="st-line-now" />
        {si >= 0 && <line x1={x(si)} x2={x(si)} y1={P.t} y2={y(0)} className="st-cross" />}
        {li >= 0 && (
          <>
            <circle cx={x(li)} cy={y(now[li])} r={4} className={diff != null && diff > 0 ? "st-dot-up" : "st-dot-down"} />
            {diff != null && (
              <g transform={`translate(${Math.min(Math.max(x(li), P.l + 34), W - P.r - 34)}, ${Math.max(14, y(now[li]) - 14)})`}>
                <rect x={-34} y={-12} width={68} height={18} rx={5} className={diff > 0 ? "st-badge-up" : "st-badge-down"} />
                <text x={0} y={1} textAnchor="middle" className="st-badge-text">
                  {diff > 0 ? "↑" : "↓"} {fmtPrice(Math.abs(diff), 0)} kr
                </text>
              </g>
            )}
          </>
        )}
      </svg>
      <div className="st-legend st-legend-center">
        <span>
          <i className="st-prevdot" />
          {labels[1]}
        </span>
        <span>
          <i className="st-costdot" />
          {labels[0]}
        </span>
      </div>
    </div>
  );
}
