import "server-only";
import { parseDatahubPricelist, parseGridCTariffs, spotIntoDays } from "./parse";
import { addDays } from "./time";
import type { SpotDay, TariffPeriod } from "./types";

/**
 * Energi Data Service (Energinet), åbent API uden nøgle.
 * - DayAheadPrices: spotpriser pr. kvarter fra 1. okt. 2025 (offentliggøres ca. kl. 13 for næste døgn).
 * - Elspotprices: timepriser før det (datasættet opdateres ikke længere).
 * - DatahubPricelist: historiske tariffer pr. netselskab.
 */
const BASE = "https://api.energidataservice.dk/dataset";
export const DAY_AHEAD_FROM = "2025-10-01";

export class EdsError extends Error {}

/* eslint-disable @typescript-eslint/no-explicit-any */

async function dataset(name: string, params: Record<string, string>): Promise<any[]> {
  const url = new URL(`${BASE}/${name}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
    if (res.status === 429 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    if (!res.ok) throw new EdsError(`Energi Data Service ${name}: HTTP ${res.status}`);
    const body = (await res.json()) as { records?: any[] };
    return body.records ?? [];
  }
  throw new EdsError(`Energi Data Service ${name}: for mange kald lige nu.`);
}

const utc = (s: unknown) => Date.parse(String(s).endsWith("Z") ? String(s) : `${s}Z`);

/** Spotpriser for lokale dage fra og med `from` til og med `to`. Kun hele dage returneres. */
export async function fetchSpot(area: string, from: string, to: string): Promise<Map<string, SpotDay>> {
  const out = new Map<string, SpotDay>();
  const filter = JSON.stringify({ PriceArea: [area] });
  // Ny 15-min-serie
  if (to >= DAY_AHEAD_FROM) {
    const a = from < DAY_AHEAD_FROM ? DAY_AHEAD_FROM : from;
    const recs = await dataset("DayAheadPrices", {
      start: addDays(a, -1),
      end: addDays(to, 2),
      filter,
      columns: "TimeUTC,DayAheadPriceDKK",
      limit: "0",
    });
    const days = spotIntoDays(
      recs.map((r) => ({ ms: utc(r.TimeUTC), dkkPerMWh: r.DayAheadPriceDKK ?? null })),
      15,
    );
    for (const [d, v] of days) if (d >= a && d <= to) out.set(d, v);
  }
  // Gammel timeserie
  if (from < DAY_AHEAD_FROM) {
    const b = to >= DAY_AHEAD_FROM ? addDays(DAY_AHEAD_FROM, -1) : to;
    const recs = await dataset("Elspotprices", {
      start: addDays(from, -1),
      end: addDays(b, 2),
      filter,
      columns: "HourUTC,SpotPriceDKK",
      limit: "0",
    });
    const days = spotIntoDays(
      recs.map((r) => ({ ms: utc(r.HourUTC), dkkPerMWh: r.SpotPriceDKK ?? null })),
      60,
    );
    for (const [d, v] of days) if (d >= from && d <= b) out.set(d, v);
  }
  // Kun dage med (næsten) alle priser
  for (const [d, v] of out) {
    const have = v.p.filter((x) => x != null).length;
    if (have < v.p.length - 1) out.delete(d);
  }
  return out;
}

/**
 * Alle tariffer (D03) for en række netvirksomheder i ét kald. Energi Data Service tillader
 * kun ét kald pr. IP pr. datasæt pr. minut, så flere kald i træk bliver afvist med HTTP 429.
 */
export async function fetchPricelist(owners: string[], from = "2021-01-01"): Promise<any[]> {
  const gln = [...new Set(owners.filter(Boolean))];
  if (!gln.length) return [];
  return dataset("DatahubPricelist", {
    filter: JSON.stringify({ GLN_Number: gln, ChargeType: ["D03"] }),
    start: from,
    limit: "0",
  });
}

/** Historiske perioder for én tarif ud fra rækker hentet med fetchPricelist. */
export function tariffHistoryFrom(recs: unknown[], name: string, owner: string): TariffPeriod[] {
  return parseDatahubPricelist(
    (recs as any[]).filter((r) => String(r?.GLN_Number) === owner && String(r?.Note ?? "") === name),
    name,
    owner,
  );
}

/** Netselskabets C-tarif og rabat ud fra rækker hentet med fetchPricelist. */
export function gridCFrom(recs: unknown[], owner: string): TariffPeriod[] {
  return parseGridCTariffs((recs as any[]).filter((r) => String(r?.GLN_Number) === owner), owner);
}

/** Historiske perioder for én tarif fra DatahubPricelist. Tom liste, hvis den ikke findes. */
export async function fetchTariffHistory(name: string, owner: string): Promise<TariffPeriod[]> {
  if (!owner) return [];
  const recs = await dataset("DatahubPricelist", {
    filter: JSON.stringify({ GLN_Number: [owner], Note: [name], ChargeType: ["D03"] }),
    limit: "0",
  });
  return parseDatahubPricelist(recs, name, owner);
}

/** Netselskabets forbrugstarif for husstande (C) inkl. rabat, fra `from` og frem. */
export async function fetchGridCTariffs(owner: string, from = "2023-01-01"): Promise<TariffPeriod[]> {
  if (!owner) return [];
  const recs = await dataset("DatahubPricelist", {
    filter: JSON.stringify({ GLN_Number: [owner], ChargeType: ["D03"] }),
    start: from,
    limit: "0",
  });
  return parseGridCTariffs(recs, owner);
}
