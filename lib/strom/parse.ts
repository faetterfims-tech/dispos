import { addDays, dayMinutes, dayStart, localDay } from "./time";
import type { MeterDay, SpotDay, Subscription, TariffPeriod } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */

export function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

const RES_MIN: Record<string, number> = { PT15M: 15, PT1H: 60, PT60M: 60 };

export interface MeterPoint {
  id: string;
  /** A01 produktion, A04 forbrug, A64 profileret forbrug. */
  businessType: string;
  /** UTC-ms. */
  ms: number;
  /** Minutter. */
  res: number;
  kwh: number;
}

/** Læser svaret fra Eloverbliks gettimeseries. Dage/måneder (P1D osv.) ignoreres. */
export function parseTimeSeries(body: any): { points: MeterPoint[]; errors: string[] } {
  const points: MeterPoint[] = [];
  const errors: string[] = [];
  for (const item of body?.result ?? []) {
    if (item?.success === false) {
      errors.push(`${item?.id ?? "?"}: ${item?.errorText ?? item?.errorCode ?? "fejl"}`);
      continue;
    }
    const doc = item?.MyEnergyData_MarketDocument;
    for (const ts of doc?.TimeSeries ?? []) {
      const id = String(ts?.["MarketEvaluationPoint"]?.["mRID"]?.["name"] ?? item?.id ?? "");
      const businessType = String(ts?.businessType ?? "");
      for (const period of ts?.Period ?? []) {
        const res = RES_MIN[String(period?.resolution ?? "")];
        const start = Date.parse(period?.timeInterval?.start ?? "");
        if (!res || !Number.isFinite(start)) continue;
        for (const pt of period?.Point ?? []) {
          const pos = num(pt?.position);
          const q = num(pt?.["out_Quantity.quantity"] ?? pt?.out_Quantity?.quantity);
          if (pos == null || q == null) continue;
          points.push({ id, businessType, ms: start + (pos - 1) * res * 60_000, res, kwh: q });
        }
      }
    }
  }
  return { points, errors };
}

/**
 * Lægger målepunkter ind i dage. `kind` afgør, om det er køb (i) eller salg (x).
 * Eksisterende dage flettes: nye værdier vinder, huller bevares.
 */
export function mergeIntoDays(points: MeterPoint[], kind: "i" | "x", days: Map<string, MeterDay>): Set<string> {
  const touched = new Set<string>();
  // Vælg den fineste opløsning pr. dag i det nye datasæt.
  const resByDay = new Map<string, number>();
  for (const p of points) {
    const d = localDay(new Date(p.ms).toISOString());
    resByDay.set(d, Math.min(resByDay.get(d) ?? Infinity, p.res));
  }
  for (const [d, res] of resByDay) {
    const len = Math.round(dayMinutes(d) / res);
    let day = days.get(d);
    if (!day || day.r !== res) {
      // Skift af opløsning: genopbyg dagen, men behold den anden serie, hvis den kan omregnes.
      const fresh: MeterDay = { r: res, i: new Array(len).fill(null), x: null };
      if (day) {
        const other = kind === "i" ? "x" : "i";
        const src = day[other];
        if (src && day.r >= res) {
          const factor = day.r / res;
          const arr: (number | null)[] = new Array(len).fill(null);
          src.forEach((v, j) => {
            if (v == null) return;
            for (let k = 0; k < factor; k++) arr[j * factor + k] = v / factor;
          });
          fresh[other] = arr;
        } else if (src && day.r < res) {
          const factor = res / day.r;
          const arr: (number | null)[] = new Array(len).fill(null);
          src.forEach((v, j) => {
            if (v == null) return;
            const k = Math.floor(j / factor);
            arr[k] = (arr[k] ?? 0) + v;
          });
          fresh[other] = arr;
        }
      }
      day = fresh;
      days.set(d, day);
    }
    if (!day[kind]) day[kind] = new Array(len).fill(null);
  }
  for (const p of points) {
    const d = localDay(new Date(p.ms).toISOString());
    const day = days.get(d)!;
    const idx = Math.round((p.ms - dayStart(d)) / (day.r * 60_000));
    const arr = day[kind]!;
    if (idx < 0 || idx >= arr.length) continue;
    if (p.res === day.r) arr[idx] = p.kwh;
    else arr[idx] = (arr[idx] ?? 0) + p.kwh; // grovere punkt end dagen — sjældent
    touched.add(d);
  }
  return touched;
}

/** Spotpriser (DKK/MWh) fra Energi Data Service, fordelt på lokale dage. */
export function spotIntoDays(records: { ms: number; dkkPerMWh: number | null }[], res: number): Map<string, SpotDay> {
  const out = new Map<string, SpotDay>();
  for (const r of records) {
    if (r.dkkPerMWh == null) continue;
    const d = localDay(new Date(r.ms).toISOString());
    let day = out.get(d);
    if (!day) {
      day = { r: res, p: new Array(Math.round(dayMinutes(d) / res)).fill(null) };
      out.set(d, day);
    }
    const idx = Math.round((r.ms - dayStart(d)) / (res * 60_000));
    if (idx >= 0 && idx < day.p.length) day.p[idx] = Math.round(r.dkkPerMWh * 1000) / 1_000_000;
  }
  return out;
}

const toDay = (v: unknown): string | null => {
  if (!v) return null;
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? localDay(new Date(ms).toISOString()) : null;
};

