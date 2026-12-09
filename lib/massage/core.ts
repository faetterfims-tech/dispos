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

export type ZoneId = "fodder" | "laegge" | "laar" | "baller" | "laend" | "ryg" | "skuldre" | "overarme" | "underarme" | "haender" | "nakke";

export interface Zone {
  id: ZoneId;
  name: string;
  /** Standardtid i minutter */
  min: number;
  /** Kort tip til den, der masserer */
  tip: string;
}

/** I den rækkefølge massagen går: nedefra og op ad bagsiden, ud ad armene og til sidst nakken. */
export const ZONES: Zone[] = [
  { id: "fodder", name: "Fødder", min: 4, tip: "Tommelfingre i lange strøg under foden. Tryk på hælen og hver tå." },
  { id: "laegge", name: "Lægge", min: 4, tip: "Lange strøg op mod knæet. Ælt læggen blødt mellem hænderne." },
  { id: "laar", name: "Lår", min: 4, tip: "Hele hånden i lange strøg op ad låret. Undgå knæhasen." },
  { id: "baller", name: "Baller", min: 3, tip: "Cirkler med håndroden eller knoerne. Godt fast tryk." },
  { id: "laend", name: "Lænd", min: 4, tip: "Håndroden langs rygsøjlen, aldrig direkte på knoglerne." },
  { id: "ryg", name: "Ryg", min: 6, tip: "Lange strøg fra lænden op mod skuldrene og ud til siderne." },
  { id: "skuldre", name: "Skuldre", min: 6, tip: "Ælt kappemusklen mellem tommel og fingre. Find knuderne." },
  { id: "overarme", name: "Overarme", min: 3, tip: "Ælt fra albuen op mod skulderen. Lidt fastere på bagsiden af armen." },
  { id: "underarme", name: "Underarme", min: 2, tip: "Lange strøg fra håndleddet mod albuen med tommelfingrene." },
  { id: "haender", name: "Hænder", min: 2, tip: "Tryk i håndfladen med tommelfingeren og træk blidt i hver finger." },
  { id: "nakke", name: "Nakke", min: 7, tip: "Langsomme cirkler med fingerspidserne op til hårgrænsen. Tag god tid." },
];

export const ZONE_IDS = ZONES.map((z) => z.id);

/** Steder med en højre og en venstre side. Tiden deles i to: først højre, så venstre. */
export const SIDED: ZoneId[] = ["fodder", "laegge", "laar", "baller", "overarme", "underarme", "haender"];

export type Side = "hoejre" | "venstre";

/**
 * Hvilken side der skal masseres nu. Første halvdel af tiden er højre side,
 * anden halvdel venstre.
 * Kroppen ses bagfra, så højre side er til højre på tegningen.
 */
export function sideAt(zone: ZoneId, elapsedSec: number, plannedSec: number): { side: Side; switchIn: number } | null {
  if (!SIDED.includes(zone) || elapsedSec >= plannedSec) return null;
  const half = plannedSec / 2;
  return elapsedSec < half ? { side: "hoejre", switchIn: Math.ceil(half - elapsedSec) } : { side: "venstre", switchIn: Math.ceil(plannedSec - elapsedSec) };
}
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
/** Højst 15 min pr. sted pr. massage. Over 10 min deles stedet i 2 omgange. */
export const MAX_ZONE_MIN = 15;
export const zoneMax = (_z: ZoneId) => MAX_ZONE_MIN;
/** Over så mange minutter deles et sted i 2 omgange. */
export const SPLIT_MIN = 10;
/** En massage er højst 45 minutter — også med gæld og +1. */
export const TOTAL_MAX_MIN = 45;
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
    mins.set(zone, Math.min(zoneMax(zone), Math.max(MIN_ZONE_MIN, Math.round(min))));
  }
  const zones = ZONES.filter((z) => mins.has(z.id)).map((z) => ({ zone: z.id, min: mins.get(z.id)! }));
  if (zones.length === 0) return null;
  // Højst 45 min i alt: tag et minut ad gangen fra det sted, der har mest.
  let total = zones.reduce((s, z) => s + z.min, 0);
  while (total > TOTAL_MAX_MIN) {
    const big = zones.reduce((b, z) => (z.min > b.min ? z : b));
    if (big.min <= MIN_ZONE_MIN) break;
    big.min--;
    total--;
  }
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
  /** Steder over 10 min deles i 2 omgange: 1 og 2 */
  set?: 1 | 2;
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
  /** Nuværende trin i planen */
  index: number;
  /** ms — hvornår nuværende trin startede (flyttes frem ved pause) */
  segStart: number;
  /** ms — sat, mens der er pause */
  pausedAt: number | null;
  /** Faktisk tid på afsluttede trin (samme index som planen) */
  done: { zone: ZoneId; sec: number }[];
  /** Tæller op ved hver ændring, så to samtidige tryk ikke springer et trin over */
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

/** Højeste tid for ét trin (sekunder): 10 min for et helt sted, 7½ min for en omgang. */
export const stepMax = (p: PlanZone) => (p.set ? (MAX_ZONE_MIN * 60) / 2 : SPLIT_MIN * 60);

