"use client";

import { zoneName, type ZoneId } from "@/lib/massage/core";
import { bodyParts, type Sex } from "./body-geometry";

export type ZoneState = "off" | "planned" | "current" | "done" | "selected";

/**
 * Kroppen set bagfra med zonerne farvet efter status.
 * Med `onZone` kan man trykke på kroppen for at vælge/fravælge en zone.
 */
export default function Body({ sex, states, onZone, className = "" }: { sex: Sex; states: Partial<Record<ZoneId, ZoneState>>; onZone?: (z: ZoneId) => void; className?: string }) {
  const parts = bodyParts(sex);
  return (
    <svg viewBox="0 0 200 440" className={`mz-body ${sex === "f" ? "mz-f" : "mz-m"} ${className}`} role="img" aria-label={sex === "f" ? "Kvindekrop set bagfra" : "Mandekrop set bagfra"}>
      <defs>
        <radialGradient id={`mz-glow-${sex}`} cx="50%" cy="45%" r="60%">
          <stop offset="0%" stopColor="var(--mz-hot)" stopOpacity="0.18" />
          <stop offset="100%" stopColor="var(--mz-hot)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="100" cy="230" rx="96" ry="210" fill={`url(#mz-glow-${sex})`} />
      {parts.map((p) => {
        const st = p.zone ? (states[p.zone] ?? "off") : "";
        const click = p.zone && onZone ? () => onZone(p.zone!) : undefined;
        return (
          <path
            key={p.key}
            d={p.d}
            className={`mz-${p.kind} ${st ? `mz-z-${st}` : ""} ${click ? "mz-tap" : ""}`}
            onClick={click}
            role={click ? "button" : undefined}
            aria-label={click && p.zone ? zoneName(p.zone) : undefined}
          />
        );
      })}
    </svg>
  );
}
