/**
 * Ren logik til massage-appen (testet i core.test.ts). Ingen afhængigheder,
 * så den kan bruges både på serveren og i browseren.
 *
 * To personer: "owner" (Daniel, logget ind med Dispos-koden) og "partner"
 * (Sofie, via sit personlige link). Tirsdag masseres Daniel, torsdag Sofie.
 *
 * Konkurrencen er et løbende regnskab over faktisk givet tid: giver Daniel
 * 8 min ekstra torsdag, står Sofie i 8 min "gæld", og de lægges automatisk
 * oven i Daniels næste massage.
 */

export type Person = "owner" | "partner";
export const PEOPLE: Person[] = ["owner", "partner"];
export const isPerson = (v: unknown): v is Person => v === "owner" || v === "partner";
export const other = (p: Person): Person => (p === "owner" ? "partner" : "owner");

export type ZoneId = "fodder" | "laegge" | "laar" | "baller" | "laend" | "ryg" | "skuldre" | "nakke" | "haender";

export interface Zone {
  id: ZoneId;
  name: string;
  /** Standardtid i minutter */
  min: number;
  /** Kort tip til den, der masserer */
  tip: string;
}

/** I den rækkefølge massagen går: nedefra og op på bagsiden, til sidst hænderne. */
export const ZONES: Zone[] = [
  { id: "fodder", name: "Fødder", min: 3, tip: "Tommelfingre i lange strøg under foden. Tryk på hælen og hver tå." },
  { id: "laegge", name: "Lægge", min: 3, tip: "Lange strøg op mod knæet. Ælt læggen blødt mellem hænderne." },
  { id: "laar", name: "Lår", min: 3, tip: "Hele hånden i lange strøg op ad låret. Undgå knæhasen." },
  { id: "baller", name: "Baller", min: 2, tip: "Cirkler med håndroden eller knoerne. Godt fast tryk." },
  { id: "laend", name: "Lænd", min: 3, tip: "Håndroden langs rygsøjlen, aldrig direkte på knoglerne." },
  { id: "ryg", name: "Ryg", min: 4, tip: "Lange strøg fra lænden op mod skuldrene og ud til siderne." },
  { id: "skuldre", name: "Skuldre", min: 4, tip: "Ælt kappemusklen mellem tommel og fingre. Find knuderne." },
  { id: "nakke", name: "Nakke", min: 6, tip: "Langsomme cirkler med fingerspidserne op til hårgrænsen. Tag god tid." },
  { id: "haender", name: "Hænder", min: 2, tip: "Tryk i håndfladen med tommelfingeren og træk blidt i hver finger." },
];

export const ZONE_IDS = ZONES.map((z) => z.id);
export const isZone = (v: unknown): v is ZoneId => typeof v === "string" && (ZONE_IDS as string[]).includes(v);
export const zoneName = (id: ZoneId) => ZONES.find((z) => z.id === id)?.name ?? id;

export type Pressure = "blid" | "mellem" | "fast";
export const PRESSURES: { id: Pressure; name: string }[] = [
  { id: "blid", name: "Blid" },
  { id: "mellem", name: "Mellem" },
  { id: "fast", name: "Fast" },
];
const isPressure = (v: unknown): v is Pressure => v === "blid" || v === "mellem" || v === "fast";

export const MIN_ZONE_MIN = 1;
export const MAX_ZONE_MIN = 30;
/** Højst så meget "gæld" lægges oven i én massage. Resten venter til næste gang. */
export const MAX_EXTRA_MIN = 30;

/** Hvad man selv ønsker til sin næste massage. */
export interface Wish {
  zones: { zone: ZoneId; min: number }[];
  pressure: Pressure;
  note: string;
  /** ISO */
  updatedAt?: string;
}

export const defaultWish = (): Wish => ({ zones: ZONES.map((z) => ({ zone: z.id, min: z.min })), pressure: "mellem", note: "" });

export function sanitizeWish(input: unknown): Wish | null {
  if (!input || typeof input !== "object") return null;
  const w = input as Record<string, unknown>;
  if (!Array.isArray(w.zones)) return null;
  const mins = new Map<ZoneId, number>();
  for (const z of w.zones) {
    if (!z || typeof z !== "object") continue;
    const { zone, min } = z as Record<string, unknown>;
    if (!isZone(zone) || typeof min !== "number" || !Number.isFinite(min)) continue;
    mins.set(zone, Math.min(MAX_ZONE_MIN, Math.max(MIN_ZONE_MIN, Math.round(min))));
  }
  const zones = ZONES.filter((z) => mins.has(z.id)).map((z) => ({ zone: z.id, min: mins.get(z.id)! }));
  if (zones.length === 0) return null;
  return {
    zones,
    pressure: isPressure(w.pressure) ? w.pressure : "mellem",
    note: typeof w.note === "string" ? w.note.trim().slice(0, 300) : "",
  };
}

