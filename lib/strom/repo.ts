import "server-only";
import { get, hgetall, hset, mget, mset, set, setEx } from "../store";
import { monthlySubscriptions, summarizeDay } from "./calc";
import { fetchPricelist, fetchSpot, gridCFrom, tariffHistoryFrom } from "./eds";
import { charges, eloverblikConfigured, meteringPoints, timeSeries, type MeteringPoint } from "./eloverblik";
import { isTaxTariff } from "./elafgift";
import { ENERGINET_GLN, isProductionTariff, mergeIntoDays, mergeTariffHistory, parseCharges, parseTimeSeries } from "./parse";
import { addDays, localDay, localHourMinute, todayLocal } from "./time";
import { DEFAULT_SETTINGS, type DaySummary, type TariffPeriod, type MeterDay, type Settings, type SpotDay, type TariffSet } from "./types";

/**
 * Lageret for Strøm (Upstash Redis):
 *   strom:m:<dag>    måledata for en lokal dag (MeterDay)
 *   strom:s:<dag>    spotpriser for en lokal dag (SpotDay)
 *   strom:sum        hash dag → DaySummary (det, oversigten viser)
 *   strom:tariffs    tariffer og abonnementer (TariffSet)
 *   strom:settings   tillæg m.m.
 *   strom:meta       hash med målepunkter, indsamlingens fremdrift og fejl
 */
const K = {
  meter: (d: string) => `strom:m:${d}`,
  spot: (d: string) => `strom:s:${d}`,
  sum: "strom:sum",
  tariffs: "strom:tariffs",
  settings: "strom:settings",
  meta: "strom:meta",
  spotCheck: (d: string) => `strom:spotcheck:${d}`,
};

export const priceArea = () => (process.env.STROM_PRICE_AREA ?? "DK1").trim().toUpperCase() || "DK1";

/** Hvor langt tilbage vi henter (Eloverblik har 5 år + indeværende). */
const HISTORY_YEARS = 5;
/** Antal dage pr. kald til Eloverblik ved indsamling af historik. */
const BACKFILL_CHUNK = 60;
/** De seneste dage hentes hver gang, så rettelser kommer med. */
const RECENT_DAYS = 10;

const parse = <T>(s: string | null): T | null => {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(parse<Partial<Settings>>(await get(K.settings)) ?? {}) };
}

export async function saveSettings(s: Settings): Promise<void> {
  await set(K.settings, JSON.stringify(s));
  await hset(K.meta, { rebuild: "1" });
}

export async function getTariffs(): Promise<TariffSet | null> {
  return parse<TariffSet>(await get(K.tariffs));
}

export async function getMeta(): Promise<Record<string, string>> {
  return hgetall(K.meta);
}

export async function getSummaries(): Promise<Record<string, DaySummary>> {
  const raw = await hgetall(K.sum);
  const out: Record<string, DaySummary> = {};
  for (const [d, v] of Object.entries(raw)) {
    const s = parse<DaySummary>(v);
    if (s) out[d] = s;
  }
  return out;
}

export async function getMeterDay(day: string): Promise<MeterDay | null> {
  return parse<MeterDay>(await get(K.meter(day)));
}

async function readMany<T>(keys: string[]): Promise<(T | null)[]> {
  const out: (T | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const part = await mget(keys.slice(i, i + 100));
    for (const v of part) out.push(parse<T>(v));
  }
  return out;
}

/** Gemmer spotpriser for dage. */
async function saveSpot(days: Map<string, SpotDay>): Promise<void> {
  const entries: Record<string, string> = {};
  for (const [d, v] of days) entries[K.spot(d)] = JSON.stringify(v);
  await mset(entries);
}

/**
 * Spotpriser for de givne dage. Mangler nogle, hentes de fra Energi Data Service.
 * Morgendagens priser forsøges først efter 12:30, og højst hvert 5. minut.
 */
