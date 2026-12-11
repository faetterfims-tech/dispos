import { copenhagenToUtc, localDay, TIME_ZONE } from "../solar/time";

export { localDay, TIME_ZONE };

/** UTC-ms for lokal midnat på en dag ("2026-12-11"). */
export function dayStart(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return copenhagenToUtc(y, m, d);
}

/** Lægger dage til en dato-streng. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Antal minutter i en lokal dag (1380, 1440 eller 1500 ved sommertid). */
export function dayMinutes(day: string): number {
  return Math.round((dayStart(addDays(day, 1)) - dayStart(day)) / 60_000);
}

export function todayLocal(now = Date.now()): string {
  return localDay(new Date(now).toISOString());
}

const hm = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Lokal time og minut for et UTC-tidspunkt. */
export function localHourMinute(ms: number): { hour: number; minute: number } {
  const parts = hm.formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { hour: get("hour"), minute: get("minute") };
}

/** Alle dage fra og med `from` til og med `to`. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