export const wishMinutes = (w: Wish) => w.zones.reduce((s, z) => s + z.min, 0);

/* ---------- Plan og timer ---------- */

export interface PlanZone {
  zone: ZoneId;
  /** Planlagt tid i sekunder */
  sec: number;
}

/** En massage, der er i gang. Gemmes på serveren, så begge telefoner viser det samme. */
export interface Active {
  id: string;
  receiver: Person;
  giver: Person;
  plan: PlanZone[];
  /** Ekstra sekunder lagt på pga. gæld */
  extraSec: number;
  pressure: Pressure;
  note: string;
  /** ms (serverens ur) */
  startedAt: number;
  /** Nuværende zone i planen */
  index: number;
  /** ms — hvornår nuværende zone startede (flyttes frem ved pause) */
  segStart: number;
  /** ms — sat, mens der er pause */
  pausedAt: number | null;
  /** Faktisk tid på afsluttede zoner */
  done: { zone: ZoneId; sec: number }[];
  /** Tæller op ved hver ændring, så to samtidige tryk ikke springer en zone over */
  rev: number;
}

export interface SessionZone {
  zone: ZoneId;
  plannedSec: number;
  sec: number;
}

/** En færdig massage. */
export interface Session {
  id: string;
  /** YYYY-MM-DD (dansk tid) */
  date: string;
  receiver: Person;
  giver: Person;
  /** ISO */
  startedAt: string;
  zones: SessionZone[];
  plannedSec: number;
  /** Faktisk givet tid i alt */
  sec: number;
  extraSec: number;
}

/**
 * Planen ud fra modtagerens ønske (eller standard) plus den tid, giveren skylder.
 * Ekstratiden fordeles efter, hvor meget tid hver zone allerede har.
 */
export function buildPlan(wish: Wish | null, owedSec: number): { plan: PlanZone[]; extraSec: number } {
  const w = wish ?? defaultWish();
  const extraMin = Math.min(MAX_EXTRA_MIN, Math.max(0, Math.round(owedSec / 60)));
  const total = wishMinutes(w);
  // Største-rest-metoden, så summen passer præcist.
  const raw = w.zones.map((z) => (z.min / total) * extraMin);
  const add = raw.map(Math.floor);
  let left = extraMin - add.reduce((s, n) => s + n, 0);
  const order = raw.map((r, i) => ({ i, rest: r - Math.floor(r) })).sort((a, b) => b.rest - a.rest || b.i - a.i);
  for (const { i } of order) {
    if (left <= 0) break;
    add[i]++;
    left--;
  }
  return { plan: w.zones.map((z, i) => ({ zone: z.zone, sec: (z.min + add[i]) * 60 })), extraSec: extraMin * 60 };
}

export function startActive(opts: { id: string; receiver: Person; wish: Wish | null; owedSec: number; now: number }): Active {
  const { plan, extraSec } = buildPlan(opts.wish, opts.owedSec);
  const w = opts.wish ?? defaultWish();
  return {
    id: opts.id,
    receiver: opts.receiver,
    giver: other(opts.receiver),
    plan,
    extraSec,
    pressure: w.pressure,
    note: w.note,
    startedAt: opts.now,
    index: 0,
    segStart: opts.now,
    pausedAt: null,
    done: [],
    rev: 1,
  };
}

/** Sekunder brugt på nuværende zone. */
export const zoneElapsed = (a: Active, now: number) => Math.max(0, Math.floor(((a.pausedAt ?? now) - a.segStart) / 1000));

/** Faktisk tid i alt indtil nu. */
export const totalElapsed = (a: Active, now: number) => a.done.reduce((s, d) => s + d.sec, 0) + (a.index < a.plan.length ? zoneElapsed(a, now) : 0);

/** Planlagt tid, der er tilbage (resten af nuværende zone + kommende zoner). */
export function remainingPlanned(a: Active, now: number): number {
  if (a.index >= a.plan.length) return 0;
  const cur = Math.max(0, a.plan[a.index].sec - zoneElapsed(a, now));
  return cur + a.plan.slice(a.index + 1).reduce((s, p) => s + p.sec, 0);
}

export type Action = "next" | "pause" | "resume" | "extend" | "shorten" | "finish" | "cancel";
export const isAction = (v: unknown): v is Action => typeof v === "string" && ["next", "pause", "resume", "extend", "shorten", "finish", "cancel"].includes(v);

/** Under så mange sekunder tæller en zone ikke med, når man afslutter. */
const MIN_COUNTED_SEC = 5;

export function toSession(a: Active, date: string): Session {
  const zones: SessionZone[] = a.plan.map((p, i) => ({ zone: p.zone, plannedSec: p.sec, sec: a.done[i]?.sec ?? 0 }));
  return {
    id: a.id,
    date,
    receiver: a.receiver,
    giver: a.giver,
    startedAt: new Date(a.startedAt).toISOString(),
    zones,
    plannedSec: a.plan.reduce((s, p) => s + p.sec, 0),
    sec: zones.reduce((s, z) => s + z.sec, 0),
    extraSec: a.extraSec,
  };
}