/** Læser Eloverbliks getcharges. */
export function parseCharges(body: any): { periods: TariffPeriod[]; subscriptions: Subscription[]; errors: string[] } {
  const periods: TariffPeriod[] = [];
  const subscriptions: Subscription[] = [];
  const errors: string[] = [];
  for (const item of body?.result ?? []) {
    if (item?.success === false) {
      errors.push(String(item?.errorText ?? item?.errorCode ?? "fejl"));
      continue;
    }
    const r = item?.result ?? item;
    for (const t of r?.tariffs ?? []) {
      const prices = [...(t?.prices ?? [])]
        .map((p: any) => ({ pos: num(p?.position) ?? 0, price: num(p?.price) ?? 0 }))
        .sort((a, b) => a.pos - b.pos)
        .map((p) => p.price);
      const from = toDay(t?.validFromDate) ?? "2000-01-01";
      periods.push({ name: String(t?.name ?? "Tarif"), owner: String(t?.owner ?? ""), from, to: toDay(t?.validToDate), prices });
    }
    for (const s of r?.subscriptions ?? []) {
      const validTo = toDay(s?.validToDate);
      if (validTo && validTo <= localDay(new Date().toISOString())) continue;
      subscriptions.push({
        name: String(s?.name ?? "Abonnement"),
        owner: String(s?.owner ?? ""),
        price: num(s?.price) ?? 0,
        periodType: s?.periodType ? String(s.periodType) : null,
        quantity: num(s?.quantity) ?? 1,
      });
    }
  }
  return { periods, subscriptions, errors };
}

/** Læser rækker fra DatahubPricelist (Energi Data Service) til tarifperioder. */
export function parseDatahubPricelist(records: any[], name: string, owner: string): TariffPeriod[] {
  const out: TariffPeriod[] = [];
  for (const r of records ?? []) {
    const from = toDay(String(r?.ValidFrom ?? "").slice(0, 10));
    if (!from) continue;
    const to = r?.ValidTo ? toDay(String(r.ValidTo).slice(0, 10)) : null;
    const prices: number[] = [];
    for (let h = 1; h <= 24; h++) {
      const v = num(r?.[`Price${h}`]);
      prices.push(v ?? NaN);
    }
    const p1 = prices[0];
    const filled = prices.every((v) => Number.isNaN(v) || v === p1) || prices.slice(1).every(Number.isNaN) ? [Number.isNaN(p1) ? 0 : p1] : prices.map((v) => (Number.isNaN(v) ? p1 : v));
    out.push({ name, owner, from, to, prices: filled });
  }
  return out;
}

/**
 * Fletter historik ind under Eloverbliks aktuelle perioder: en historisk periode
 * beholdes kun for dage før den ældste aktuelle periode for samme tarif.
 */
export function mergeTariffHistory(current: TariffPeriod[], history: TariffPeriod[]): TariffPeriod[] {
  const out = [...current];
  const earliest = new Map<string, string>();
  for (const p of current) {
    const k = `${p.name}|${p.owner}`;
    const e = earliest.get(k);
    if (!e || p.from < e) earliest.set(k, p.from);
  }
  for (const h of history) {
    const cut = earliest.get(`${h.name}|${h.owner}`);
    if (!cut || h.from >= cut) continue;
    const to = h.to && h.to < cut ? h.to : cut;
    if (to <= h.from) continue;
    out.push({ ...h, to });
  }
  return out;
}

export { addDays };

/** Energinets GLN (system-, net- og indfødningstariffer). */
export const ENERGINET_GLN = "5790000432752";

/** Tariffer, der kun gælder for produktion/salg (indfødning, balance). */
export const isProductionTariff = (name: string) => /indf[øo]dning|produktion/i.test(name);

/**
 * Netselskabets almindelige forbrugstarif for C-kunder (husstande) og rabatten på den,
 * fx "Nettarif C", "Nettarif C time", "Rabat på Nettarif C - KONSTANT Net A/S".
 * Ikke "lokal kollektiv", indfødning eller A/B-tariffer.
 */
export function gridCKind(note: string): "tariff" | "rebate" | null {
  const n = note.replace(/\s+/g, " ").trim();
  if (/lokal|kollektiv|indf[øo]dning|produktion/i.test(n)) return null;
  if (/^nettarif c( time)?$/i.test(n)) return "tariff";
  if (/^rabat( på)? nettarif c( time)?( -.*)?$/i.test(n)) return "rebate";
  return null;
}

/**
 * Netselskabets C-tarif fra DatahubPricelist-rækker, samlet under to faste navne,
 * så skiftende navne ("Nettarif C time" → "Nettarif C") bliver én tarif over tid.
 */
export function parseGridCTariffs(records: any[], owner: string): TariffPeriod[] {
  const out: TariffPeriod[] = [];
  for (const kind of ["tariff", "rebate"] as const) {
    const rows = (records ?? []).filter((r) => gridCKind(String(r?.Note ?? "")) === kind);
    const name = kind === "tariff" ? "Nettarif C (netselskab)" : "Rabat på nettarif C (netselskab)";
    const periods = parseDatahubPricelist(rows, name, owner).sort((a, b) => a.from.localeCompare(b.from));
    // Overlappende perioder (samme tarif under to navne): den senest startede gælder.
    for (let i = 0; i < periods.length; i++) {
      const next = periods.slice(i + 1).find((p) => p.from > periods[i].from);
      if (next && (!periods[i].to || periods[i].to! > next.from)) periods[i] = { ...periods[i], to: next.from };
    }
    const seen = new Set<string>();
    for (const p of periods) {
      if (seen.has(p.from)) continue;
      seen.add(p.from);
      if (!p.to || p.to > p.from) out.push(p);
    }
  }
  return out;
}
