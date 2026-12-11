const nf = (d: number) => new Intl.NumberFormat("da-DK", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Tre betydende cifre som i Min Strøm: 183 · 90,1 · 2,08. */
export function fmt3(v: number): string {
  const a = Math.abs(v);
  if (a >= 10_000) return `${nf(0).format(v / 1000)}k`;
  if (a >= 1000) return `${nf(1).format(v / 1000)}k`;
  if (a >= 100) return nf(0).format(v);
  if (a >= 10) return nf(1).format(v);
  return nf(2).format(v);
}

export const fmtKr = (v: number) => `${nf(0).format(v)} kr`;

export function fmtKwh(v: number): string {
  return `${a10(v)} kWh`;
}
const a10 = (v: number) => (Math.abs(v) >= 100 ? nf(0).format(v) : Math.abs(v) >= 10 ? nf(1).format(v) : nf(2).format(v));

export function fmtPrice(v: number | null | undefined, d = 2): string {
  return v == null || !Number.isFinite(v) ? "–" : nf(d).format(v);
}

export const MONTHS = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];
export const MONTHS_SHORT = ["Jan.", "Feb.", "Mar.", "Apr.", "Maj", "Jun.", "Jul.", "Aug.", "Sep.", "Okt.", "Nov.", "Dec."];

export function monthName(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const n = MONTHS[m - 1];
  return `${n[0].toUpperCase()}${n.slice(1)} ${y}`;
}

export function weekdayDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const s = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return s[0].toUpperCase() + s.slice(1);
}
