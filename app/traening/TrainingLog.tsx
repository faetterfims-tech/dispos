"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  DAYS,
  DEFAULT_EQUIPMENT,
  EQUIPMENT,
  EXERCISES,
  PROGRAMS,
  RYG_OPVARMNING,
  dayById,
  exerciseById,
  orderFor,
  programFor,
  resolveDay,
  videoUrl,
  type Day,
  type Equip,
  type Exercise,
  type ProgramId,
  type Unit,
  CARDIO_CHOICES,
  isCardioDay,
  withActivity,
} from "@/lib/traening/program";
import { TourCard } from "./Cardio";
import { rampEnabled, rampFor, rampSets, rampWeeks, type Ramp } from "@/lib/traening/ramp";
import { estimateSec, fmtEstimate } from "@/lib/traening/duration";
import { buildSteps, totalSeconds } from "@/lib/traening/warmup";

/** Opvarmningens længde (sek). */
const WARMUP_SEC = totalSeconds(buildSteps());
import { fmtKm, fmtKmh, isCardio, kmhOf } from "@/lib/traening/cardio";
import {
  fmtKg,
  lastLog,
  nextInOrder,
  upNext,
  restingOn,
  progressSeries,
  scoreLabel,
  sessionsPerWeek,
  suggest,
  volume,
  weekStart,
  type BodyEntry,
  type NextPointer,
  type Session,
} from "@/lib/traening/logic";
import LineChart from "./LineChart";
import { LEVELS, afterTest, availableKg, type Dumbbells, type LoadContext, type Profile, type Sex } from "@/lib/traening/loads";
import WarmupTimer from "./WarmupTimer";
import SetTimer, { type Flow } from "./SetTimer";
import { useBeeper } from "./device";
import { AfterSaveModal, CompareModal, PhotosSection } from "./Photos";
import { fmtRange, sessionCalories, type CalorieRange } from "@/lib/traening/calories";
import { BODY_EVERY, COMPARE_EVERY, PHOTO_EVERY, daysBetween, isDue, pickComparison, type PhotoMeta } from "@/lib/traening/photos-core";
import { fmtDuration, fmtMinutes, splitTime, type Interval } from "@/lib/traening/timing";

type Tab = "traen" | "fremgang" | "krop" | "historik" | "inviter";
interface SetDraft {
  kg: string;
  reps: string;
  done?: boolean;
  /** ms — sættet er i gang (▶ trykket, ✓ ikke endnu). */
  startedAt?: number;
  /** Sættets varighed i sekunder. */
  sec?: number;
  /** Testsæt (første gang): tag så mange som muligt, så beregnes resten. */
  test?: boolean;
  /** Feltet er stadig udfyldt af appen (ikke rettet af brugeren). */
  auto?: boolean;
  /** Testresultat, som resten allerede er beregnet ud fra ("kg×antal"). */
  applied?: string;
  /** Tur: teksten i minut-feltet. */
  min?: string;
}
interface WorkoutInterval extends Interval {
  kind: "set" | "opvarmning";
}
/** Uret for dagens træning. */
interface Workout {
  startedAt: number;
  intervals: WorkoutInterval[];
}
interface Draft {
  date: string;
  dayId: string;
  sets: Record<string, SetDraft[]>;
  warmup?: boolean[];
  workout?: Workout;
  note: string;
  /** Konditionspas: intervaller, gåtur eller løbetur. */
  activity?: string;
}
interface Data {
  configured: boolean;
  sessions: Session[];
  body: BodyEntry[];
  next: NextPointer | null;
  /** Gammelt programvalg (bruges kun, hvis udstyr ikke er valgt endnu). */
  program?: ProgramId;
  /** Det udstyr, personen har. null = ikke valgt endnu. */
  equipment?: Equip[] | null;
  /** Erfaring og køn til vægtforslag. */
  profile?: Profile | null;
  /** Hvad håndvægtene kan stilles på. */
  dumbbells?: Dumbbells | null;
  /** Hvem er logget ind (ejeren eller en inviteret). */
  me?: { name: string; owner: boolean };
}

const STORAGE = { draft: "dispos.traening.draft.v3", local: "dispos.traening.local" };

function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function save(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* blokeret — så lever det kun i denne session */
  }
}

/** Lokal dato som ÅÅÅÅ-MM-DD (uden at være afhængig af browserens sprogdata). */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("da-DK", { weekday: "short", day: "numeric", month: "short" });
const fmtLong = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long" });
const toNum = (s: string) => Number(s.replace(",", "."));
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** Nedtælling, før et sæt går i gang (tid til at stille sig klar). */
const SET_COUNTDOWN_MS = 5000;

/** Overskrift på tal-feltet. */
const COUNT_LABEL: Record<Unit, string> = { kg: "antal", reps: "antal", sek: "sekunder", runder: "runder", km: "km" };
const WEEKDAYS = ["Man", "Tir", "Ons", "Tor", "Fre", "Lør", "Søn"];

/** Personens udstyr (eller et fornuftigt gæt, hvis det ikke er valgt endnu). */
const equipOf = (data: { program?: ProgramId; equipment?: Equip[] | null } | null): Equip[] =>
  data?.equipment ?? (data?.program === "kropsvaegt" ? ["stol"] : DEFAULT_EQUIPMENT);

/** Passene i programmet, der passer til udstyret, i den rækkefølge de tages. Der er ingen faste ugedage. */
const orderOf = (data: { program?: ProgramId; equipment?: Equip[] | null } | null) => orderFor(programFor(equipOf(data)));

/** Kropsvægt på en dato: seneste måling på eller før datoen, ellers den første. */
const weightOn = (body: BodyEntry[], date: string): number | undefined => {
  const ws = body.filter((b) => b.weightKg).sort((a, b) => a.date.localeCompare(b.date));
  return [...ws].reverse().find((b) => b.date <= date)?.weightKg ?? ws[0]?.weightKg;
};

/** Til vægtforslag: seneste kropsvægt og profil. */
const ctxOf = (data: { body?: BodyEntry[]; profile?: Profile | null; dumbbells?: Dumbbells | null; equipment?: Equip[] | null } | null): LoadContext => {
  const w = [...(data?.body ?? [])].reverse().find((b) => b.weightKg)?.weightKg;
  return { ...(w ? { bodyKg: w } : {}), ...(data?.profile ? { profile: data.profile } : {}), ...(data?.dumbbells ? { dumbbells: data.dumbbells } : {}) };
};

/** Når et testsæt er lavet: beregn resten af sættene (kun felter, brugeren ikke selv har rettet). Returnerer samme objekt, hvis intet ændres. */
function applyTests(d: Draft, exercises: Exercise[], dumbbells?: Dumbbells | null): Draft {
  let changed = false;
  const sets = { ...d.sets };
  for (const ex of exercises) {
    const rows = sets[ex.id];
    const t = rows?.[0];
    if (!t?.test || !t.done) continue;
    const kg = t.kg ? toNum(t.kg) : 0;
    const reps = toNum(t.reps);
    if (!Number.isFinite(reps) || reps <= 0) continue;
    const key = `${kg}x${reps}`;
    if (t.applied === key) continue;
    const r = afterTest(ex, kg, reps, dumbbells);
    sets[ex.id] = rows.map((row, i) =>
      i === 0
        ? { ...row, applied: key }
        : row.done || !row.auto
          ? row
          : { ...row, ...(ex.unit === "kg" && r.kg ? { kg: fmtKg(r.kg) } : {}), reps: String(r.reps) },
    );
    changed = true;
  }
  return changed ? { ...d, sets } : d;
}

/** Et pas tilpasset udstyret (og for konditionspas: den valgte aktivitet). */
const dayFor = (id: string, equip: Equip[], activity?: string) => {
  const d = dayById(id);
  return d ? withActivity(resolveDay(d, equip), activity) : undefined;
};

/** Den aktivitet, der sidst blev valgt til et konditionspas. */
const lastActivity = (sessions: Session[]): string | undefined => {
  const ids = CARDIO_CHOICES.map((c) => c.id);
  const s = [...sessions]
    .sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt ?? "").localeCompare(a.savedAt ?? ""))
    .find((x) => x.exercises.some((e) => ids.includes(e.id)));
  return s?.exercises.find((e) => ids.includes(e.id))?.id;
};

/** Felterne for en øvelse ud fra sidste gang. */
function rowsFor(ex: Exercise, sessions: Session[], date: string, ctx: LoadContext): SetDraft[] {
  if (ex.unit === "km") return [{ kg: "", reps: "", done: false }];
  const last = lastLog(sessions, ex.id, date);
  const sug = suggest(ex, last?.log ?? null, ctx);
  // Rolig opstart: færre sæt (og færre intervalrunder) de første uger.
  const ramp = rampFor(ctx.profile, sessions, date);
  const sets = sug.sets.slice(0, rampSets(ex, ramp)).map((s) => (ramp && ex.unit === "runder" && s.reps > ramp.rounds ? { ...s, reps: ramp.rounds } : s));
  return sets.map((s, i) => ({
    kg: ex.unit === "kg" && s.kg ? fmtKg(s.kg) : "",
    reps: s.reps ? String(s.reps) : "",
    done: false,
    auto: true,
    ...(sug.test && i === 0 ? { test: true } : {}),
  }));
}

function buildDraft(date: string, dayId: string, sessions: Session[], equip: Equip[], ctx: LoadContext = {}, activity = lastActivity(sessions)): Draft {
  const day = dayFor(dayId, equip, activity) ?? resolveDay(DAYS[0], equip);
  const sets: Record<string, SetDraft[]> = {};
  for (const ex of day.exercises) sets[ex.id] = rowsFor(ex, sessions, date, ctx);
  return { date, dayId: day.id, sets, warmup: RYG_OPVARMNING.map(() => false), note: "", ...(activity && isCardioDay(day) ? { activity } : {}) };
}

function fmtSets(ex: Exercise | undefined, sets: { kg: number; reps: number; sec?: number }[]) {
  if (ex?.unit === "km")
    return sets.map((s) => `${fmtKm(s.reps)} km${s.sec ? ` på ${Math.round(s.sec / 60)} min (${fmtKmh(kmhOf(s.reps, s.sec))} km/t)` : ""}`).join(" · ");
  if (!ex) return sets.map((s) => `${s.kg} kg × ${s.reps}`).join(" · ");
  if (ex.unit === "kg") return sets.map((s) => `${fmtKg(s.kg)} kg × ${s.reps}`).join(" · ");
  if (ex.unit === "reps") return sets.map((s) => (s.kg ? `${s.reps} (+${fmtKg(s.kg)} kg)` : `${s.reps}`)).join(" · ") + " gange";
  if (ex.unit === "sek") return sets.map((s) => `${s.reps} sek`).join(" · ");
  return `${sets.reduce((a, s) => a + s.reps, 0)} runder`;
}