export async function ensureSpot(days: string[], now = Date.now()): Promise<Map<string, SpotDay>> {
  const out = new Map<string, SpotDay>();
  if (days.length === 0) return out;
  const stored = await readMany<SpotDay>(days.map(K.spot));
  const missing: string[] = [];
  days.forEach((d, i) => {
    const v = stored[i];
    if (v) out.set(d, v);
    else missing.push(d);
  });
  if (missing.length === 0) return out;

  const today = todayLocal(now);
  const { hour, minute } = localHourMinute(now);
  const wanted: string[] = [];
  for (const d of missing) {
    if (d > addDays(today, 1)) continue;
    if (d === addDays(today, 1) && hour * 60 + minute < 12 * 60 + 30) continue;
    wanted.push(d);
  }
  if (wanted.length === 0) return out;
  // Undgå at spørge igen og igen efter priser, der ikke findes endnu.
  const recent = await mget(wanted.map(K.spotCheck));
  const ask = wanted.filter((_, i) => !recent[i]);
  if (ask.length === 0) return out;

  ask.sort();
  const area = priceArea();
  // Hent i bidder af højst ~3 måneder.
  for (let i = 0; i < ask.length; ) {
    const from = ask[i];
    let j = i;
    while (j + 1 < ask.length && ask[j + 1] <= addDays(from, 92)) j++;
    const to = ask[j];
    const fetched = await fetchSpot(area, from, to);
    if (fetched.size) await saveSpot(fetched);
    for (const [d, v] of fetched) if (days.includes(d)) out.set(d, v);
    const notFound = ask.slice(i, j + 1).filter((d) => !fetched.has(d));
    for (const d of notFound) await setEx(K.spotCheck(d), "1", d >= today ? 300 : 6 * 3600);
    i = j + 1;
  }
  return out;
}

interface Points {
  consumption: MeteringPoint | null;
  production: MeteringPoint | null;
  all: MeteringPoint[];
}

async function points(meta: Record<string, string>, log: string[]): Promise<Points> {
  let all = parse<MeteringPoint[]>(meta.points ?? null);
  const fresh = meta.pointsAt && Date.now() - Date.parse(meta.pointsAt) < 24 * 3600_000;
  if (!all || !fresh) {
    all = await meteringPoints();
    await hset(K.meta, { points: JSON.stringify(all), pointsAt: new Date().toISOString() });
    log.push(`Målepunkter: ${all.map((p) => `${p.type} ${p.id}`).join(", ") || "ingen"}`);
  }
  const wanted = process.env.ELOVERBLIK_METERING_POINT?.trim();
  const consumption = (wanted && all.find((p) => p.id === wanted)) || all.find((p) => p.type === "E17") || null;
  const production = all.find((p) => p.type === "E18") ?? null;
  return { consumption, production, all };
}

const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return String(h);
};

