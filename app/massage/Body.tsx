"use client";

import { useId } from "react";
import { zoneName, type ZoneId } from "@/lib/massage/core";
import { bodyParts, type Sex } from "./body-geometry";

export type ZoneState = "off" | "planned" | "current" | "done" | "selected";

const PALETTE: Record<Sex, { light: string; mid: string; dark: string; hair: string }> = {
  m: { light: "#2ea0e6", mid: "#126aa8", dark: "#0a3f68", hair: "#062a47" },
  f: { light: "#ff5d8f", mid: "#d8245c", dark: "#8f0f3a", hair: "#5e0824" },
};

/**
 * Kroppen som en glat silhuet (set bagfra) med blød glød på zonerne.
 * Silhuetten tegnes af alle kropsdele med samme farveovergang, så de smelter sammen.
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
  className = "",
}: {
  sex: Sex;
  states?: Partial<Record<ZoneId, ZoneState>>;
  heat?: Partial<Record<ZoneId, number>>;
  onZone?: (z: ZoneId) => void;
  dim?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const parts = bodyParts(sex);
  const skin = parts.filter((p) => p.kind === "skin");
  const zoned = skin.filter((p) => p.zone);
  const c = PALETTE[sex];

  return (
    <svg
      viewBox="0 -4 200 448"
      className={`ms-body ${dim ? "ms-body-dim" : ""} ${className}`}
      role="img"
      aria-label={sex === "f" ? "Kvindekrop set bagfra" : "Mandekrop set bagfra"}
    >
      <defs>
        <radialGradient id={`g${uid}`} gradientUnits="userSpaceOnUse" cx="100" cy="175" r="250">
          <stop offset="0" stopColor={c.light} />
          <stop offset="0.45" stopColor={c.mid} />
          <stop offset="1" stopColor={c.dark} />
        </radialGradient>
        <linearGradient id={`h${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.hair} />
          <stop offset="1" stopColor={c.dark} />
        </linearGradient>
        <clipPath id={`c${uid}`}>
          {skin.map((p) => (
            <path key={p.key} d={p.d} />
          ))}
        </clipPath>
        <filter id={`s${uid}`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <filter id={`o${uid}`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>

      {/* Skygge på gulvet */}
      <ellipse cx="100" cy="430" rx="46" ry="6" className="ms-floor" />

      {/* Silhuetten */}
      <g fill={`url(#g${uid})`}>
        {skin.map((p) => (
          <path key={p.key} d={p.d} />
        ))}
      </g>
      <g fill={`url(#h${uid})`}>
        {parts
          .filter((p) => p.kind === "hair")
          .map((p) => (
            <path key={p.key} d={p.d} />
          ))}
      </g>

      {/* Glød fra den aktive zone — udenfor kroppen */}
      <g filter={`url(#o${uid})`} className="ms-aura">
        {zoned
          .filter((p) => states[p.zone!] === "current")
          .map((p) => (
            <path key={p.key} d={p.d} />
          ))}
      </g>

      {/* Zonerne, bløde og klippet til silhuetten */}
      <g clipPath={`url(#c${uid})`}>
        <g filter={`url(#s${uid})`}>
          {zoned.map((p) => {
            const st = states[p.zone!];
            const h = heat?.[p.zone!];
            if (st && st !== "off") return <path key={p.key} d={p.d} className={`ms-z ms-z-${st}`} />;
            if (h && h > 0) return <path key={p.key} d={p.d} className="ms-z ms-z-heat" style={{ opacity: 0.12 + h * 0.78 }} />;
            return null;
          })}
        </g>
        {/* Lys fra oven, så kroppen får form */}
        <rect x="0" y="-4" width="200" height="448" fill="url(#ms-sheen)" className="ms-sheen" />
      </g>

      {/* Anatomiske linjer */}
      <g className="ms-lines">
        {parts
          .filter((p) => p.kind === "line")
          .map((p) => (
            <path key={p.key} d={p.d} />
          ))}
      </g>

      {/* Usynlige trykflader */}
      {onZone && (
        <g className="ms-hit">
          {zoned.map((p) => (
            <path key={p.key} d={p.d} onClick={() => onZone(p.zone!)} role="button" aria-label={zoneName(p.zone!)} />
          ))}
        </g>
      )}
    </svg>
  );
}

/** Fælles lys-gradient (indsættes én gang på siden). */
export function BodyDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      <defs>
        <linearGradient id="ms-sheen" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity="0.28" />
          <stop offset="0.38" stopColor="#fff" stopOpacity="0.1" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.16" />
          <stop offset="0.62" stopColor="#fff" stopOpacity="0.1" />
          <stop offset="1" stopColor="#000" stopOpacity="0.28" />
        </linearGradient>
      </defs>
    </svg>
  );
}