/**
 * Del hvert sted over 10 min i 2 omgange. Omgang 1 ligger på stedets plads;
 * alle omgang 2 kommer samlet lige før nakken (eller til sidst), så stederne
 * får en tur igen, når de er varme — og nakken stadig slutter massagen.
 */
function splitRounds(plan: PlanZone[]): PlanZone[] {
  const main: PlanZone[] = [];
  const seconds: PlanZone[] = [];
  for (const p of plan) {
    if (p.sec <= SPLIT_MIN * 60) {
      main.push(p);
      continue;
    }
    const first = Math.round(p.sec / 2 / 30) * 30;
    main.push({ zone: p.zone, sec: first, set: 1 });
    seconds.push({ zone: p.zone, sec: p.sec - first, set: 2 });
  }
  const neck = main.findIndex((p) => p.zone === "nakke" && !p.set);
  main.splice(neck < 0 ? main.length : neck, 0, ...seconds);
  return main;
}

/**
 * Planen ud fra modtagerens ønske (eller standard) plus den tid, giveren skylder.
 * Ekstratiden fordeles efter, hvor meget tid hvert sted har i forvejen — men aldrig
 * over grænsen for stedet. Kan den ikke være der, venter resten til næste gang
 * (regnskabet bygger på faktisk givet tid).
 */
export function buildPlan(wish: Wish | null, owedSec: number): { plan: PlanZone[]; extraSec: number } {
  const w = wish ?? defaultWish();
  const want = Math.min(MAX_EXTRA_MIN, Math.max(0, Math.round(owedSec / 60)));
  const base = w.zones.map((z) => Math.min(z.min, zoneMax(z.zone)));
  const add = base.map(() => 0);
  let given = 0;
  const room = Math.max(0, TOTAL_MAX_MIN - base.reduce((s, m) => s + m, 0)); // aldrig over 45 min i alt
  while (given < Math.min(want, room)) {
    let best = -1;
    let bestScore = -Infinity;
    w.zones.forEach((z, i) => {
      if (base[i] + add[i] >= zoneMax(z.zone)) return;
      const score = base[i] / (1 + add[i]);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best < 0) break;
    add[best]++;
    given++;
  }
  const plan = w.zones.map((z, i) => ({ zone: z.zone, sec: (base[i] + add[i]) * 60 }));
  return { plan: splitRounds(plan), extraSec: given * 60 };
}

/** Sekunder til at gøre klar (olie på) før første sted og mellem hvert sted. */
export const PREP_SEC = 10;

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
    segStart: opts.now + PREP_SEC * 1000, // 10 s til at gøre klar
    pausedAt: null,
    done: [],
    rev: 1,
  };
}

/** Sekunder brugt på nuværende trin. */
export const zoneElapsed = (a: Active, now: number) => Math.max(0, Math.floor(((a.pausedAt ?? now) - a.segStart) / 1000));

/** Sekunder tilbage af "gør klar"-pausen før nuværende sted (0 når stedet er i gang). */
export const prepLeft = (a: Active, now: number) => Math.max(0, Math.ceil((a.segStart - (a.pausedAt ?? now)) / 1000));

/** Faktisk tid i alt indtil nu. */
export const totalElapsed = (a: Active, now: number) =>
  a.done.reduce((s, d) => s + (d?.sec ?? 0), 0) + (a.index < a.plan.length ? Math.min(zoneElapsed(a, now), a.plan[a.index].sec) : 0);

/** Planlagt tid, der er tilbage (resten af nuværende trin + kommende trin). */
export function remainingPlanned(a: Active, now: number): number {
  if (a.index >= a.plan.length) return 0;
  const cur = Math.max(0, a.plan[a.index].sec - zoneElapsed(a, now)) + prepLeft(a, now);
  const rest = a.plan.slice(a.index + 1);
  return cur + rest.reduce((s, p) => s + p.sec + PREP_SEC, 0);
}

export type Action = "next" | "pause" | "resume" | "extend" | "shorten" | "finish" | "cancel" | "skipPrep";
export const isAction = (v: unknown): v is Action => typeof v === "string" && ["next", "pause", "resume", "extend", "shorten", "finish", "cancel", "skipPrep"].includes(v);

/** Under så mange sekunder tæller et trin ikke med, når man afslutter. */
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

/** Afslut nuværende trin og gå videre. Tiden tæller højst den planlagte tid. */
function closeStep(a: Active, sec: number, nextStart: number): Active {
  const done = [...a.done];
  done[a.index] = { zone: a.plan[a.index].zone, sec: Math.max(0, Math.min(sec, a.plan[a.index].sec)) };
  return { ...a, done, index: a.index + 1, segStart: nextStart, pausedAt: null };
}

function finished(a: Active, date: string) {
  const s = toSession(a, date);
  return { active: null, session: s.sec > 0 ? s : null };
}

/**
 * Udfør et tryk. Returnerer den nye tilstand: stadig i gang, færdig (med en
 * session, der skal gemmes) eller annulleret (begge null).
 */