/** Henter tariffer og abonnementer (én gang i døgnet). Returnerer sand, hvis de er ændret. */
async function refreshTariffs(meta: Record<string, string>, ids: string[], log: string[], force = false): Promise<boolean> {
  const fresh = meta.chargesAt && Date.now() - Date.parse(meta.chargesAt) < 20 * 3600_000;
  if (fresh && !force) return false;
  // Kun forbrugsmålepunktets tariffer bruges i købsprisen. Produktionsmålepunktets
  // (indfødning, balance) bliver ellers lagt oven i købsprisen ved en fejl.
  const [consumptionId, ...otherIds] = ids;
  const parsed = parseCharges(await charges([consumptionId]));
  parsed.periods = parsed.periods.filter((p) => !isProductionTariff(p.name));
  if (parsed.errors.length) log.push(`Tariffer: ${parsed.errors.join("; ")}`);
  // Netselskabets GLN: ejer af en ikke-Energinet-tarif på et af målepunkterne.
  let gridOwner = parsed.periods.find((p) => p.owner && p.owner !== ENERGINET_GLN && !isTaxTariff(p.name))?.owner ?? "";
  // Produktionsmålepunktet: dets tariffer (indfødning, balance) bruges til salgsprisen,
  // og det kan afsløre netselskabet, hvis forbrugsmålepunktet ikke gør.
  let production: TariffPeriod[] = [];
  if (otherIds.length) {
    try {
      const other = parseCharges(await charges(otherIds));
      production = other.periods.filter((p) => isProductionTariff(p.name) && !isTaxTariff(p.name));
      if (!gridOwner) gridOwner = other.periods.find((p) => p.owner && p.owner !== ENERGINET_GLN && !isTaxTariff(p.name))?.owner ?? "";
      if (production.length) log.push(`Tariffer for salg: ${production.length} perioder.`);
    } catch (err) {
      log.push(`Tariffer for salg: ${(err as Error).message}`);
    }
  }
  // Alt fra DatahubPricelist hentes i ét kald (Energi Data Service tillader ét kald pr. minut).
  const names = new Map<string, { name: string; owner: string }>();
  for (const p of parsed.periods) if (!isTaxTariff(p.name)) names.set(`${p.name}|${p.owner}`, p);
  const hasGridConsumption = parsed.periods.some((p) => p.owner === gridOwner && !isTaxTariff(p.name));
  const owners = [...[...names.values()].map((n) => n.owner), ...(gridOwner && !hasGridConsumption ? [gridOwner] : [])];
  let recs: unknown[] = [];
  let failed = false;
  try {
    recs = await fetchPricelist(owners);
  } catch (err) {
    failed = true;
    log.push(`DatahubPricelist: ${(err as Error).message}`);
  }
  // Eloverblik sender ikke altid netselskabets forbrugstarif (fx Konstant). Så bruges
  // den tidsdifferentierede C-tarif og rabatten fra DatahubPricelist.
  let gridC: TariffPeriod[] = [];
  if (gridOwner && !hasGridConsumption && !failed) {
    gridC = gridCFrom(recs, gridOwner);
    log.push(`Netselskabets tarif (C): ${gridC.length} perioder fra DatahubPricelist.`);
  }
  if (parsed.periods.length === 0 && gridC.length === 0 && !failed) {
    log.push("Eloverblik returnerede ingen tariffer.");
    await hset(K.meta, { chargesAt: new Date().toISOString() });
    return false;
  }
  // Historik for de samme tariffer (elafgiften har sin egen tabel).
  const history: TariffPeriod[] = [];
  for (const { name, owner } of names.values()) history.push(...tariffHistoryFrom(recs, name, owner));
  const historyOk = history.length > 0;
  // Fejler et kald (fx HTTP 429 fra Energi Data Service), beholdes de gemte tariffer,
  // så købsprisen ikke mister netselskabets tarif eller historikken. Næste kørsel prøver igen.
  const prev = await getTariffs();
  if (failed && prev && prev.periods.length) {
    await set(K.tariffs, JSON.stringify({ ...prev, production: production.length ? production : prev.production }));
    await hset(K.meta, { chargesAt: new Date(Date.now() - 19 * 3600_000).toISOString() });
    log.push("Tariffer: et kald fejlede, så de gemte tariffer beholdes. Prøver igen om lidt.");
    return false;
  }
  const set_: TariffSet = {
    periods: [...mergeTariffHistory(parsed.periods, history), ...gridC],
    subscriptions: parsed.subscriptions,
    fetchedAt: new Date().toISOString(),
    history: historyOk ? "datahub" : "none",
    production,
  };
  const before = meta.tariffHash;
  const after = hash(JSON.stringify(set_.periods));
  await set(K.tariffs, JSON.stringify(set_));
  await hset(K.meta, { chargesAt: set_.fetchedAt, tariffHash: after, ...(before !== after ? { rebuild: "1" } : {}) });
  log.push(`Tariffer: ${parsed.periods.length} aktuelle, ${history.length} historiske perioder.`);
  return before !== after;
}

/** Henter måledata for [from, to) og gemmer dag for dag. Returnerer de dage, der fik data. */
async function fetchMeter(p: Points, from: string, to: string): Promise<Set<string>> {
  const ids = [p.consumption, p.production].filter(Boolean).map((m) => m!.id);
  if (ids.length === 0) return new Set();
  const { points: pts, errors } = parseTimeSeries(await timeSeries(ids, from, to, "Actual"));
  if (errors.length && pts.length === 0 && errors.every((e) => !/no ?data|ingen/i.test(e))) {
    throw new Error(`Eloverblik: ${errors.join("; ")}`);
  }
  const imp = pts.filter((x) => x.id === p.consumption?.id);
  const exp = pts.filter((x) => p.production && x.id === p.production.id);
  if (pts.length === 0) return new Set();

  // Læs eksisterende dage, flet og gem.
  const touchedDays = new Set<string>();
  const map = new Map<string, MeterDay>();
  const allDays = new Set<string>();
  for (const x of pts) allDays.add(localDay(new Date(x.ms).toISOString()));
  const list = [...allDays];
  const existing = await readMany<MeterDay>(list.map(K.meter));
  list.forEach((d, i) => {
    if (existing[i]) map.set(d, existing[i]!);
  });
  for (const d of mergeIntoDays(imp, "i", map)) touchedDays.add(d);
  for (const d of mergeIntoDays(exp, "x", map)) touchedDays.add(d);
  const entries: Record<string, string> = {};
  for (const d of touchedDays) entries[K.meter(d)] = JSON.stringify(map.get(d));
  await mset(entries);
  return touchedDays;
}

