import { elafgift, isTaxTariff } from "./elafgift";
import { dayMinutes, dayStart, localHourMinute } from "./time";
import type { DaySummary, MeterDay, PriceSlot, Settings, SpotDay, Subscription, TariffPeriod, TariffSet } from "./types";

export const VAT = 1.25;
const SLOT = 15;

interface DayTariffs {
  /** Net- og systemtariffer (uden afgift). */
  grid: number[][];
  /** Elafgift som tarif fra Eloverblik (bruges kun, hvis satsen ikke er kendt). */
  tax: number[][];
  /** Sand hvis mindst én tarif er skønnet (ingen periode dækker dagen). */
  est: boolean;
}

const groupKey = (p: TariffPeriod) => `${p.name}|${p.owner}`;

/** Vælger den gyldige periode for hver tarif på en dag. */
export function tariffsForDay(periods: TariffPeriod[], day: string): DayTariffs {
  const groups = new Map<string, TariffPeriod[]>();
  for (const p of periods) {
    const k = groupKey(p);
    const list = groups.get(k);
    if (list) list.push(p);
    else groups.set(k, [p]);
  }
  const out: DayTariffs = { grid: [], tax: [], est: false };
  for (const list of groups.values()) {
    let hit = list.find((p) => p.from <= day && (p.to == null || day < p.to));
    if (!hit) {
      const earliest = list.reduce((a, b) => (b.from < a.from ? b : a));
      // Før den ældste kendte periode: brug den som skøn. Efter at tariffen er ophørt: den gælder ikke.
      if (day < earliest.from) {
        hit = earliest;
        out.est = true;
      }
    }
    if (!hit || hit.prices.length === 0) continue;
    (isTaxTariff(hit.name) ? out.tax : out.grid).push(hit.prices);
  }
  return out;
}

function pick(prices: number[], hour: number, quarter: number): number {
  if (prices.length === 1) return prices[0];
  if (prices.length === 24) return prices[hour] ?? 0;
  if (prices.length === 96) return prices[hour * 4 + quarter] ?? 0;
  return prices[Math.min(hour, prices.length - 1)] ?? 0;
}

function spotAt(spot: SpotDay | null, slot: number): number | null {
  if (!spot) return null;
  const idx = Math.floor((slot * SLOT) / spot.r);
  const v = spot.p[idx];
  return v == null ? null : v;
}

/** Prisen pr. kvarter for en lokal dag. */
export function slotPrices(day: string, spot: SpotDay | null, periods: TariffPeriod[], settings: Settings, production: TariffPeriod[] = []): { slots: PriceSlot[]; est: boolean } {
  const start = dayStart(day);
  const minutes = dayMinutes(day);
  const normal = minutes === 1440;
  const t = tariffsForDay(periods, day);
  const pt = tariffsForDay(production, day);
  const fixedTax = elafgift(day);
  const slots: PriceSlot[] = [];
  for (let s = 0; s < minutes / SLOT; s++) {
    const ms = start + s * SLOT * 60_000;
    let hour: number;
    let minute: number;
    if (normal) {
      hour = Math.floor((s * SLOT) / 60);
      minute = (s * SLOT) % 60;
    } else {
      ({ hour, minute } = localHourMinute(ms));
    }
    const q = Math.floor(minute / 15);
    const tariff = t.grid.reduce((sum, p) => sum + pick(p, hour, q), 0);
    const tax = fixedTax ?? t.tax.reduce((sum, p) => sum + pick(p, hour, q), 0);
    const sp = spotAt(spot, s);
    const total = sp == null ? null : (sp + tariff + tax + settings.markup) * VAT;
    const sellTariff = pt.grid.reduce((sum, p) => sum + pick(p, hour, q), 0);
    const sell = sp == null ? null : sp - sellTariff - settings.sellFee;
    slots.push({ t: ms, spot: sp, tariff, tax, markup: settings.markup, total, sellTariff, sell });
  }
  return { slots, est: t.est };
}

export interface MeterRow {
  t: number;
  /** kWh købt. */
  k: number | null;
  /** Pris inkl. moms, DKK/kWh. */
  p: number | null;
  /** Udgift, kr. */
  c: number | null;
  /** kWh solgt. */
  x: number | null;
  /** Salgspris (spot minus fradrag), DKK/kWh. */
  sp: number | null;
}

function avg(values: (number | null)[]): number | null {
  let s = 0;
  let n = 0;
  for (const v of values) {
    if (v == null) continue;
    s += v;
    n++;
  }
  return n ? s / n : null;
}

/** Måledata med priser, ét felt pr. måleinterval. */
export function meterRows(day: string, meter: MeterDay, spot: SpotDay | null, periods: TariffPeriod[], settings: Settings) {
  const { slots, est } = slotPrices(day, spot, periods, settings);
  const per = Math.max(1, Math.round(meter.r / SLOT));
  const start = dayStart(day);
  const n = Math.max(meter.i.length, meter.x?.length ?? 0);
  const rows: MeterRow[] = [];
  for (let j = 0; j < n; j++) {
    const part = slots.slice(j * per, j * per + per);
    const p = avg(part.map((s) => s.total));
    const spotAvg = avg(part.map((s) => s.spot));
    const k = meter.i[j] ?? null;
    const x = meter.x?.[j] ?? null;
    rows.push({
      t: start + j * meter.r * 60_000,
      k,
      p,
      c: k != null && p != null ? k * p : null,
      x,
      sp: spotAvg == null ? null : spotAvg - settings.sellFee,
    });
  }
  return { rows, est };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Dagens tal til oversigten. */
export function summarizeDay(day: string, meter: MeterDay, spot: SpotDay | null, periods: TariffPeriod[], settings: Settings): DaySummary {
  const { rows, est } = meterRows(day, meter, spot, periods, settings);
  let kwh = 0;
  let cost = 0;
  let exp = 0;
  let rev = 0;
  let missing = 0;
  for (const r of rows) {
    if (r.k != null) {
      kwh += r.k;
      if (r.c != null) cost += r.c;
      else if (r.k > 0) missing++;
    }
    if (r.x != null) {
      exp += r.x;
      if (r.sp != null) rev += r.x * r.sp;
    }
  }
  return [round(kwh, 3), round(cost, 2), round(exp, 3), round(rev, 2), est ? 1 : 0, missing];
}

/** Faste abonnementer pr. måned, kr. inkl. moms. */
export function monthlySubscriptions(set: TariffSet | null, settings: Settings): number {
  let sum = 0;
  for (const s of set?.subscriptions ?? []) {
    const q = s.quantity || 1;
    const pt = (s.periodType ?? "").toUpperCase();
    if (pt === "P1D" || pt === "DAY") sum += s.price * q * 30.44;
    else if (pt === "P1Y" || pt === "YEAR") sum += (s.price * q) / 12;
    else sum += s.price * q;
  }
  return round(sum * VAT + settings.supplierMonthly, 2);
}

export function subscriptionLines(subs: Subscription[]) {
  return subs.map((s) => ({ name: s.name, price: s.price, periodType: s.periodType }));
}