export default function TrainingLog() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("traen");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  /** Linket virker ikke længere (adgang fjernet eller nyt link lavet). */
  const [denied, setDenied] = useState<string | null>(null);
  /** Fremgangsbilleder (kun metadata; selve billederne hentes efter behov). */
  const [photos, setPhotos] = useState<PhotoMeta[]>([]);
  const [showCompare, setShowCompare] = useState(false);
  const [afterSave, setAfterSave] = useState<{ bodyDue: boolean; photoDue: boolean; summary: { kcal: CalorieRange; sets: number; totalSec?: number; activeSec?: number } } | null>(null);

  // Hent billedlisten, og vis før/nu-sammenligningen en gang imellem.
  useEffect(() => {
    if (!data?.configured) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/traening/fotos", { cache: "no-store" });
        const body = await res.json();
        if (cancelled || !res.ok || !body.ok) return;
        const list = body.photos as PhotoMeta[];
        setPhotos(list);
        const last = load<string>("dispos.traening.sammenlignet");
        if (pickComparison(list) && isDue(last, today(), COMPARE_EVERY)) {
          setShowCompare(true);
          save("dispos.traening.sammenlignet", today());
        }
      } catch {
        /* billeder er en bonus — ingen fejlbesked */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [data?.configured]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/traening", { cache: "no-store" });
        const body = (await res.json()) as Data & { error?: string };
        if (res.status === 401) {
          setDenied(body.error ?? "Linket virker ikke længere.");
          return;
        }
        if (!res.ok) throw new Error(body.error ?? `Fejl ${res.status}`);
        if (!body.configured) {
          const local = load<{ sessions: Session[]; body: BodyEntry[]; next?: NextPointer | null; program?: ProgramId; equipment?: Equip[] | null; profile?: Profile | null }>(STORAGE.local);
          setData({ configured: false, sessions: local?.sessions ?? [], body: local?.body ?? [], next: local?.next ?? null, program: local?.program ?? "udstyr", equipment: local?.equipment ?? null, profile: local?.profile ?? null });
        } else setData({ ...body, next: body.next ?? null });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Kunne ikke hente loggen.");
        const local = load<{ sessions: Session[]; body: BodyEntry[]; next?: NextPointer | null; program?: ProgramId; equipment?: Equip[] | null; profile?: Profile | null }>(STORAGE.local);
        setData({ configured: false, sessions: local?.sessions ?? [], body: local?.body ?? [], next: local?.next ?? null, program: local?.program ?? "udstyr", equipment: local?.equipment ?? null, profile: local?.profile ?? null });
      }
    })();
  }, []);

  // Start: en igangværende træning fra i dag, ellers dagens pas.
  useEffect(() => {
    if (!data || draft) return;
    const saved = load<Draft>(STORAGE.draft);
    const fits = (d: Draft) => {
      const day = dayFor(d.dayId, equipOf(data), d.activity);
      return !!day && day.exercises.every((ex) => d.sets[ex.id]);
    };
    if (saved && saved.date === today() && fits(saved)) setDraft(saved);
    else {
      const d = today();
      setDraft(buildDraft(d, upNext(data.sessions, data.next, orderOf(data)), data.sessions, equipOf(data), ctxOf(data)));
    }
  }, [data, draft]);

  useEffect(() => {
    if (draft) save(STORAGE.draft, draft);
  }, [draft]);

  const persistLocal = useCallback((next: Data) => {
    if (!next.configured) save(STORAGE.local, { sessions: next.sessions, body: next.body, next: next.next, program: next.program, equipment: next.equipment ?? null, profile: next.profile ?? null });
  }, []);

  const showFlash = (msg: string) => {
    setFlash(msg);
    setTimeout(() => setFlash(null), 3500);
  };

  async function api(method: "POST" | "DELETE", body?: unknown, query?: string) {
    const res = await fetch(`/api/traening${query ?? ""}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.error ?? `Fejl ${res.status}`);
    return json;
  }

  async function saveSession() {
    if (!draft || !data) return;
    const day = dayFor(draft.dayId, equipOf(data), draft.activity);
    if (!day) return;
    const session: Session = {
      id: newId(),
      date: draft.date,
      dayId: draft.dayId,
      note: draft.note.trim() || undefined,
      time: draft.workout
        ? (() => {
            const now = Date.now();
            const split = splitTime(draft.workout.startedAt, draft.workout.intervals, now);
            return { startedAt: new Date(draft.workout.startedAt).toISOString(), endedAt: new Date(now).toISOString(), ...split };
          })()
        : undefined,
      exercises: day.exercises
        .map((ex) => ({
          id: ex.id,
          sets: (draft.sets[ex.id] ?? [])
            .filter((s) => s.done)
            .map((s) => ({ kg: s.kg ? toNum(s.kg) : 0, reps: toNum(s.reps), ...(s.sec ? { sec: s.sec } : {}) }))
            .filter((s) => Number.isFinite(s.kg) && Number.isFinite(s.reps) && s.reps > 0),
        }))
        .filter((e) => e.sets.length),
    };
    if (!session.exercises.length) {
      setError("Skriv antal ved de sæt, du har lavet (og tryk ✓), før du gemmer.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved: Session = data.configured ? (await api("POST", { kind: "session", session })).session : { ...session, savedAt: new Date().toISOString() };
      const next = { ...data, sessions: [saved, ...data.sessions] };
      setData(next);
      persistLocal(next);
      save(STORAGE.draft, null);
      setDraft(buildDraft(today(), nextInOrder(saved.dayId, orderOf(data)), next.sessions, equipOf(data), ctxOf(data)));
      showFlash("Træningen er gemt. Godt gået! 💪");
      setTab("historik");
      // Mind om vægt/mål (hver uge) og billede (hver 2. uge), når det er tid.
      const lastBody = [...next.body].reverse().find((b) => b.weightKg || b.waistCm)?.date ?? null;
      const lastPhoto = photos.length ? photos[photos.length - 1].date : null;
      const bodyDue = isDue(lastBody, today(), BODY_EVERY);
      const photoDue = next.configured && isDue(lastPhoto, today(), PHOTO_EVERY);
      setAfterSave({
        bodyDue,
        photoDue,
        summary: {
          kcal: sessionCalories(saved, weightOn(next.body, saved.date)),
          sets: saved.exercises.reduce((n, e) => n + e.sets.length, 0),
          totalSec: saved.time?.totalSec,
          activeSec: saved.time?.activeSec,
          ...(() => {
            const t = saved.exercises.find((e) => isCardio(e.id))?.sets[0];
            return t ? { tour: { km: t.reps, sec: t.sec } } : {};
          })(),
        },
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke gemme.");
    } finally {
      setSaving(false);
    }
  }

  /** Hviledag i dag. "advance": rækken rykker et pas, så i morgen er som planlagt. "wait": passet venter. "cancel": træn alligevel. */
  async function restDay(mode: "wait" | "advance" | "cancel") {
    if (!draft || !data) return;
    const dayId = mode === "advance" ? nextInOrder(draft.dayId, orderOf(data)) : mode === "cancel" ? (data.next?.restFrom ?? draft.dayId) : draft.dayId;
    const restDate = mode === "cancel" ? undefined : today();
    const extra = restDate ? { restDate, ...(mode === "advance" ? { restFrom: draft.dayId } : {}) } : {};
    setError(null);
    try {
      const pointer: NextPointer = data.configured
        ? (await api("POST", { kind: "next", dayId, ...extra })).next
        : { dayId, setAt: new Date().toISOString(), ...extra };
      const next = { ...data, next: pointer };
      setData(next);
      persistLocal(next);
      setDraft(buildDraft(today(), dayId, data.sessions, equipOf(data), ctxOf(data)));
      showFlash(mode === "cancel" ? "Hviledagen er fjernet. God træning!" : "Hviledag i dag. Programmet fortsætter i morgen.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke gemme hviledagen.");
    }
  }

  /** Spring det nuværende pas over: næste i rækken står så for tur. */
  async function skipPass() {
    if (!draft || !data) return;
    const dayId = nextInOrder(draft.dayId, orderOf(data));
    setError(null);
    try {
      const pointer: NextPointer = data.configured ? (await api("POST", { kind: "next", dayId })).next : { dayId, setAt: new Date().toISOString() };
      const next = { ...data, next: pointer };
      setData(next);
      persistLocal(next);
      setDraft(buildDraft(today(), dayId, data.sessions, equipOf(data), ctxOf(data)));
      showFlash(`Sprunget over. Næste pas er ${dayById(dayId)?.name ?? dayId}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke springe over.");
    }
  }

  /** Gem profilen (erfaring/køn). Dagens forslag opdateres, hvis træningen ikke er startet. */
  async function saveProfile(profile: Profile) {
    if (!data || !draft) return;
    setError(null);
    try {
      if (data.configured) await api("POST", { kind: "profile", ...profile });
      const next = { ...data, profile };
      setData(next);
      persistLocal(next);
      if (!draft.workout) setDraft(buildDraft(draft.date, draft.dayId, data.sessions, equipOf(data), ctxOf(next)));
      showFlash("Gemt");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke gemme.");
    }
  }

  /** Gem udstyret og tilpas passene. Uden håndvægte skiftes til kropsvægt-programmet. */
  async function chooseEquipment(equipment: Equip[]) {
    if (!data || !draft) return;
    setError(null);
    try {
      if (data.configured) await api("POST", { kind: "equipment", equipment });
      const next = { ...data, equipment };
      setData(next);
      persistLocal(next);
      if (!draft.workout) {
        const order = orderFor(programFor(equipment));
        const dayId = order.includes(draft.dayId) ? draft.dayId : upNext(data.sessions, data.next, order);
        setDraft(buildDraft(draft.date, dayId, data.sessions, equipment, ctxOf(data)));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke gemme udstyret.");
    }
  }

  /** Håndvægtenes fra/til/spring. Vægtforslagene bygges om, hvis træningen ikke er i gang. */
  async function saveDumbbells(dumbbells: Dumbbells | null) {
    if (!data || !draft) return;
    setError(null);
    try {
      if (data.configured) await api("POST", { kind: "dumbbells", dumbbells });
      const next = { ...data, dumbbells };
      setData(next);
      persistLocal(next);
      if (!draft.workout) setDraft(buildDraft(draft.date, draft.dayId, data.sessions, equipOf(data), ctxOf(next), draft.activity));
      showFlash(dumbbells ? "Håndvægtene er gemt. Vægtforslagene passer nu til dem." : "Håndvægtene er nulstillet.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke gemme håndvægtene.");
    }
  }

  async function removeSession(id: string) {
    if (!data) return;
    try {
      if (data.configured) await api("DELETE", undefined, `?kind=session&id=${encodeURIComponent(id)}`);
      const next = { ...data, sessions: data.sessions.filter((s) => s.id !== id) };
      setData(next);
      persistLocal(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke slette.");
    }
  }

  async function saveBodyEntry(entry: { date: string; weightKg: string; waistCm: string }) {
    if (!data) return false;
    const clean: BodyEntry = {
      date: entry.date,
      ...(entry.weightKg ? { weightKg: toNum(entry.weightKg) } : {}),
      ...(entry.waistCm ? { waistCm: toNum(entry.waistCm) } : {}),
    };
    if (!clean.weightKg && !clean.waistCm) {
      setError("Skriv din vægt og/eller dit mål om maven.");
      return false;
    }
    setError(null);
    try {
      const saved: BodyEntry = data.configured ? (await api("POST", { kind: "body", entry: clean })).entry : clean;
      const merged = { ...(data.body.find((b) => b.date === saved.date) ?? {}), ...saved };
      const next = { ...data, body: [...data.body.filter((b) => b.date !== saved.date), merged].sort((a, b) => a.date.localeCompare(b.date)) };
      setData(next);
      persistLocal(next);
      // Ny kropsvægt giver et bedre startgæt, så længe dagens træning ikke er startet.
      if (draft && !draft.workout) setDraft(buildDraft(draft.date, draft.dayId, next.sessions, equipOf(next), ctxOf(next)));
      showFlash("Gemt");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke gemme.");
      return false;
    }
  }

  async function removeBody(date: string) {
    if (!data) return;
    try {
      if (data.configured) await api("DELETE", undefined, `?kind=body&date=${date}`);
      const next = { ...data, body: data.body.filter((b) => b.date !== date) };
      setData(next);
      persistLocal(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke slette.");
    }
  }

  if (denied)
    return (
      <div className="card">
        <h2>Ingen adgang</h2>
        <p className="small" style={{ marginBottom: 0 }}>
          {denied} Hvis du har fået et nyt link, så åbn det igen.
        </p>
      </div>
    );
  if (!data || !draft) return <p className="muted">Henter…</p>;

  const owner = data.me?.owner ?? true;
  const tabs: [Tab, string, string][] = [
    ["traen", "🏋️", "Træn"],
    ["fremgang", "📈", "Fremgang"],
    ["krop", "⚖️", "Vægt"],
    ["historik", "🗓️", "Tidligere"],
    ...(owner && data.configured ? ([["inviter", "👥", "Inviter"]] as [Tab, string, string][]) : []),
  ];

  return (
    <div className="tr stack">
      {data.me && !data.me.owner && <p className="tr-hello">Hej {data.me.name} 👋</p>}
      <div className="tr-tabs" role="tablist" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
        {tabs.map(([id, icon, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            <span aria-hidden>{icon}</span>
            {label}
          </button>
        ))}
      </div>

      {!data.configured && <div className="notice">Databasen er ikke koblet på, så det gemmes kun på denne telefon.</div>}
      {error && <div className="notice error">{error}</div>}
      {flash && <div className="notice good">{flash}</div>}

      {tab === "traen" && (
        <TrainTab
          draft={draft}
          sessions={data.sessions}
          saving={saving}
          onChange={setDraft}
          update={(fn) => setDraft((d) => (d ? fn(d) : d))}
          onPick={(date, dayId) => setDraft(buildDraft(date, dayId, data.sessions, equipOf(data), ctxOf(data)))}
          onSave={saveSession}
          onSkip={skipPass}
          upNextId={upNext(data.sessions, data.next, orderOf(data))}
          order={orderOf(data)}
          equipment={equipOf(data)}
          loadCtx={ctxOf(data)}
          equipmentChosen={data.equipment != null}
          onEquipment={chooseEquipment}
          onDumbbells={saveDumbbells}
          onRamp={(on) => saveProfile({ ...(data.profile ?? { level: "ny" }), ramp: on })}
          restToday={restingOn(data.next, data.sessions, today())}
          restFrom={data.next?.restFrom}
          onRest={restDay}
        />
      )}
      {tab === "fremgang" && (
        <ProgressTab
          sessions={data.sessions}
          body={data.body}
          photos={data.configured ? photos : null}
          onPhotoAdded={(p) => setPhotos((list) => [...list, p])}
          onPhotoDeleted={(id) => setPhotos((list) => list.filter((x) => x.id !== id))}
        />
      )}
      {tab === "krop" && <BodyTab body={data.body} onSave={saveBodyEntry} onDelete={removeBody} profile={data.profile ?? null} onProfile={saveProfile} />}
      {tab === "historik" && <HistoryTab sessions={data.sessions} body={data.body} onDelete={removeSession} />}
      {tab === "inviter" && owner && <InviteTab />}

      {showCompare && (
        <CompareModal
          photos={photos}
          body={data.body}
          onClose={() => setShowCompare(false)}
          onSeeAll={() => {
            setShowCompare(false);
            setTab("fremgang");
          }}
        />
      )}
      {afterSave && (
        <AfterSaveModal
          summary={afterSave.summary}
          bodyDue={afterSave.bodyDue}
          photoDue={afterSave.photoDue}
          photos={photos}
          daysSinceBody={(() => {
            const d = [...data.body].reverse().find((b) => b.weightKg || b.waistCm)?.date;
            return d ? daysBetween(d, today()) : null;
          })()}
          daysSincePhoto={photos.length ? daysBetween(photos[photos.length - 1].date, today()) : null}
          onBody={() => {
            setAfterSave(null);
            setTab("krop");
          }}
          onPhotoAdded={(p) => setPhotos((list) => [...list, p])}
          onClose={() => setAfterSave(null)}
        />
      )}
    </div>
  );
}

/* ---------- Træn ---------- */

/**
 * Hvilket pas en dag har: det trænede, hvis man har trænet, ellers det, der
 * står for tur (i dag) og dem derefter (kommende dage). Tidligere dage uden træning: ingen.
 */
function passForDate(date: string, sessions: Session[], upNextId: string, order: string[], restToday = false): { day: Day | undefined; trained: boolean; rest?: boolean } {
  const trainedDay = sessions.find((s) => s.date === date);
  if (trainedDay) return { day: dayById(trainedDay.dayId), trained: true };
  const t = today();
  if (date < t) return { day: undefined, trained: false };
  if (date === t && restToday) return { day: undefined, trained: false, rest: true };
  const todayTrained = sessions.some((s) => s.date === t);
  const ahead = Math.round((new Date(`${date}T12:00:00Z`).getTime() - new Date(`${t}T12:00:00Z`).getTime()) / 86_400_000);
  return { day: dayById(nextInOrder(upNextId, order, todayTrained || restToday ? ahead - 1 : ahead)), trained: false };
}

function WeekStrip({
  sessions,
  selected,
  upNextId,
  order,
  onPick,
  restToday = false,
}: {
  sessions: Session[];
  selected: string;
  upNextId: string;
  order: string[];
  onPick: (date: string) => void;
  restToday?: boolean;
}) {
  const monday = weekStart(today());
  return (
    <div className="tr-week">
      {WEEKDAYS.map((label, i) => {
        const date = addDays(monday, i);
        const { day, trained, rest } = passForDate(date, sessions, upNextId, order, restToday);
        const isToday = date === today();
        const future = date > today();
        return (
          <button
            key={date}
            className={`tr-weekday${date === selected ? " selected" : ""}${isToday ? " today" : ""}${future ? " future" : ""}`}
            onClick={() => onPick(date)}
            style={{ "--c": day?.color ?? "#9b988f" } as CSSProperties}
            aria-label={`${label}: ${rest ? "hviledag" : (day?.name ?? "fri")}${trained ? ", trænet" : ""}`}
          >
            <span className="tr-weekday-label">{label}</span>
            <span className={`tr-dot${trained ? " done" : ""}${day ? " has-pass" : ""}`}>{trained ? "✓" : new Date(`${date}T12:00:00`).getDate()}</span>
            <span className="tr-weekday-pass">{rest ? "hvil" : (day?.short ?? "fri")}</span>
          </button>
        );
      })}
    </div>
  );
}

export function TrainTab({
  draft,
  sessions,
  saving,
  onChange,
  onPick,
  onSave,
  onSkip,
  upNextId,
  update,
  order,
  equipment,
  loadCtx,
  equipmentChosen,
  onEquipment,
  onDumbbells,
  onRamp,
  restToday,
  restFrom,
  onRest,
}: {
  draft: Draft;
  sessions: Session[];
  saving: boolean;
  onChange: (d: Draft) => void;
  /** Ændring ud fra den nyeste kladde (sikkert ved flere ændringer lige efter hinanden). */
  update: (fn: (d: Draft) => Draft) => void;
  onPick: (date: string, dayId: string) => void;
  onSave: () => void;
  onSkip: () => void;
  upNextId: string;
  order: string[];
  equipment: Equip[];
  loadCtx: LoadContext;
  equipmentChosen: boolean;
  onEquipment: (e: Equip[]) => void;
  onDumbbells: (d: Dumbbells | null) => void;
  /** Slå rolig opstart til/fra. */
  onRamp: (on: boolean) => void;
  /** Hviledag i dag. */
  restToday: boolean;
  /** Det pas, der oprindeligt stod på i dag (ved "spring dagen over"). */
  restFrom?: string;
  /** "wait" = passet venter til i morgen, "advance" = i morgen tages det, der stod på i morgen, "cancel" = træn alligevel. */
  onRest: (mode: "wait" | "advance" | "cancel") => void;
}) {
  const [skipMenu, setSkipMenu] = useState(false);
  const ramp = rampFor(loadCtx.profile, sessions, draft.date);
  const [rampInfo, setRampInfo] = useState(false);
  const day = dayFor(draft.dayId, equipment, draft.activity) ?? resolveDay(DAYS[0], equipment);
  const baseDay = dayById(draft.dayId);
  const canChoose = !!baseDay && isCardioDay(baseDay);
  const nextDay = dayById(nextInOrder(day.id, order));
  const total = day.exercises.reduce((n, ex) => n + (draft.sets[ex.id]?.length ?? 0), 0);
  const doneSets = day.exercises.reduce((n, ex) => n + (draft.sets[ex.id]?.filter((s) => s.done).length ?? 0), 0);
  const warm = draft.warmup ?? RYG_OPVARMNING.map(() => false);

  // Når et testsæt er lavet, beregnes resten af sættene.
  useEffect(() => {
    if (applyTests(draft, day.exercises, loadCtx.dumbbells) !== draft) update((d) => applyTests(d, day.exercises, loadCtx.dumbbells));
  }, [draft, day.exercises, update]);
  /** En kommende dag, man kigger på. Rører ikke dagens igangværende træning. */
  const [preview, setPreview] = useState<string | null>(null);
  /** Åben timer: "all" = hele opvarmningen, tal = én øvelse. */
  const [timer, setTimer] = useState<"all" | number | null>(null);
  /** Sættimer og pause (fuld skærm). */
  const [flow, setFlow] = useState<Flow | null>(null);
  const { init: initSound, beep } = useBeeper();
  const [sound, setSoundState] = useState<boolean>(() => load<boolean>("dispos.traening.lyd") ?? true);
  const setSound = (on: boolean) => {
    setSoundState(on);
    save("dispos.traening.lyd", on);
  };

  const isToday = draft.date === today();
  const workout = draft.workout;
  /** Gåtur/løbetur: ingen sæt — turen startes på kortet. */
  const isTour = day.exercises.some((e) => e.unit === "km");
  /** I dag: felterne er låst, til man trykker Start. Efterregistrering er altid åben. */
  const locked = isToday && !workout && !isTour;

  // Uret tikker hvert sekund, mens træningen kører.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!workout) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [workout]);
  const split = workout ? splitTime(workout.startedAt, workout.intervals, Date.now()) : null;
  const anyRunning = Object.values(draft.sets).some((rows) => rows.some((r) => r.startedAt && !r.done));

  const startWorkout = () => update((d) => (d.workout ? d : { ...d, workout: { startedAt: Date.now(), intervals: [] } }));
  const cancelWorkout = () =>
    update((d) => {
      const rest: Draft = { ...d };
      delete rest.workout;
      const sets: Record<string, SetDraft[]> = {};
      for (const [k, rows] of Object.entries(d.sets)) sets[k] = rows.map((r) => ({ ...r, startedAt: undefined }));
      return { ...rest, sets };
    });

  /** Luk igangværende sæt (markér som lavet) og deres tidsperioder. */
  const closeRunning = (d: Draft, now: number): Draft => {
    const sets: Record<string, SetDraft[]> = {};
    for (const [k, rows] of Object.entries(d.sets))
      sets[k] = rows.map((r) => (r.startedAt && !r.done ? { ...r, done: true, startedAt: undefined, sec: Math.max(0, Math.round((now - r.startedAt) / 1000)) } : r));
    const intervals = (d.workout?.intervals ?? []).map((iv) => (iv.kind === "set" && iv.end === undefined ? { ...iv, end: now } : iv));
    return { ...d, sets, workout: d.workout ? { ...d.workout, intervals } : d.workout };
  };

  /** Start et sæt. Med nedtælling begynder sættet (og den aktive tid) først efter `countdownMs`. */
  const startSet = (exId: string, i: number, countdownMs = SET_COUNTDOWN_MS) =>
    update((d) => {
      const now = Date.now();
      const at = now + countdownMs;
      const base = d.workout ? d : { ...d, workout: { startedAt: now, intervals: [] } };
      const c = closeRunning(base, now);
      const rows = [...(c.sets[exId] ?? [])];
      rows[i] = { ...rows[i], startedAt: at, done: false, sec: undefined };
      return { ...c, sets: { ...c.sets, [exId]: rows }, workout: { ...c.workout!, intervals: [...c.workout!.intervals, { start: at, kind: "set" }] } };
    });
  /** Spring nedtællingen over: sættet starter nu. */
  const startNow = (exId: string, i: number) =>
    update((d) => {
      const now = Date.now();
      const rows = [...(d.sets[exId] ?? [])];
      const old = rows[i]?.startedAt;
      if (!old || old <= now) return d;
      rows[i] = { ...rows[i], startedAt: now };
      const intervals = (d.workout?.intervals ?? []).map((iv) => (iv.kind === "set" && iv.end === undefined && iv.start === old ? { ...iv, start: now } : iv));
      return { ...d, sets: { ...d.sets, [exId]: rows }, workout: d.workout ? { ...d.workout, intervals } : d.workout };
    });
  const finishSet = () => update((d) => closeRunning(d, Date.now()));

  /** Vælg intervaller, gåtur eller løbetur til konditionspasset. */
  const chooseActivity = (id: string) =>
    update((d) => {
      const ex = exerciseById(id);
      if (!ex) return d;
      return { ...d, activity: id, sets: d.sets[id] ? d.sets : { ...d.sets, [id]: rowsFor(ex, sessions, d.date, loadCtx) } };
    });
  /** Afslut en tur: gem distance og tid, og luk tidsperioden. Uden GPS-distance skrives den selv. */
  const finishTour = (exId: string, km: number, sec: number) =>
    update((d) => {
      const now = Date.now();
      const rows = [...(d.sets[exId] ?? [{ kg: "", reps: "" }])];
      rows[0] = { ...rows[0], startedAt: undefined, min: undefined, sec, ...(km >= 0.01 ? { reps: String(km).replace(".", ","), done: true } : { done: false }) };
      const intervals = (d.workout?.intervals ?? []).map((iv) => (iv.kind === "set" && iv.end === undefined ? { ...iv, end: now } : iv));
      return { ...d, sets: { ...d.sets, [exId]: rows }, workout: d.workout ? { ...d.workout, intervals } : d.workout };
    });
  const cancelTour = (exId: string) =>
    update((d) => {
      const rows = [...(d.sets[exId] ?? [])];
      if (rows[0]) rows[0] = { ...rows[0], startedAt: undefined };
      const intervals = (d.workout?.intervals ?? []).filter((iv) => !(iv.kind === "set" && iv.end === undefined));
      return { ...d, sets: { ...d.sets, [exId]: rows }, workout: d.workout ? { ...d.workout, intervals } : d.workout };
    });
  const undoSet = (exId: string, i: number) =>
    update((d) => {
      const rows = [...(d.sets[exId] ?? [])];
      rows[i] = { ...rows[i], done: false, sec: undefined, startedAt: undefined };
      return { ...d, sets: { ...d.sets, [exId]: rows } };
    });

  const warmupRunning = (running: boolean) =>
    update((d) => {
      const now = Date.now();
      const w = d.workout ?? { startedAt: now, intervals: [] };
      const intervals = running
        ? [...w.intervals.map((iv) => (iv.end === undefined ? { ...iv, end: now } : iv)), { start: now, kind: "opvarmning" as const }]
        : w.intervals.map((iv) => (iv.kind === "opvarmning" && iv.end === undefined ? { ...iv, end: now } : iv));
      return { ...(running ? closeRunning(d, now) : d), workout: { ...w, intervals } };
    });

  const pickDate = (date: string) => {
    if (date > today()) {
      setPreview(date);
      return;
    }
    setPreview(null);
    // En tidligere dag: efterregistrér det samme pas på den dato.
    if (date !== draft.date) onPick(date, draft.dayId);
  };

  if (preview) {
    return (
      <>
        <WeekStrip sessions={sessions} selected={preview} upNextId={upNextId} order={order} onPick={pickDate} restToday={restToday} />
        <PreviewDay date={preview} day={resolveDay(passForDate(preview, sessions, upNextId, order, restToday).day ?? DAYS[0], equipment)} sessions={sessions} profile={loadCtx.profile} onBack={() => setPreview(null)} />
      </>
    );
  }

  if (restToday && isToday && !workout && doneSets === 0) {
    const tomorrow = passForDate(addDays(today(), 1), sessions, upNextId, order, true).day;
    return (
      <>
        <WeekStrip sessions={sessions} selected={draft.date} upNextId={upNextId} order={order} onPick={pickDate} restToday />
        <div className="card tr-rest-day">
          <div className="tr-rest-day-icon" aria-hidden>
            😴
          </div>
          <strong>Hviledag i dag</strong>
          <p className="small">
            Ingen træning i dag. I morgen står der <b>{tomorrow?.name ?? "et nyt pas"}</b> på programmet. Lidt gang eller udstrækning er fint, hvis du er øm.
          </p>
          <button className="secondary" onClick={() => onRest("cancel")}>
            Træn alligevel ({dayById(restFrom ?? day.id)?.name ?? day.name})
          </button>
        </div>
      </>
    );
  }

  const setRow = (exId: string, i: number, patch: Partial<SetDraft>) => {
    const rows = [...(draft.sets[exId] ?? [])];
    rows[i] = { ...rows[i], ...patch, ...("kg" in patch || "reps" in patch ? { auto: false } : {}) };
    onChange({ ...draft, sets: { ...draft.sets, [exId]: rows } });
  };
  const addRow = (exId: string) => {
    const rows = draft.sets[exId] ?? [];
    const lastRow = rows[rows.length - 1] ?? { kg: "", reps: "" };
    onChange({ ...draft, sets: { ...draft.sets, [exId]: [...rows, { kg: lastRow.kg, reps: lastRow.reps, done: false }] } });
  };
  const removeRow = (exId: string) => {
    const rows = (draft.sets[exId] ?? []).slice(0, -1);
    onChange({ ...draft, sets: { ...draft.sets, [exId]: rows } });
  };

  return (
    <>
      <EquipmentCard equipment={equipment} chosen={equipmentChosen} locked={!!workout} onChange={onEquipment} dumbbells={loadCtx.dumbbells ?? null} onDumbbells={onDumbbells} />

      <WeekStrip sessions={sessions} selected={draft.date} upNextId={upNextId} order={order} onPick={pickDate} restToday={restToday} />

      <div className="tr-hero" style={{ "--c": day.color } as CSSProperties}>
        {ramp && (
          <button className="tr-ramp-badge" onClick={() => setRampInfo((v) => !v)} aria-expanded={rampInfo}>
            🌱 Opstart · uge {ramp.week}/{ramp.weeks}
          </button>
        )}
        <div className="tr-hero-date">{isToday ? (workout ? "I gang" : "Dit næste pas") : `Efterregistrering · ${fmtLong(draft.date)}`}</div>
        <div className="tr-hero-title">{day.name}</div>
        <div className="tr-hero-meta">
          {isTour
            ? "30–60 min"
            : `${day.exercises.length === 1 ? "1 øvelse" : `${day.exercises.length} øvelser`} · ${fmtEstimate(
                estimateSec(
                  day.exercises.map((ex) => {
                    const rows = draft.sets[ex.id] ?? [];
                    return { ex, sets: rows.length || ex.sets, reps: ex.unit === "runder" ? toNum(rows[0]?.reps ?? "") || undefined : undefined };
                  }),
                  day.warmup ? WARMUP_SEC : 0,
                ),
              )}`}
        </div>
        <div className="tr-progress" aria-label={`${doneSets} af ${total} sæt lavet`}>
          <div style={{ width: `${total ? (doneSets / total) * 100 : 0}%` }} />
        </div>
        <div className="tr-hero-meta">
          {doneSets} af {total} sæt lavet
        </div>
        {locked && (
          <button className="tr-start" onClick={startWorkout}>
            ▶ Start dagens træning
          </button>
        )}
        {workout && split && (
          <div className="tr-clock">
            <div className="tr-clock-big">⏱ {fmtDuration(split.totalSec)}</div>
            {doneSets === 0 && !isTour && (
              <button className="tr-link tr-link-light" onClick={cancelWorkout}>
                Fortryd start
              </button>
            )}
          </div>
        )}
        {doneSets === 0 && !workout && isToday && nextDay && (
          <button className="tr-skip" onClick={() => setSkipMenu((v) => !v)} aria-expanded={skipMenu}>
            Spring over {skipMenu ? "▴" : "▾"}
          </button>
        )}
        {skipMenu && doneSets === 0 && !workout && isToday && nextDay && (
          <div className="tr-skip-menu">
            <button
              onClick={() => {
                setSkipMenu(false);
                onRest("advance");
              }}
            >
              <b>⏭ Spring dagen over</b>
              <span>Ingen træning i dag. I morgen tager du det pas, der ellers stod på i morgen.</span>
            </button>
            <button
              onClick={() => {
                setSkipMenu(false);
                onRest("wait");
              }}
            >
              <b>😴 Hviledag – passet venter</b>
              <span>Ingen træning i dag. {day.name} rykker til i morgen.</span>
            </button>
            <button
              onClick={() => {
                setSkipMenu(false);
                onSkip();
              }}
            >
              <b>↪ Tag næste pas i dag</b>
              <span>
                Spring {day.name} over og træn {nextDay.name} i dag i stedet.
              </span>
            </button>
          </div>
        )}
        <select className="tr-hero-select" value={draft.dayId} onChange={(e) => onPick(draft.date, e.target.value)} aria-label="Skift pas">
          {PROGRAMS.map((p) => (
            <optgroup key={p.id} label={p.name}>
              {DAYS.filter((d) => d.program === p.id).map((d) => (
                <option key={d.id} value={d.id}>
                  Skift pas: {d.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      {ramp && rampInfo && <RampCard ramp={ramp} onOff={() => { onRamp(false); setRampInfo(false); }} />}

      {canChoose && (
        <div className="card">
          <strong>Hvad vil du lave i dag?</strong>
          <div className="tr-activity" style={{ "--c": day.color, marginTop: "0.6rem" } as CSSProperties}>
            {CARDIO_CHOICES.map((c) => {
              const on = (draft.activity ?? "intervaller") === c.id;
              return (
                <button key={c.id} className={on ? "on" : ""} aria-pressed={on} disabled={!on && (doneSets > 0 || anyRunning)} onClick={() => chooseActivity(c.id)}>
                  <span aria-hidden>{c.icon}</span>
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!isTour && (
      <div className="tr-how card">
        <strong>Sådan gør du</strong>
        <span className="small">
          Tryk <b>Start dagens træning</b>, så starter uret. Tryk <b>▶</b>, når du går i gang med et sæt, og <b>✓</b>, når det er færdigt. Ret
          tallene, hvis det gik anderledes end foreslået. Hold 1–1½ min pause mellem sættene. Holder du fri en dag, venter det samme pas til
          næste gang.
        </span>
        {ramp && (
          <span className="small tr-ramp-line">
            🌱 <b>Rolig opstart:</b> stop hvert sæt, når du kunne tage {ramp.reserve} gentagelser mere.
          </span>
        )}
      </div>
      )}

      {day.warmup && (
        <div className="card tr-warmup">
          <div className="tr-ex-head">
            <span className="tr-num" style={{ background: "#b7791f" }}>
              ★
            </span>
            <div>
              <div className="tr-ex-name">Først: opvarmning af ryggen</div>
              <span className="tr-chip">ca. 7 min · styrker lænden</span>
            </div>
          </div>
          <button
            className="tr-timer-start"
            onClick={() => {
              if (isToday) startWorkout();
              setTimer("all");
            }}
          >
            ▶ Start hele opvarmningen med timer
          </button>
          {timer !== null && (
            <WarmupTimer
              only={timer === "all" ? undefined : timer}
              onItemDone={(item) => {
                const next = [...warm];
                next[item] = true;
                onChange({ ...draft, warmup: next });
              }}
              onRunningChange={(running) => {
                if (isToday) warmupRunning(running);
              }}
              onClose={() => setTimer(null)}
            />
          )}
          {RYG_OPVARMNING.map((w, i) => (
            <label key={w.name} className={`tr-check${warm[i] ? " done" : ""}`}>
              <input
                type="checkbox"
                disabled={locked}
                checked={warm[i] ?? false}
                onChange={(e) => {
                  const next = [...warm];
                  next[i] = e.target.checked;
                  onChange({ ...draft, warmup: next });
                }}
              />
              <span>
                <b>{w.name}</b> · {w.dose}
                <span className="small">{w.how}</span>
                <span className="tr-warm-actions">
                  <button
                    className="tr-warm-timer"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (isToday) startWorkout();
                      setTimer(i);
                    }}
                  >
                    ⏱ Timer
                  </button>
                  <a className="tr-video" href={videoUrl(w.aka)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                    ▶ Se hvordan
                  </a>
                </span>
              </span>
            </label>
          ))}
        </div>
      )}

      {day.exercises.map((ex, idx) => {
        const last = lastLog(sessions, ex.id, draft.date);
        const rows = draft.sets[ex.id] ?? [];
        const tip = suggest(ex, last?.log ?? null, loadCtx);
        if (ex.unit === "km")
          return (
            <TourCard
              key={ex.id}
              ex={ex}
              row={rows[0] ?? { reps: "" }}
              isToday={isToday}
              color={day.color}
              index={idx}
              lastText={last ? `${fmtSets(ex, last.log.sets)} (${fmtDate(last.date)})` : undefined}
              hint={tip.hint}
              onPatch={(p) => setRow(ex.id, 0, p)}
              onStart={() => startSet(ex.id, 0, 0)}
              onFinish={(km, sec) => finishTour(ex.id, km, sec)}
              onCancel={() => cancelTour(ex.id)}
            />
          );
        const testRow = rows[0]?.test ? rows[0] : null;
        const testDone = !!testRow?.done && toNum(testRow.reps) > 0;
        const testNote = testDone && testRow ? afterTest(ex, testRow.kg ? toNum(testRow.kg) : 0, toNum(testRow.reps), loadCtx.dumbbells).note : null;
        const showKg = ex.unit === "kg";
        const allDone = rows.length > 0 && rows.every((r) => r.done);
        return (
          <div key={ex.id} className={`card tr-ex${allDone ? " complete" : ""}`}>
            <div className="tr-ex-head">
              <span className="tr-num" style={{ background: allDone ? "var(--good)" : day.color }}>
                {allDone ? "✓" : idx + 1}
              </span>
              <div>
                <div className="tr-ex-name">{ex.name}</div>
                <span className="tr-chip">{ex.muscles}</span>
              </div>
            </div>

            <p className="tr-ex-how">{ex.how}</p>
            {ex.aka && (
              <a className="tr-video" href={videoUrl(ex.aka)} target="_blank" rel="noreferrer">
                ▶ Se hvordan
              </a>
            )}

            <div className="tr-goal">
              <div>
                <span className="tr-goal-label">Mål</span>
                {ex.unit === "runder"
                  ? `${ex.target[0]}–${ex.target[1]} runder`
                  : `${rampSets(ex, ramp)} sæt à ${ex.target[0]}–${ex.target[1]} ${ex.unit === "sek" ? "sekunder" : "gange"}${ramp && rampSets(ex, ramp) < ex.sets ? " (opstart)" : ""}`}
              </div>
              {last && (
                <div>
                  <span className="tr-goal-label">Sidst</span>
                  {fmtSets(ex, last.log.sets)} <span className="small">({fmtDate(last.date)})</span>
                </div>
              )}
              <div className="tr-goal-hint">👉 {testNote ?? (ramp && ex.unit === "runder" ? `Opstart: gå efter ${ramp.rounds} runder i dag.` : tip.hint)}</div>
            </div>

            <div className={`tr-sets${locked ? " locked" : ""}`}>
              <div className={`tr-set-row tr-set-head${showKg ? "" : " no-kg"}`}>
                <span>Sæt</span>
                {showKg && <span>kg</span>}
                <span>{COUNT_LABEL[ex.unit]}</span>
                <span>{isToday ? "▶ / ✓" : "Lavet"}</span>
              </div>
              {rows.map((r, i) => (
                <div key={i} className={`tr-set-row${showKg ? "" : " no-kg"}${r.done ? " done" : ""}`}>
                  <span className={`tr-set-no${r.test ? " test" : ""}`}>{r.test ? "Test" : i + 1}</span>
                  {showKg && (
                    <input
                      inputMode="decimal"
                      placeholder="kg"
                      value={r.kg}
                      disabled={locked}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setRow(ex.id, i, { kg: e.target.value })}
                      aria-label={`Sæt ${i + 1}, kg`}
                    />
                  )}
                  <input
                    inputMode="numeric"
                    placeholder={r.test ? "maks" : "0"}
                    value={r.reps}
                    disabled={locked}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setRow(ex.id, i, { reps: e.target.value })}
                    aria-label={`Sæt ${i + 1}, ${COUNT_LABEL[ex.unit]}`}
                  />
                  {!isToday ? (
                    <button
                      className={`tr-done${r.done ? " on" : ""}`}
                      onClick={() => setRow(ex.id, i, { done: !r.done })}
                      aria-pressed={!!r.done}
                      aria-label={`Sæt ${i + 1} lavet`}
                    >
                      ✓
                    </button>
                  ) : r.done ? (
                    <button className="tr-done on" onClick={() => undoSet(ex.id, i)} aria-label={`Sæt ${i + 1} lavet. Tryk for at fortryde`}>
                      ✓{r.sec ? <span className="tr-done-sec">{fmtDuration(r.sec)}</span> : null}
                    </button>
                  ) : r.startedAt ? (
                    <button
                      className="tr-done running"
                      onClick={() => {
                        initSound();
                        setFlow({ kind: "set", exId: ex.id, i });
                      }}
                      aria-label={`Sæt ${i + 1} i gang. Tryk for at se timeren`}
                    >
                      <span className="tr-done-sec">{fmtDuration(Math.max(0, Math.round((Date.now() - r.startedAt) / 1000)))}</span>✓
                    </button>
                  ) : (
                    <button
                      className="tr-done"
                      disabled={locked}
                      onClick={() => {
                        initSound();
                        startSet(ex.id, i);
                        setFlow({ kind: "set", exId: ex.id, i });
                      }}
                      aria-label={`Start sæt ${i + 1}`}
                    >
                      ▶
                    </button>
                  )}
                </div>
              ))}
              <div className="tr-set-actions">
                <button className="secondary small-btn" disabled={locked} onClick={() => addRow(ex.id)}>
                  + Ekstra sæt
                </button>
                {rows.length > 1 && (
                  <button className="tr-link" disabled={locked} onClick={() => removeRow(ex.id)}>
                    Fjern sidste sæt
                  </button>
                )}
              </div>
            </div>

            {ex.tip && <p className="tr-tip">💡 {ex.tip}</p>}
          </div>
        );
      })}

      <div className="card">
        <label className="field">
          Noter (valgfrit)
          <textarea rows={2} value={draft.note} onChange={(e) => onChange({ ...draft, note: e.target.value })} placeholder="Fx ondt i ryggen, masser af energi…" />
        </label>
      </div>

      {flow && (
        <SetTimer
          flow={flow}
          exercises={day.exercises}
          sets={draft.sets}
          onFlow={setFlow}
          onStartSet={(exId, i) => startSet(exId, i)}
          onStartNow={startNow}
          onFinishSet={finishSet}
          onEdit={(exId, i, patch) => setRow(exId, i, patch)}
          beep={beep}
          initSound={initSound}
          sound={sound}
          onSound={setSound}
          dumbbells={loadCtx.dumbbells}
        />
      )}

      <div className="tr-savebar">
        {flow?.kind === "rest" && flow.hidden && (
          <button className="tr-rest-chip" onClick={() => setFlow({ ...flow, hidden: false })}>
            {flow.until > Date.now() ? `⏸ Pause ${fmtDuration(Math.ceil((flow.until - Date.now()) / 1000))} · tryk for næste sæt` : "💪 Klar til næste sæt"}
          </button>
        )}
        {split && (
          <div className="tr-split" aria-label="Tidsforbrug">
            <span className="tr-split-total">⏱ {fmtDuration(split.totalSec)}</span>
            <span className="tr-split-a">Aktiv {fmtDuration(split.activeSec)}</span>
            <span className="tr-split-r">Pause {fmtDuration(split.restSec)}</span>
            <span className="tr-split-i">Spild {fmtDuration(split.idleSec)}</span>
          </div>
        )}
        {locked ? (
          <button className="save-btn" onClick={startWorkout}>
            ▶ Start dagens træning
          </button>
        ) : (
          <button className="save-btn" onClick={onSave} disabled={saving || doneSets === 0}>
            {saving ? "Gemmer…" : isTour ? (doneSets ? "Gem turen" : "Start turen ovenfor, eller skriv den selv") : doneSets === 0 ? (isToday ? (anyRunning ? "Tryk ✓ ved sættet, når det er færdigt" : "Tryk ▶ for at starte dit første sæt") : "Tryk ✓ ved dine sæt for at gemme") : `Gem træningen (${doneSets} sæt)`}
          </button>
        )}
      </div>
    </>
  );
}

/* ---------- Mit udstyr ---------- */

function EquipmentCard({
  equipment,
  chosen,
  locked,
  onChange,
  dumbbells,
  onDumbbells,
}: {
  equipment: Equip[];
  chosen: boolean;
  locked: boolean;
  onChange: (e: Equip[]) => void;
  dumbbells: Dumbbells | null;
  onDumbbells: (d: Dumbbells | null) => void;
}) {
  const [open, setOpen] = useState(!chosen);
  const names = EQUIPMENT.filter((e) => equipment.includes(e.id)).map((e) => e.name);
  const program = PROGRAMS.find((p) => p.id === programFor(equipment));
  const toggle = (id: Equip) => onChange(equipment.includes(id) ? equipment.filter((x) => x !== id) : [...equipment, id]);

  if (!open)
    return (
      <button className="tr-equip-summary" onClick={() => setOpen(true)}>
        <span>
          <b>Mit udstyr:</b> {names.length ? names.join(", ") : "Intet"}
          {dumbbells && equipment.includes("haandvaegte") ? ` (${fmtKg(dumbbells.min)}–${fmtKg(dumbbells.max)} kg)` : ""}
        </span>
        <span className="tr-equip-edit">Ret</span>
      </button>
    );

  return (
    <div className="card tr-equip">
      <div className="tr-equip-head">
        <strong>{chosen ? "Mit udstyr" : "Hvilket udstyr har du?"}</strong>
        {chosen && (
          <button className="tr-link" onClick={() => setOpen(false)}>
            Luk
          </button>
        )}
      </div>
      <p className="small" style={{ margin: "0.2rem 0 0.7rem" }}>
        Sæt hak ved det, du har. Øvelserne tilpasses, så du aldrig får en øvelse, du ikke kan lave.
      </p>
      <div className="tr-equip-grid">
        {EQUIPMENT.map((e) => (
          <button key={e.id} className={`tr-equip-chip${equipment.includes(e.id) ? " on" : ""}`} disabled={locked} aria-pressed={equipment.includes(e.id)} onClick={() => toggle(e.id)}>
            <span className="tr-equip-icon" aria-hidden>
              {e.icon}
            </span>
            <span>
              <b>{e.name}</b>
              <span className="small">{e.hint}</span>
            </span>
            <span className="tr-equip-check" aria-hidden>
              {equipment.includes(e.id) ? "✓" : ""}
            </span>
          </button>
        ))}
      </div>
      {equipment.includes("haandvaegte") && <DumbbellFields value={dumbbells} locked={locked} onSave={onDumbbells} />}
      {program && (
        <p className="small" style={{ margin: "0.7rem 0 0" }}>
          Dit program: <b>{program.name}</b> · {program.description}
        </p>
      )}
      {locked && <p className="small" style={{ margin: "0.4rem 0 0" }}>Udstyret kan ændres, når dagens træning er gemt.</p>}
      {!chosen && (
        <button style={{ width: "100%", marginTop: "0.8rem" }} disabled={locked} onClick={() => { onChange(equipment); setOpen(false); }}>
          Det er mit udstyr
        </button>
      )}
    </div>
  );
}

/** Håndvægtenes vægt pr. stk.: fra, til og spring. */
function DumbbellFields({ value, locked, onSave }: { value: Dumbbells | null; locked: boolean; onSave: (d: Dumbbells | null) => void }) {
  const str = (n?: number) => (n == null ? "" : fmtKg(n));
  const [min, setMin] = useState(str(value?.min));
  const [max, setMax] = useState(str(value?.max));
  const [step, setStep] = useState(str(value?.step ?? 2));
  const parsed = { min: toNum(min), max: toNum(max), step: toNum(step) };
  const valid = parsed.min >= 0.5 && parsed.max >= parsed.min && parsed.max <= 100 && parsed.step >= 0.25 && parsed.step <= 20;
  const changed = !value || value.min !== parsed.min || value.max !== parsed.max || value.step !== parsed.step;
  const list = valid ? availableKg(parsed) : [];
  return (
    <div className="tr-dumbbells">
      <strong>🏋️ Mine håndvægte</strong>
      <p className="small" style={{ margin: "0.2rem 0 0.5rem" }}>
        Vægt pr. håndvægt. Så foreslår appen kun vægte, du kan stille dem på, og ved de tungeste får du flere gentagelser i stedet.
      </p>
      <div className="tr-dumbbell-fields">
        <label>
          <span>Fra (kg)</span>
          <input inputMode="decimal" value={min} placeholder="fx 2" disabled={locked} onChange={(e) => setMin(e.target.value)} />
        </label>
        <label>
          <span>Til (kg)</span>
          <input inputMode="decimal" value={max} placeholder="fx 24" disabled={locked} onChange={(e) => setMax(e.target.value)} />
        </label>
        <label>
          <span>Spring (kg)</span>
          <input inputMode="decimal" value={step} placeholder="fx 2" disabled={locked} onChange={(e) => setStep(e.target.value)} />
        </label>
      </div>
      {valid && (
        <p className="small" style={{ margin: "0.4rem 0 0" }}>
          Vægte: {list.length > 12 ? `${list.slice(0, 6).map(fmtKg).join(", ")} … ${list.slice(-2).map(fmtKg).join(", ")}` : list.map(fmtKg).join(", ")} kg
        </p>
      )}
      <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem" }}>
        <button className="secondary" disabled={locked || !valid || !changed} onClick={() => onSave(parsed)}>
          Gem håndvægte
        </button>
        {value && (
          <button className="tr-link" disabled={locked} onClick={() => { setMin(""); setMax(""); setStep("2"); onSave(null); }}>
            Nulstil
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- Kig frem ---------- */

function relDay(date: string) {
  const diff = Math.round((new Date(`${date}T12:00:00Z`).getTime() - new Date(`${today()}T12:00:00Z`).getTime()) / 86_400_000);
  if (diff === 1) return `I morgen · ${fmtLong(date)}`;
  return fmtLong(date);
}

export function PreviewDay({ date, day, sessions, profile, onBack }: { date: string; day: Day; sessions: Session[]; profile?: Profile | null; onBack: () => void }) {
  const ramp = rampFor(profile, sessions, date);
  const estimate = fmtEstimate(
    estimateSec(
      day.exercises.map((ex) => ({ ex, sets: rampSets(ex, ramp), reps: ramp && ex.unit === "runder" ? Math.min(ramp.rounds, ex.target[0]) : undefined })),
      day.warmup ? WARMUP_SEC : 0,
    ),
  );
  const back = (
    <button className="secondary" style={{ width: "100%" }} onClick={onBack}>
      ← Tilbage til dit næste pas
    </button>
  );

  return (
    <>
      <div className="tr-hero" style={{ "--c": day.color } as CSSProperties}>
        <div className="tr-hero-date">{relDay(date)}</div>
        <div className="tr-hero-title">{day.name}</div>
        <div className="tr-hero-meta">
          {day.exercises.length === 1 ? "1 øvelse" : `${day.exercises.length} øvelser`} · {estimate}
          {ramp ? " · 🌱 opstart" : ""}
        </div>
        <div className="tr-hero-note">Hvis du træner hver dag frem til da. Holder du fri en dag, rykker passene bare en dag.</div>
      </div>

      {day.warmup && (
        <div className="card tr-warmup">
          <div className="tr-ex-head">
            <span className="tr-num" style={{ background: "#b7791f" }}>
              ★
            </span>
            <div>
              <div className="tr-ex-name">Først: opvarmning af ryggen</div>
              <span className="tr-chip">{RYG_OPVARMNING.map((w) => w.name).join(" · ")}</span>
            </div>
          </div>
        </div>
      )}

      {day.exercises.map((ex, idx) => {
        const last = lastLog(sessions, ex.id, date);
        const tip = suggest(ex, last?.log ?? null);
        return (
          <div key={ex.id} className="card tr-ex">
            <div className="tr-ex-head">
              <span className="tr-num" style={{ background: day.color }}>
                {idx + 1}
              </span>
              <div>
                <div className="tr-ex-name">{ex.name}</div>
                <span className="tr-chip">{ex.muscles}</span>
              </div>
            </div>
            <p className="tr-ex-how">{ex.how}</p>
            {ex.aka && (
              <a className="tr-video" href={videoUrl(ex.aka)} target="_blank" rel="noreferrer">
                ▶ Se hvordan
              </a>
            )}
            <div className="tr-goal">
              <div>
                <span className="tr-goal-label">Mål</span>
                {ex.unit === "runder"
                  ? `${ex.target[0]}–${ex.target[1]} runder`
                  : `${ex.sets} sæt à ${ex.target[0]}–${ex.target[1]} ${ex.unit === "sek" ? "sekunder" : "gange"}`}
              </div>
              {last && (
                <div>
                  <span className="tr-goal-label">Sidst</span>
                  {fmtSets(ex, last.log.sets)} <span className="small">({fmtDate(last.date)})</span>
                </div>
              )}
              <div className="tr-goal-hint">👉 {tip.hint}</div>
            </div>
            {ex.tip && <p className="tr-tip">💡 {ex.tip}</p>}
          </div>
        );
      })}
      {back}
    </>
  );
}

/* ---------- Fremgang ---------- */

function ProgressTab({
  sessions,
  body,
  photos,
  onPhotoAdded,
  onPhotoDeleted,
}: {
  sessions: Session[];
  body: BodyEntry[];
  /** null = databasen er ikke koblet på (billeder kræver den). */
  photos: PhotoMeta[] | null;
  onPhotoAdded: (p: PhotoMeta) => void;
  onPhotoDeleted: (id: string) => void;
}) {
  const used = useMemo(() => EXERCISES.filter((e) => sessions.some((s) => s.exercises.some((x) => x.id === e.id))), [sessions]);
  const [exId, setExId] = useState<string>(used[0]?.id ?? "");
  const ex = exerciseById(exId) ?? used[0];

  const week = weekStart(today());
  const perWeek = sessionsPerWeek(sessions);
  const thisWeek = perWeek.find((w) => w.week === week)?.count ?? 0;
  const kcalWeeks = (() => {
    const m = new Map<string, number>();
    for (const s of sessions) {
      const r = sessionCalories(s, weightOn(body, s.date));
      m.set(weekStart(s.date), (m.get(weekStart(s.date)) ?? 0) + (r.low + r.high) / 2);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([date, value]) => ({ date, value: Math.round(value / 10) * 10 }));
  })();
  const weekKcal = sessions
    .filter((s) => weekStart(s.date) === week)
    .map((s) => sessionCalories(s, weightOn(body, s.date)))
    .reduce((a, r) => ({ low: a.low + r.low, high: a.high + r.high }), { low: 0, high: 0 });
  const weights = body.filter((b) => b.weightKg);
  const waists = body.filter((b) => b.waistCm);
  const dW = weights.length > 1 ? weights[weights.length - 1].weightKg! - weights[0].weightKg! : null;
  const dWaist = waists.length > 1 ? waists[waists.length - 1].waistCm! - waists[0].waistCm! : null;
  const signed = (n: number, unit: string) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${fmtKg(Math.abs(Math.round(n * 10) / 10))} ${unit}`;

  const series = ex ? progressSeries(sessions, ex) : [];
  const change = series.length > 1 ? (series[series.length - 1].value / series[0].value - 1) * 100 : null;

  return (
    <>
      <div className="kpis">
        <div className="card kpi">
          <div className="value">{thisWeek} af 6</div>
          <div className="label">Træninger denne uge</div>
        </div>
        <div className="card kpi">
          <div className="value">{sessions.length}</div>
          <div className="label">Træninger i alt</div>
        </div>
        <div className="card kpi" style={{ gridColumn: "1 / -1" }}>
          <div className="value">{weekKcal.high ? `🔥 ${weekKcal.low.toLocaleString("da-DK")}–${weekKcal.high.toLocaleString("da-DK")}` : "–"}</div>
          <div className="label">kcal forbrændt ved træning denne uge (skøn)</div>
        </div>
        <div className="card kpi">
          <div className="value">{dW === null ? "–" : signed(dW, "kg")}</div>
          <div className="label">Vægt siden start</div>
        </div>
        <div className="card kpi">
          <div className="value">{dWaist === null ? "–" : signed(dWaist, "cm")}</div>
          <div className="label">Om maven siden start</div>
        </div>
      </div>

      {kcalWeeks.length > 1 && (
        <div className="card">
          <h2>🔥 Forbrænding pr. uge</h2>
          <p className="small" style={{ marginTop: 0 }}>
            Skøn ud fra dine sæt, pauser og opvarmning (midten af intervallet). Spildtid tæller ikke med.
          </p>
          <LineChart points={kcalWeeks} unit="kcal" color="var(--series-3, #e2662b)" />
        </div>
      )}

      {photos && <PhotosSection photos={photos} body={body} onAdded={onPhotoAdded} onDeleted={onPhotoDeleted} />}

      <div className="card">
        <h2>Bliver du stærkere?</h2>
        {used.length === 0 ? (
          <p className="small">Gem din første træning, så kan du følge med her.</p>
        ) : (
          <>
            <select value={ex?.id} onChange={(e) => setExId(e.target.value)} style={{ width: "100%", marginBottom: "0.75rem" }}>
              {used.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            {ex && (
              <>
                <p className="small" style={{ marginTop: 0 }}>
                  {scoreLabel[ex.unit]}
                  {change !== null && (
                    <>
                      {" · "}
                      <strong style={{ color: change >= 0 ? "var(--good)" : "var(--bad)" }}>
                        {change >= 0 ? "+" : "−"}
                        {Math.abs(change).toFixed(0)} %
                      </strong>{" "}
                      siden første gang
                    </>
                  )}
                </p>
                <LineChart points={series} unit={ex.unit === "kg" ? "kg" : COUNT_LABEL[ex.unit]} />
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

/* ---------- Vægt og mål ---------- */

/** Forklaring af opstarten, med mulighed for at slå den fra. */
function RampCard({ ramp, onOff }: { ramp: Ramp; onOff: () => void }) {
  const sets = ramp.sets > 0 ? `højst ${ramp.sets} sæt pr. øvelse` : "ét sæt mindre pr. øvelse end normalt";
  return (
    <div className="card tr-ramp-card">
      <strong>🌱 Rolig opstart · uge {ramp.week} af {ramp.weeks}</strong>
      <p className="small" style={{ margin: "0.4rem 0" }}>
        Denne uge: {sets}, højst {ramp.rounds} intervalrunder, og stop hvert sæt, når du kunne tage {ramp.reserve} gentagelser mere. Fra uge {ramp.weeks + 1} får du
        hele programmet.
      </p>
      <p className="small" style={{ margin: "0 0 0.6rem" }}>
        Få sæt i starten giver næsten samme beskyttelse mod ømhed som et hårdt pas, men du bliver langt mindre øm imens. Du kan ændre det under <b>Vægt → Om dig</b>.
      </p>
      <button className="secondary" onClick={onOff}>
        Slå opstart fra, giv mig hele programmet
      </button>
    </div>
  );
}

function ProfileCard({ profile, onSave }: { profile: Profile | null; onSave: (p: Profile) => void }) {
  const level = profile?.level;
  const sex = profile?.sex;
  const ramp = profile?.ramp;
  /** Skift af erfaring nulstiller opstartsvalget, så det følger anbefalingen for det nye niveau. */
  const save = (nextLevel: Profile["level"], nextSex: Sex | undefined, nextRamp: boolean | undefined = nextLevel === level ? ramp : undefined) =>
    onSave({ level: nextLevel, ...(nextSex ? { sex: nextSex } : {}), ...(nextRamp === undefined ? {} : { ramp: nextRamp }) });
  const rampOn = rampEnabled(profile);
  return (
    <div className="card">
      <h2>Om dig</h2>
      <p className="small" style={{ marginTop: 0 }}>
        Bruges til at gætte en startvægt til hver øvelse første gang. Din kropsvægt tages fra målingerne herunder. Gættet er forsigtigt, og testsættet retter det
        til.
      </p>
      <div className="tr-field-label">Hvor meget har du trænet styrke?</div>
      <div className="tr-choice">
        {LEVELS.map((l) => (
          <button key={l.id} aria-pressed={level === l.id} onClick={() => save(l.id, sex)} title={l.hint}>
            {l.name}
          </button>
        ))}
      </div>
      <div className="tr-field-label">Køn (valgfrit, giver et bedre gæt)</div>
      <div className="tr-choice">
        {(
          [
            ["mand", "Mand"],
            ["kvinde", "Kvinde"],
            [undefined, "Vil ikke sige"],
          ] as [Sex | undefined, string][]
        ).map(([id, name]) => (
          <button key={name} aria-pressed={!!level && sex === id} disabled={!level} onClick={() => save(level ?? "ny", id)}>
            {name}
          </button>
        ))}
      </div>
      {level && (
        <>
          <div className="tr-field-label">Vil du starte roligt de første uger?</div>
          <div className="tr-choice">
            <button aria-pressed={rampOn} onClick={() => save(level, sex, level === "oevet" ? true : undefined)}>
              Ja, {rampWeeks(level)} uger{level !== "oevet" ? " (anbefalet)" : ""}
            </button>
            <button aria-pressed={!rampOn} onClick={() => save(level, sex, level === "oevet" ? undefined : false)}>
              Nej, fuldt program{level === "oevet" ? " (anbefalet)" : ""}
            </button>
          </div>
          <p className="small" style={{ margin: "0.4rem 0 0" }}>
            Rolig opstart giver færre sæt de første uger og stopper sættene i god tid, så du ikke bliver helt smadret øm. Ugerne regnes fra din første træning.
          </p>
        </>
      )}
      {!level && <p className="small" style={{ margin: "0.5rem 0 0" }}>Vælg først, hvor meget du har trænet.</p>}
    </div>
  );
}

function BodyTab({
  body,
  onSave,
  onDelete,
  profile,
  onProfile,
}: {
  body: BodyEntry[];
  onSave: (e: { date: string; weightKg: string; waistCm: string }) => Promise<boolean>;
  onDelete: (date: string) => void;
  profile: Profile | null;
  onProfile: (p: Profile) => void;
}) {
  const [form, setForm] = useState({ date: today(), weightKg: "", waistCm: "" });
  const weights = body.filter((b) => b.weightKg).map((b) => ({ date: b.date, value: b.weightKg! }));
  const waists = body.filter((b) => b.waistCm).map((b) => ({ date: b.date, value: b.waistCm! }));

  return (
    <>
      <ProfileCard profile={profile} onSave={onProfile} />

      <div className="card">
        <h2>Vej og mål dig</h2>
        <p className="small" style={{ marginTop: 0 }}>
          Én gang om ugen er nok: om morgenen, før du spiser. Mål om maven i højde med navlen. Det mål viser bedre end vægten, om maven bliver
          mindre, fordi du samtidig tager muskler på.
        </p>
        <div className="controls">
          <label className="field">
            Dato
            <input type="date" value={form.date} max={today()} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <label className="field">
            Vægt (kg)
            <input inputMode="decimal" className="short" value={form.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} placeholder="85" />
          </label>
          <label className="field">
            Om maven (cm)
            <input inputMode="decimal" className="short" value={form.waistCm} onChange={(e) => setForm({ ...form, waistCm: e.target.value })} placeholder="100" />
          </label>
          <button
            onClick={async () => {
              if (await onSave(form)) setForm({ ...form, weightKg: "", waistCm: "" });
            }}
          >
            Gem
          </button>
        </div>
      </div>

      <div className="card">
        <h2>Vægt</h2>
        <LineChart points={weights} unit="kg" />
      </div>
      <div className="card">
        <h2>Om maven</h2>
        <LineChart points={waists} unit="cm" color="var(--series-2)" />
      </div>

      {body.length > 0 && (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Dato</th>
                <th>Vægt</th>
                <th>Om maven</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...body].reverse().map((b) => (
                <tr key={b.date}>
                  <td>{fmtDate(b.date)}</td>
                  <td>{b.weightKg ? `${fmtKg(b.weightKg)} kg` : "–"}</td>
                  <td>{b.waistCm ? `${fmtKg(b.waistCm)} cm` : "–"}</td>
                  <td>
                    <ConfirmDelete onConfirm={() => onDelete(b.date)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* ---------- Tidligere træninger ---------- */

export function HistoryTab({ sessions, body = [], onDelete }: { sessions: Session[]; body?: BodyEntry[]; onDelete: (id: string) => void }) {
  if (!sessions.length) return <p className="muted">Ingen træninger endnu. Gå til “Træn”, og gem din første.</p>;
  const sorted = [...sessions].sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt ?? "").localeCompare(a.savedAt ?? ""));
  return (
    <>
      {sorted.map((s) => {
        const day: Day | undefined = dayById(s.dayId);
        const vol = volume(s, (id) => exerciseById(id)?.unit);
        const kcal = sessionCalories(s, weightOn(body, s.date));
        return (
          <details key={s.id} className="card tr-hist" style={{ "--c": day?.color ?? "var(--accent)" } as CSSProperties}>
            <summary>
              <span className="tr-hist-bar" />
              <span>
                <strong>{(() => { const t = s.exercises.find((e) => isCardio(e.id)); return t ? exerciseById(t.id)?.name : undefined; })() ?? day?.name ?? s.dayId}</strong>
                <span className="small">
                  {fmtDate(s.date)} · {s.exercises.length} {s.exercises.length === 1 ? "øvelse" : "øvelser"}
                  {vol ? ` · ${vol.toLocaleString("da-DK")} kg løftet i alt` : ""}
                  {` · 🔥 ${fmtRange(kcal)}`}
                </span>
              </span>
            </summary>
            <ul className="history-list">
              {s.exercises.map((e) => (
                <li key={e.id}>
                  <strong>{exerciseById(e.id)?.name ?? e.id}:</strong> {fmtSets(exerciseById(e.id), e.sets)}
                </li>
              ))}
            </ul>
            {s.time && (
              <div className="tr-hist-time">
                <span>⏱ {fmtMinutes(s.time.totalSec)} i alt</span>
                <span className="tr-split-a">Aktiv {fmtMinutes(s.time.activeSec)}</span>
                <span className="tr-split-r">Pause {fmtMinutes(s.time.restSec)}</span>
                <span className="tr-split-i">Spild {fmtMinutes(s.time.idleSec)}</span>
              </div>
            )}
            {s.note && <p className="small">📝 {s.note}</p>}
            <ConfirmDelete label="Slet træning" onConfirm={() => onDelete(s.id)} />
          </details>
        );
      })}
    </>
  );
}

/* ---------- Inviter (kun ejeren) ---------- */

interface Invitee {
  id: string;
  name: string;
  createdAt: string;
  lastSeen: string | null;
  active: boolean;
  sessions: number;
}

function InviteTab() {
  const [users, setUsers] = useState<Invitee[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ name: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/traening/invitationer", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error ?? `Fejl ${res.status}`);
      setUsers(body.users);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Kunne ikke hente invitationer.");
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function post(payload: unknown) {
    setBusy(true);
    setErr(null);
    setCopied(false);
    try {
      const res = await fetch("/api/traening/invitationer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error ?? `Fejl ${res.status}`);
      setFresh({ name: body.name, link: body.link });
      setName("");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Kunne ikke lave linket.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string, full: boolean) {
    setErr(null);
    try {
      const res = await fetch(`/api/traening/invitationer?id=${id}${full ? "&slet=1" : ""}`, { method: "DELETE" });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error ?? `Fejl ${res.status}`);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Kunne ikke fjerne adgangen.");
    }
  }

  const share = async () => {
    if (!fresh) return;
    const text = `Hej ${fresh.name}! Her er dit link til træningsappen. Åbn det på din telefon, så er du logget ind:`;
    try {
      if (navigator.share) await navigator.share({ title: "Træning", text, url: fresh.link });
      else {
        await navigator.clipboard.writeText(`${text} ${fresh.link}`);
        setCopied(true);
      }
    } catch {
      /* annulleret */
    }
  };
  const copy = async () => {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh.link);
      setCopied(true);
    } catch {
      setErr("Kunne ikke kopiere. Tryk og hold på linket i stedet.");
    }
  };

  return (
    <>
      <div className="card">
        <h2>Inviter en ven</h2>
        <p className="small" style={{ marginTop: 0 }}>
          Hver person får sit eget link og sin egen private log med samme program som dig. Med linket kommer de kun ind i træningsappen, ikke
          i resten af dispos.
        </p>
        <div className="controls">
          <label className="field" style={{ flex: 1, minWidth: 160 }}>
            Navn
            <input inputMode="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Fx Mor" maxLength={40} />
          </label>
          <button disabled={busy || !name.trim()} onClick={() => post({ name })}>
            {busy ? "Laver…" : "Lav link"}
          </button>
        </div>
      </div>

      {err && <div className="notice error">{err}</div>}

      {fresh && (
        <div className="card tr-invite-fresh">
          <strong>Link til {fresh.name}</strong>
          <p className="small" style={{ margin: "0.3rem 0 0.6rem" }}>
            Send det kun til {fresh.name}. Det vises kun nu, men du kan altid lave et nyt.
          </p>
          <div className="tr-invite-link">{fresh.link}</div>
          <div className="tr-set-actions" style={{ marginTop: "0.7rem" }}>
            <button onClick={share}>📤 Del</button>
            <button className="secondary" onClick={copy}>
              {copied ? "✓ Kopieret" : "Kopiér"}
            </button>
          </div>
        </div>
      )}

      <div className="card">
        <h2>Inviterede</h2>
        {users === null ? (
          <p className="small">Henter…</p>
        ) : users.length === 0 ? (
          <p className="small">Ingen endnu.</p>
        ) : (
          <div className="tr-invitees">
            {users.map((u) => (
              <div key={u.id} className={`tr-invitee${u.active ? "" : " inactive"}`}>
                <div>
                  <strong>{u.name}</strong>
                  <span className="small">
                    {u.active ? "Har adgang" : "Ingen adgang"} · {u.sessions} {u.sessions === 1 ? "træning" : "træninger"}
                    {u.lastSeen ? ` · sidst set ${fmtDate(u.lastSeen.slice(0, 10))}` : " · har ikke åbnet linket endnu"}
                  </span>
                </div>
                <div className="tr-set-actions">
                  <button className="secondary small-btn" disabled={busy} onClick={() => post({ renew: u.id })}>
                    {u.active ? "Nyt link" : "Giv adgang igen"}
                  </button>
                  {u.active ? (
                    <ConfirmDelete label="Fjern adgang" onConfirm={() => remove(u.id, false)} />
                  ) : (
                    <ConfirmDelete label="Slet helt" onConfirm={() => remove(u.id, true)} />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="small" style={{ marginBottom: 0 }}>
          Et link kan åbnes på flere enheder. “Nyt link” erstatter det gamle (fx hvis det er blevet delt med andre), og personen skal så åbne det
          nye. “Fjern adgang” lukker linket, men gemmer træningerne. “Slet helt” sletter personen og alle deres træninger.
        </p>
      </div>
    </>
  );
}

function ConfirmDelete({ onConfirm, label = "Slet" }: { onConfirm: () => void; label?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button className={`secondary small-btn${armed ? " danger" : ""}`} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? "Tryk igen for at slette" : label}
    </button>
  );
}