/**
 * Genberegner dagsopsummeringer. Stopper pænt, hvis spotpriserne ikke kan hentes lige nu
 * (fx HTTP 429 fra Energi Data Service), og returnerer de resterende dage, så de prøves igen.
 * En forgangen dag uden spotpris opsummeres ikke, men venter, til prisen findes.
 */
async function summarize(days: string[], deadline: number, log: string[] = []): Promise<{ done: string[]; left: string[] }> {
  const [tariffs, settings] = await Promise.all([getTariffs(), getSettings()]);
  const periods = tariffs?.periods ?? [];
  const today = todayLocal();
  const done: string[] = [];
  const waiting: string[] = [];
  const sorted = [...days].sort();
  for (let i = 0; i < sorted.length; i += 60) {
    if (Date.now() > deadline) return { done, left: [...waiting, ...sorted.slice(i)] };
    const part = sorted.slice(i, i + 60);
    const meters = await readMany<MeterDay>(part.map(K.meter));
    let spots: Map<string, SpotDay>;
    try {
      spots = await ensureSpot(part);
    } catch (err) {
      log.push(`Spotpriser til opsummering: ${(err as Error).message} — prøver igen senere.`);
      return { done, left: [...waiting, ...sorted.slice(i)] };
    }
    const fields: Record<string, string> = {};
    part.forEach((d, j) => {
      const m = meters[j];
      if (!m) return;
      const spot = spots.get(d) ?? null;
      if (!spot && d < today) {
        waiting.push(d);
        return;
      }
      fields[d] = JSON.stringify(summarizeDay(d, m, spot, periods, settings));
      done.push(d);
    });
    if (Object.keys(fields).length) await hset(K.sum, fields);
  }
  return { done, left: waiting };
}

/**
 * Finder dage med gemte måledata, men uden opsummering (fx tabt ved en tidligere fejl).
 * Kører højst én gang i døgnet.
 */
async function findUnsummarized(meta: Record<string, string>, today: string): Promise<string[]> {
  if (meta.gapCheck === today) return [];
  const from = meta.backTo && meta.backTo < today ? meta.backTo : addDays(today, -366 * HISTORY_YEARS);
  const summed = new Set(Object.keys(await hgetall(K.sum)));
  const candidates: string[] = [];
  for (let d = from; d <= today; d = addDays(d, 1)) if (!summed.has(d)) candidates.push(d);
  const found: string[] = [];
  for (let i = 0; i < candidates.length; i += 200) {
    const part = candidates.slice(i, i + 200);
    const vals = await mget(part.map(K.meter));
    part.forEach((d, j) => {
      if (vals[j]) found.push(d);
    });
  }
  await hset(K.meta, { gapCheck: today });
  return found;
}

export interface SyncResult {
  ok: boolean;
  done: boolean;
  log: string[];
  backTo: string | null;
  error?: string;
}

/**
 * Én indsamlingsrunde. Kaldes af GitHub Actions og af siden. Holder sig inden for `budgetMs`
 * og gemmer efter hvert trin, så intet går tabt, hvis den afbrydes.
 */