/**
 * Udfør et tryk. Returnerer den nye tilstand: stadig i gang, færdig (med en
 * session, der skal gemmes) eller annulleret (begge null).
 */
export function applyAction(a: Active, action: Action, now: number, date: string): { active: Active | null; session: Session | null } {
  const bump = (n: Active): Active => ({ ...n, rev: a.rev + 1 });
  const closeZone = (n: Active, minSec: number): Active => {
    const sec = zoneElapsed(n, now);
    const done = [...n.done];
    if (sec >= minSec) done[n.index] = { zone: n.plan[n.index].zone, sec };
    else done[n.index] = { zone: n.plan[n.index].zone, sec: 0 };
    return { ...n, done, index: n.index + 1, segStart: now, pausedAt: null };
  };
  const finish = (n: Active) => {
    const s = toSession(n, date);
    return { active: null, session: s.sec > 0 ? s : null };
  };

  switch (action) {
    case "cancel":
      return { active: null, session: null };
    case "pause":
      if (a.pausedAt !== null) return { active: a, session: null };
      return { active: bump({ ...a, pausedAt: now }), session: null };
    case "resume":
      if (a.pausedAt === null) return { active: a, session: null };
      return { active: bump({ ...a, segStart: a.segStart + (now - a.pausedAt), pausedAt: null }), session: null };
    case "extend":
    case "shorten": {
      const plan = a.plan.map((p, i) => (i === a.index ? { ...p, sec: Math.max(60, Math.min(MAX_ZONE_MIN * 60, p.sec + (action === "extend" ? 60 : -60))) } : p));
      return { active: bump({ ...a, plan }), session: null };
    }
    case "next": {
      const n = closeZone(a, 0);
      if (n.index >= n.plan.length) return finish(n);
      return { active: bump(n), session: null };
    }
    case "finish":
      return finish(closeZone(a, MIN_COUNTED_SEC));
  }
}

/* ---------- Skema ---------- */

/** Ugedag for en YYYY-MM-DD-dato (0 = søndag). */
export const weekday = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

export const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** Tirsdag: Daniel masseres. Torsdag: Sofie masseres. Andre dage: ingen fast aftale. */
export function receiverOn(date: string): Person | null {
  const wd = weekday(date);
  return wd === 2 ? "owner" : wd === 4 ? "partner" : null;
}

/** Næste massagedag fra og med i dag. */
export function nextMassage(today: string): { date: string; receiver: Person; daysAway: number } {
  for (let i = 0; i < 7; i++) {
    const date = addDays(today, i);
    const receiver = receiverOn(date);
    if (receiver) return { date, receiver, daysAway: i };
  }
  throw new Error("umuligt");
}

/** Dagens dato i dansk tid. */
export const copenhagenDate = (ms: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Copenhagen" }).format(new Date(ms));

/* ---------- Konkurrencen ---------- */

export interface Ledger {
  /** Sekunder givet af hver */
  gave: Record<Person, number>;
  count: Record<Person, number>;
  /** gave.owner − gave.partner. Positiv: Sofie skylder Daniel. */
  diff: number;
}

export function ledger(sessions: Session[]): Ledger {
  const gave: Record<Person, number> = { owner: 0, partner: 0 };
  const count: Record<Person, number> = { owner: 0, partner: 0 };
  for (const s of sessions) {
    gave[s.giver] += s.sec;
    count[s.giver]++;
  }
  return { gave, count, diff: gave.owner - gave.partner };
}

/** Sekunder, `giver` skylder `receiver` (0 hvis intet). */
export function owed(l: Ledger, receiver: Person): number {
  const d = receiver === "owner" ? l.diff : -l.diff;
  return Math.max(0, d);
}

/** Minutter pr. zone, en person har fået i alt. */
export function zoneTotals(sessions: Session[], receiver: Person): Record<ZoneId, number> {
  const out = Object.fromEntries(ZONE_IDS.map((z) => [z, 0])) as Record<ZoneId, number>;
  for (const s of sessions) if (s.receiver === receiver) for (const z of s.zones) out[z.zone] += z.sec;
  return out;
}

/* ---------- Validering af gemt data ---------- */

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseActive(v: unknown): Active | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Active;
  if (typeof a.id !== "string" || !isPerson(a.receiver) || !Array.isArray(a.plan) || a.plan.length === 0) return null;
  if (num(a.startedAt) === null || num(a.segStart) === null || num(a.index) === null || num(a.rev) === null) return null;
  return a;
}

/** Format: 75 → "1:15", 3725 → "1:02:05". */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** Format i hele minutter: 90 → "2 min" (afrundet). */
export const minutes = (sec: number) => `${Math.round(sec / 60)} min`;
