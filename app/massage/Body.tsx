"use client";

import { useId } from "react";
import { zoneName, type ZoneId } from "@/lib/massage/core";
import { bodyShape, type Sex } from "./body-geometry";

export type ZoneState = "off" | "planned" | "current" | "done" | "selected";

const PALETTE: Record<Sex, [string, string, string]> = {
  m: ["#3db0f0", "#1673b5", "#0a3a63"],
  f: ["#ff6f9c", "#d62a61", "#7e0d35"],
};

const GROUPS: Exclude<ZoneState, "off">[] = ["planned", "done", "selected", "current"];

/**
 * Kroppen som én glat silhuet (set bagfra) med blød glød på zonerne.
 * - `states`: status pr. zone (planlagt, i gang, færdig, valgt)
 * - `heat`: 0–1 pr. zone — til "hvor på kroppen"-oversigten
 * - `onZone`: tryk på kroppen for at vælge en zone
 */
export default function Body({
  sex,
  states = {},
  heat,
  onZone,
  dim = false,
  side,
  className = "",
}: {
  sex: Sex;
  states?: Partial<Record<ZoneId, ZoneState>>;
  heat?: Partial<Record<ZoneId, number>>;
  onZone?: (z: ZoneId) => void;
  dim?: boolean;
  /** Kun én side af den aktive zone lyser (kroppen ses bagfra: højre = højre på tegningen). */
  side?: "hoejre" | "venstre" | null;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const b = bodyShape(sex);
  const [light, mid, dark] = PALETTE[sex];
  const clip = `url(#c${uid})`;
  const current = b.zones.filter((z) => states[z.zone] === "current");

  return (
    <svg viewBox="0 -4 200 448" className={`ms-body ${dim ? "ms-body-dim" : ""} ${className}`} role="img" aria-label={sex === "f" ? "Kvindekrop set bagfra" : "Mandekrop set bagfra"}>
      <defs>
        <radialGradient id={`g${uid}`} gradientUnits="userSpaceOnUse" cx="100" cy="170" r="240">
          <stop offset="0" stopColor={light} />
          <stop offset="0.5" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </radialGradient>
        <clipPath id={`c${uid}`}>
          <path d={b.outline} />
        </clipPath>
        <clipPath id={`h${uid}`}>
          <rect x={side === "venstre" ? -20 : 100} y="-10" width="120" height="460" />
        </clipPath>
        <filter id={`s${uid}`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3.5" />
        </filter>
        <filter id={`o${uid}`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
      </defs>

      <ellipse cx="100" cy="432" rx="40" ry="5" className="ms-floor" />

      {/* Glød omkring den aktive zone */}
      {current.length > 0 && (
        <g className="ms-aura" filter={`url(#o${uid})`}>
          <g clipPath={side ? `url(#h${uid})` : undefined}>
          <g clipPath={clip}>
            {current.map((z) => (
              <path key={z.zone} d={z.d} />
            ))}
          </g>
          </g>
        </g>
      )}

      <path d={b.outline} fill={`url(#g${uid})`} />
      {b.hair && <path d={b.hair} clipPath={clip} className="ms-hair" />}

      {/* Zoner: én gruppe pr. status, så tilstødende zoner smelter sammen uden kanter */}
      <g clipPath={clip}>
        {GROUPS.map((g) => {
          // Med side: den anden halvdel af den aktive zone lyser svagt som "planlagt".
          const zs = b.zones.filter((z) => states[z.zone] === g || (!!side && g === "planned" && states[z.zone] === "current"));
          if (!zs.length) return null;
          const half = g === "current" && side;
          return (
            <g key={g} clipPath={half ? `url(#h${uid})` : undefined}>
              <g className={`ms-zg ms-zg-${g}`} filter={`url(#s${uid})`}>
                {zs.map((z) => (
                  <path key={z.zone} d={z.d} />
                ))}
              </g>
            </g>
          );
        })}
        {heat && <path d={b.outline} className="ms-heat-shade" />}
        {heat && (
          <g className="ms-zg ms-zg-heat" filter={`url(#s${uid})`}>
            {b.zones.map((z) => {
              const h = heat[z.zone] ?? 0;
              return h > 0 ? <path key={z.zone} d={z.d} style={{ opacity: Math.min(1, 0.05 + h * h * 0.95) }} /> : null;
            })}
          </g>
        )}
      </g>

      <g className="ms-lines">
        {b.lines.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <path d={b.outline} className="ms-rim" />

      {onZone && (
        <g className="ms-hit" clipPath={clip}>
          {b.zones.map((z) => (
            <path key={z.zone} d={z.d} onClick={() => onZone(z.zone)} role="button" aria-label={zoneName(z.zone)} />
          ))}
        </g>
      )}
    </svg>
  );
}