export async function sync(budgetMs = 45_000, opts: { forceTariffs?: boolean } = {}): Promise<SyncResult> {
  const start = Date.now();
  const deadline = start + budgetMs;
  const log: string[] = [];
  const today = todayLocal();
  let meta = await getMeta();

  // 1. Spotpriser for i dag og i morgen — virker også uden Eloverblik.
  try {
    const s = await ensureSpot([today, addDays(today, 1)]);
    log.push(`Spotpriser: ${s.has(addDays(today, 1)) ? "i dag og i morgen" : s.has(today) ? "i dag" : "ingen"}`);
  } catch (err) {
    log.push(`Spotpriser: ${(err as Error).message}`);
  }

  if (!eloverblikConfigured()) {
    return { ok: true, done: true, log: [...log, "ELOVERBLIK_REFRESH_TOKEN er ikke sat — kun priser."], backTo: null };
  }

  try {
    const p = await points(meta, log);
    if (!p.consumption) throw new Error("Fandt intet forbrugsmålepunkt (E17) på Eloverblik-kontoen. Er målepunktet tilknyttet under Datadeling?");
    const ids = [p.consumption.id, ...(p.production ? [p.production.id] : [])];

    // 2. Tariffer
    try {
      await refreshTariffs(meta, ids, log, opts.forceTariffs);
    } catch (err) {
      log.push(`Tariffer: ${(err as Error).message}`);
    }
    meta = await getMeta();

    // 3. De seneste dage
    const touched = new Set<string>();
    const recent = await fetchMeter(p, addDays(today, -RECENT_DAYS), addDays(today, 1));
    recent.forEach((d) => touched.add(d));
    const latest = [...recent].sort().pop();
    log.push(`Seneste ${RECENT_DAYS} dage: ${recent.size} dage med data.`);
    await hset(K.meta, { lastSync: new Date().toISOString(), lastError: "", ...(latest ? { lastMeterDay: latest } : {}) });

    // 4. Historik bagud, bid for bid
    let backTo = meta.backTo || addDays(today, -RECENT_DAYS);
    let empty = Number(meta.backEmpty || 0);
    const limit = addDays(today, -366 * HISTORY_YEARS);
    let backDone = meta.backDone === "1";
    while (!backDone && Date.now() < deadline - 15_000) {
      const from = backTo > addDays(limit, BACKFILL_CHUNK) ? addDays(backTo, -BACKFILL_CHUNK) : limit;
      const got = await fetchMeter(p, from, backTo);
      got.forEach((d) => touched.add(d));
      empty = got.size === 0 ? empty + 1 : 0;
      backTo = from;
      backDone = backTo <= limit || empty >= 3;
      await hset(K.meta, { backTo, backEmpty: String(empty), backDone: backDone ? "1" : "" });
      log.push(`Historik ${from} → ${got.size} dage med data.`);
    }

    // 5. Opsummeringer: alle dage ved ændrede tariffer/indstillinger, ellers kun de berørte.
    let toSum = [...touched];
    const pending = parse<string[]>(meta.sumLeft ?? null) ?? [];
    if (meta.rebuild === "1") {
      const all = Object.keys(await hgetall(K.sum));
      toSum = [...new Set([...all, ...toSum])];
      await hset(K.meta, { rebuild: "" });
    }
    const gaps = await findUnsummarized(meta, today);
    if (gaps.length) log.push(`Fandt ${gaps.length} dage med måledata uden opsummering.`);
    toSum = [...new Set([...toSum, ...pending, ...gaps])];
    const { done, left } = await summarize(toSum, deadline, log);
    await hset(K.meta, { sumLeft: left.length ? JSON.stringify(left) : "" });
    log.push(`Opsummeret ${done.length} dage${left.length ? `, ${left.length} venter` : ""}.`);

    return { ok: true, done: backDone && left.length === 0, log, backTo };
  } catch (err) {
    const msg = (err as Error).message;
    await hset(K.meta, { lastError: msg, lastErrorAt: new Date().toISOString() }).catch(() => undefined);
    return { ok: false, done: false, log, backTo: meta.backTo ?? null, error: msg };
  }
}

export async function subscriptionsPerMonth(): Promise<number> {
  const [t, s] = await Promise.all([getTariffs(), getSettings()]);
  return monthlySubscriptions(t, s);
}

/** Nulstiller indsamlingen af historik (fx efter skift af målepunkt). */
export async function resetBackfill(): Promise<void> {
  await hset(K.meta, { backTo: "", backEmpty: "0", backDone: "", pointsAt: "", chargesAt: "" });
}