export function applyAction(a: Active, action: Action, now: number, date: string): { active: Active | null; session: Session | null } {
  const bump = (n: Active): Active => ({ ...n, rev: a.rev + 1 });
  switch (action) {
    case "cancel":
      return { active: null, session: null };
    case "skipPrep": {
      // Start stedet med det samme i stedet for at vente på "gør klar"-pausen.
      const at = a.pausedAt ?? now;
      if (a.segStart <= at) return { active: a, session: null };
      return { active: bump({ ...a, segStart: at }), session: null };
    }
    case "pause":
      if (a.pausedAt !== null) return { active: a, session: null };
      return { active: bump({ ...a, pausedAt: now }), session: null };
    case "resume":
      if (a.pausedAt === null) return { active: a, session: null };
      return { active: bump({ ...a, segStart: a.segStart + (now - a.pausedAt), pausedAt: null }), session: null };
    case "extend":
    case "shorten": {
      const total = a.plan.reduce((s, p) => s + p.sec, 0);
      if (action === "extend" && total + 60 > TOTAL_MAX_MIN * 60) return { active: a, session: null }; // højst 45 min
      const plan = a.plan.map((p, i) => (i === a.index ? { ...p, sec: Math.max(60, Math.min(stepMax(p), p.sec + (action === "extend" ? 60 : -60))) } : p));
      return { active: bump({ ...a, plan }), session: null };
    }
    case "next": {
      const n = closeStep(a, zoneElapsed(a, now), now + PREP_SEC * 1000);
      if (n.index >= n.plan.length) return finished(n, date);
      return { active: bump(n), session: null };
    }
    case "finish": {
      const el = zoneElapsed(a, now);
      return finished(closeStep(a, el >= MIN_COUNTED_SEC ? el : 0, now), date);
    }
  }
}

/**
 * Gå automatisk videre, når tiden for et trin er gået — også selvom ingen
 * telefon er tændt. Det næste trin starter præcis, hvor det forrige sluttede.
 */
export function settle(a: Active, now: number, date: string): { active: Active | null; session: Session | null; changed: boolean } {
  let cur = a;
  let changed = false;
  while (cur.pausedAt === null && cur.index < cur.plan.length && now - cur.segStart >= cur.plan[cur.index].sec * 1000) {
    const step = cur.plan[cur.index].sec;
    cur = closeStep(cur, step, cur.segStart + step * 1000 + PREP_SEC * 1000);
    changed = true;
  }
  if (!changed) return { active: a, session: null, changed: false };
  if (cur.index >= cur.plan.length) return { ...finished(cur, date), changed: true };
  return { active: { ...cur, rev: a.rev + 1 }, session: null, changed: true };
}

/* ---------- Talte kommandoer ---------- */

/** Navn i ental til steder med to sider ("højre fod"). */
const SIDE_NOUN: Partial<Record<ZoneId, string>> = { fodder: "fod", laegge: "læg", laar: "lår", baller: "balde", overarme: "overarm", underarme: "underarm", haender: "hånd" };
/** Navn i bestemt form til steder uden sider ("nu ryggen"). */
const DEF_NOUN: Partial<Record<ZoneId, string>> = { laend: "lænden", ryg: "ryggen", skuldre: "skuldrene", nakke: "nakken" };

/** 90 → "halvandet minut", 150 → "2 og et halvt minut", 45 → "45 sekunder". */
export function spokenDuration(sec: number): string {
  if (sec < 60 && sec % 30 !== 0) return `${Math.round(sec)} sekunder`;
  const halves = Math.round(sec / 30);
  const m = Math.floor(halves / 2);
  const half = halves % 2 === 1;
  if (m === 0) return "et halvt minut";
  if (half) return m === 1 ? "halvandet minut" : `${m} og et halvt minut`;
  return m === 1 ? "et minut" : `${m} minutter`;
}

/** Hvad telefonen siger, når et trin eller en side begynder. */
export function cue(p: PlanZone, side: Side | null, kind: "start" | "switch", first = false): string {
  const half = Math.round(p.sec / 2);
  if (side && SIDE_NOUN[p.zone]) {
    const s = side === "hoejre" ? "højre" : "venstre";
    if (kind === "switch") return `Skift til ${s} ${SIDE_NOUN[p.zone]} i ${spokenDuration(half)}.`;
    const round = p.set === 1 ? ", første omgang," : p.set === 2 ? " igen, anden omgang," : "";
    return `${first ? "Vi starter med" : "Næste:"} ${s} ${SIDE_NOUN[p.zone]}${round} i ${spokenDuration(half)}.`;
  }
  const name = DEF_NOUN[p.zone] ?? zoneName(p.zone).toLowerCase();
  const round = p.set === 1 ? ", første omgang," : p.set === 2 ? " igen, anden omgang," : "";
  return `${first ? "Vi starter med" : "Næste:"} ${name}${round} i ${spokenDuration(p.sec)}.`;
}

export const FINISH_CUE = "Færdig. Massagen er slut.";
export const START_CUE = "Start.";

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
