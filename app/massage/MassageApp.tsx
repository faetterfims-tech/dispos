"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  buildPlan,
  clock,
  copenhagenDate,
  defaultWish,
  ledger,
  MIN_ZONE_MIN,
  minutes,
  nextMassage,
  other,
  owed,
  PRESSURES,
  receiverOn,
  remainingPlanned,
  sideAt,
  zoneMax,
  stepMax,
  cue,
  FINISH_CUE,
  START_CUE,
  PREP_SEC,
  prepLeft,
  SPLIT_MIN,
  TOTAL_MAX_MIN,
  totalElapsed,
  wishMinutes,
  zoneElapsed,
  zoneName,
  zoneTotals,
  ZONES,
  type Action,
  type Active,
  type Ledger,
  type Person,
  type Session,
  type Wish,
  type ZoneId,
} from "@/lib/massage/core";
import { useWakeLock } from "../traening/device";
import { useVoice, type Voice } from "./voice";
import Body, { type ZoneState } from "./Body";
import type { Sex } from "./body-geometry";

interface Snapshot {
  ok: boolean;
  configured: boolean;
  now: number;
  me: { person: Person; name: string };
  names: Record<Person, string>;
  tts?: boolean;
  build?: string;
  partner: { exists: boolean; linked: boolean; lastSeen: string | null } | null;
  active: Active | null;
  sessions: Session[];
  wishes: Partial<Record<Person, Wish>>;
  link?: string;
  error?: string;
}

type Tab = "aften" | "onsker" | "regnskab" | "del";
type Post = (body: object) => Promise<Snapshot | null>;

const SEX: Record<Person, Sex> = { owner: "m", partner: "f" };
const PRESSURE_ICON: Record<Wish["pressure"], string> = { blid: "🪶", mellem: "✋", fast: "💪" };

const daDate = (date: string, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("da-DK", { ...opts, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
};

/** Lægger trin for samme sted sammen (skuldrenes 2 sæt) og fjerner tomme. */
const mergeZones = (zones: { zone: ZoneId; sec: number }[]) => {
  const m = new Map<ZoneId, number>();
  for (const z of zones) if (z.sec > 0) m.set(z.zone, (m.get(z.zone) ?? 0) + z.sec);
  return [...m].map(([zone, sec]) => ({ zone, sec }));
};

const pressureName = (p: Wish["pressure"]) => PRESSURES.find((x) => x.id === p)?.name ?? p;

function debtLine(l: Ledger, names: Record<Person, string>): { text: string; sub: string; debtor: Person | null; min: number } {
  const min = Math.round(Math.abs(l.diff) / 60);
  if (min === 0) return { text: "I står lige", sub: "Ingen skylder noget lige nu.", debtor: null, min };
  const debtor: Person = l.diff > 0 ? "partner" : "owner";
  return { text: `${names[debtor]} skylder ${names[other(debtor)]} ${min} min`, sub: `Lægges automatisk oveni, næste gang ${names[debtor]} masserer.`, debtor, min };
}

export default function MassageApp() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("aften");
  const offset = useRef(0); // serverens ur − telefonens ur
  const [, setTick] = useState(0);

  const accept = useCallback((s: Snapshot) => {
    if (!s.ok) {
      setError(s.error ?? "Noget gik galt.");
      return;
    }
    offset.current = s.now - Date.now();
    setSnap(s);
    setError(null);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/massage", { cache: "no-store" });
      accept((await res.json()) as Snapshot);
    } catch {
      setError("Ingen forbindelse. Prøver igen …");
    }
  }, [accept]);

  const post: Post = useCallback(
    async (body: object) => {
      setBusy(true);
      try {
        const res = await fetch("/api/massage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const s = (await res.json()) as Snapshot;
        if (!res.ok || !s.ok) {
          setError(s.error ?? "Noget gik galt.");
          return null;
        }
        accept(s);
        return s;
      } catch {
        setError("Ingen forbindelse.");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [accept],
  );

  const active = snap?.active ?? null;
  const isActive = !!active;

  // Ny udgave af appen på serveren? Genindlæs, så telefonen ikke kører gammel kode
  // (en app på hjemmeskærmen kan stå åben i dagevis). Alt gemmes på serveren, så intet går tabt —
  // undtagen et ønske, man er i gang med at skrive, så under Ønsker vises en knap i stedet.
  const firstBuild = useRef<string | null>(null);
  const [newVersion, setNewVersion] = useState(false);
  useEffect(() => {
    const b = snap?.build;
    if (!b) return;
    if (firstBuild.current === null) firstBuild.current = b;
    else if (b !== firstBuild.current) setNewVersion(true);
  }, [snap?.build]);
  useEffect(() => {
    if (newVersion && tab !== "onsker" && !isActive) window.location.reload(); // ikke midt i en massage (stemmen skal låses op igen)
  }, [newVersion, tab, isActive]);
  const voice = useVoice(!!snap?.tts);

  // Massagen er slut (også hvis serveren selv afsluttede den): sig det højt.
  const lastActive = useRef<string | null>(null);
  useEffect(() => {
    if (active) lastActive.current = active.id;
    else if (lastActive.current && snap?.sessions.some((x) => x.id === lastActive.current)) {
      lastActive.current = null;
      voice.beep(880, 300, 0.25);
      voice.speak(FINISH_CUE);
    } else lastActive.current = null;
  }, [active, snap, voice]);

  // Hent løbende, så begge telefoner viser det samme. Oftere, mens en massage kører.
  useEffect(() => {
    load();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, isActive ? 2000 : 10000);
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load, isActive]);

  useEffect(() => {
    if (!isActive) return;
    const id = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(id);
  }, [isActive]);

  const now = Date.now() + offset.current;
  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "aften", label: "I aften", icon: "🌙" },
    { id: "onsker", label: "Ønsker", icon: "✨" },
    { id: "regnskab", label: "Regnskab", icon: "⚖️" },
    ...(snap?.me.person === "owner" ? [{ id: "del" as Tab, label: "Del", icon: "💌" }] : []),
  ];

  return (
    <div className="ms-app">
      {!snap ? (
        error ? <p className="ms-error">{error}</p> : <p className="ms-sub">Tænder stearinlysene …</p>
      ) : (
        <div className="ms-gap">
          {!snap.configured && <p className="ms-error">Lageret er ikke koblet på endnu — intet bliver gemt.</p>}
          {error && <p className="ms-error">{error}</p>}
          {newVersion && (
            <button className="ms-pill ghost" onClick={() => window.location.reload()}>
              Ny udgave af appen — tryk for at opdatere
            </button>
          )}
          {tab === "aften" && (
            <Tonight
              snap={snap}
              now={now}
              busy={busy}
              post={(b) => {
                voice.enable(); // trykket på Start låser lyd og stemme op (kræves af iPhone)
                return post(b);
              }}
              goWish={() => setTab("onsker")}
            />
          )}
          {tab === "onsker" && <Wishes snap={snap} busy={busy} post={post} voice={voice} />}
          {tab === "regnskab" && <Score snap={snap} busy={busy} post={post} />}
          {tab === "del" && snap.me.person === "owner" && <Share snap={snap} busy={busy} post={post} />}
        </div>
      )}

      {snap && !active && (
        <nav className="ms-nav" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
              <span aria-hidden>{t.icon}</span>
              {t.label}
            </button>
          ))}
        </nav>
      )}

      {snap && active && <Running a={active} now={now} names={snap.names} busy={busy} post={post} load={load} voice={voice} />}
    </div>
  );
}

/* ---------- I aften: jer to, planen og start ---------- */

function Tonight({ snap, now, busy, post, goWish }: { snap: Snapshot; now: number; busy: boolean; post: Post; goWish: () => void }) {
  const { names, sessions, wishes, me } = snap;
  const today = copenhagenDate(now);
  const todays = receiverOn(today);
  const next = nextMassage(today);
  const [receiver, setReceiver] = useState<Person>(todays ?? next.receiver);
  const l = useMemo(() => ledger(sessions), [sessions]);
  const wish = wishes[receiver] ?? null;
  const { plan, extraSec } = buildPlan(wish, owed(l, receiver));
  const total = plan.reduce((s, p) => s + p.sec, 0);
  const giver = other(receiver);
  const states: Partial<Record<ZoneId, ZoneState>> = {};
  for (const p of plan) states[p.zone] = "planned";
  const debt = debtLine(l, names);

  const last = sessions[0];
  const [hideDone, setHideDone] = useState<string | null>(null);
  const showDone = last && hideDone !== last.id && now - Date.parse(last.startedAt) - last.sec * 1000 < 30 * 60_000;

  const tonight = todays === receiver;
  const when = tonight ? daDate(today) : next.receiver === receiver ? (next.daysAway === 1 ? "I morgen" : daDate(next.date)) : "Ekstra massage";

  return (
    <>
      {showDone && last && (
        <div className="ms-panel ms-done">
          <div>
            <strong>
              Dejligt! {minutes(last.sec)} til {names[last.receiver]}
            </strong>
            <span>
              {last.sec - last.plannedSec >= 60
                ? `${minutes(last.sec - last.plannedSec)} mere end planlagt — det tæller i regnskabet. `
                : last.plannedSec - last.sec >= 60
                  ? `${minutes(last.plannedSec - last.sec)} kortere end planlagt. `
                  : "Lige efter planen. "}
              {debt.text}.
            </span>
          </div>
          <button className="ms-iconbtn" onClick={() => setHideDone(last.id)} aria-label="Luk">
            ✕
          </button>
        </div>
      )}

      <header>
        <div className="ms-eyebrow">{when}</div>
        <h1 className="ms-title">
          {tonight ? "I aften: " : ""}
          {names[giver]} masserer <em>{names[receiver]}</em>
        </h1>
        <p className="ms-sub">
          {minutes(total)}
          {extraSec > 0 && ` · heraf ${minutes(extraSec)} som ${names[giver]} skylder`}
          {wish && ` · ${PRESSURE_ICON[wish.pressure]} ${pressureName(wish.pressure).toLowerCase()} tryk`}
        </p>
      </header>

      <div className="ms-stage">
        {(["owner", "partner"] as Person[]).map((p) => (
          <button key={p} className={`ms-person ${SEX[p]} ${receiver === p ? "on" : ""}`} onClick={() => setReceiver(p)} aria-pressed={receiver === p}>
            <Body sex={SEX[p]} states={receiver === p ? states : {}} dim={receiver !== p} />
            <span className="ms-person-label">
              <span className="ms-person-name">{names[p]}</span>
              <span className="ms-person-tag">{receiver === p ? "Masseres" : "Masserer"}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="ms-start-row">
        <button className="ms-start" disabled={busy} onClick={() => post({ kind: "start", receiver })}>
          Start
        </button>
        <div className="ms-start-text">
          <strong>
            {names[giver]} → {names[receiver]}
          </strong>
          <span>Tryk på en af jer for at bytte.</span>
        </div>
      </div>

      <div className="ms-chips">
        {plan.map((p, i) => (
          <span key={i} className="ms-chip">
            {zoneName(p.zone)}
            {p.set ? ` ${p.set}/2` : ""} <b>{(p.sec / 60).toLocaleString("da-DK", { maximumFractionDigits: 1 })}′</b>
          </span>
        ))}
      </div>

      {wish?.note && (
        <p className="ms-note">
          “{wish.note}” — {names[receiver]}
        </p>
      )}
      {!wish && (
        <p className="ms-sub">
          {names[receiver]} har ikke ønsket noget endnu, så standardplanen bruges.{" "}
          {receiver === me.person && (
            <button className="ms-textlink" onClick={goWish}>
              Skriv dit ønske
            </button>
          )}
        </p>
      )}

      <div className="ms-panel">
        <div className="ms-eyebrow">Regnskabet</div>
        <div className="ms-big">{debt.text}</div>
        <Tug l={l} names={names} />
      </div>
    </>
  );
}

/** Tovtrækning: knuden trækkes mod den, der har givet mest. */
function Tug({ l, names }: { l: Ledger; names: Record<Person, string> }) {
  const span = 60 * 60; // ±60 min fylder hele bredden
  const pos = 50 - (Math.max(-span, Math.min(span, l.diff)) / span) * 46; // 4–96 %, så knuden bliver på banen
  return (
    <div className="ms-tug">
      <div className="ms-tug-track">
        <div className="ms-tug-knot" style={{ left: `${pos}%` }} />
      </div>
      <div className="ms-tug-names">
        <span>
          {names.owner} har givet <b>{clock(l.gave.owner)}</b>
        </span>
        <span>
          {names.partner} <b>{clock(l.gave.partner)}</b>
        </span>
      </div>
    </div>
  );
}

/* ---------- Massagen, der kører (fuld skærm) ---------- */

function Running({ a, now, names, busy, post, load, voice }: { a: Active; now: number; names: Record<Person, string>; busy: boolean; post: Post; load: () => void; voice: Voice }) {
  const { sound, enable, disable, beep, speak } = voice;
  const [menu, setMenu] = useState(false);
  useWakeLock(true);

  const cur = a.plan[a.index];
  const el = Math.min(zoneElapsed(a, now), cur.sec);
  const left = cur.sec - el;
  const paused = a.pausedAt !== null;
  const last = a.index === a.plan.length - 1;
  const sides = sideAt(cur.zone, el, cur.sec);
  const capSec = stepMax(cur);
  const planTotal = a.plan.reduce((s, p) => s + p.sec, 0);
  const atTotalMax = planTotal + 60 > TOTAL_MAX_MIN * 60; // højst 45 min i alt
  const prep = prepLeft(a, now);
  const inPrep = prep > 0;

  // Tiden er gået: hent straks, så serveren går videre til næste sted (den gør det også selv).
  const asked = useRef<string | null>(null);
  const key = `${a.id}:${a.index}`;
  useEffect(() => {
    if (left > 0 || paused || asked.current === key) return;
    asked.current = key;
    load();
  }, [left, paused, key, load]);

  // Talt kommando + bip, når et nyt sted begynder ...
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (paused || announced.current === key) return;
    announced.current = key;
    if (zoneElapsed(a, now) > 8) return; // åbnet midt i: ingen kommando
    beep(660, 160, 0.25);
    speak(cue(cur, sides?.side ?? null, "start", a.index === 0));
    navigator.vibrate?.(200);
  }, [key, paused]);

  // "Start." når klar-tiden er gået, og stedet begynder.
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (inPrep || paused || started.current === key) return;
    started.current = key;
    if (zoneElapsed(a, now) > 5) return; // åbnet midt i
    beep(880, 220, 0.3);
    speak(START_CUE);
    navigator.vibrate?.(150);
  }, [key, inPrep, paused]);

  // ... og når det er tid til at skifte side.
  const switched = useRef<string | null>(null);
  const halfKey = `${key}:${sides?.side ?? ""}`;
  useEffect(() => {
    if (sides?.side !== "venstre" || paused || switched.current === halfKey) return;
    switched.current = halfKey;
    if (sides.switchIn < cur.sec / 2 - 8) return; // åbnet midt i
    beep(740, 160, 0.25);
    speak(cue(cur, "venstre", "switch"));
    navigator.vibrate?.(250);
  }, [halfKey]);

  // Lås siden bagved, mens timeren er åben.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const act = (action: Action) => {
    if (!sound) enable();
    post({ kind: "action", action, rev: a.rev });
  };

  // Status pr. sted. Skuldrene kan stå to gange i planen (2 sæt): "i gang" vinder over "planlagt" over "færdig".
  const rank: Record<ZoneState, number> = { off: 0, done: 1, planned: 2, selected: 2, current: 3 };
  const states: Partial<Record<ZoneId, ZoneState>> = {};
  a.plan.forEach((p, i) => {
    const st: ZoneState = i < a.index ? "done" : i === a.index ? "current" : "planned";
    if (!states[p.zone] || rank[st] > rank[states[p.zone]!]) states[p.zone] = st;
  });

  const R = 54;
  const C = 2 * Math.PI * R;
  const frac = inPrep ? (PREP_SEC - prep) / PREP_SEC : Math.min(1, el / cur.sec);

  return (
    <div className={`ms-run ${SEX[a.receiver]}`} role="dialog" aria-label="Massage i gang">
      <div className="ms-run-top">
        <button className="ms-iconbtn" onClick={() => setMenu((v) => !v)} aria-label="Flere valg">
          ⋯
        </button>
        <span className="ms-run-who">
          <b>
            {names[a.giver]} → {names[a.receiver]}
          </b>
          <small>
            {clock(totalElapsed(a, now))} gået · ca. {clock(remainingPlanned(a, now))} tilbage
          </small>
        </span>
        <button className={`ms-iconbtn ${sound ? "on" : ""}`} onClick={() => (sound ? disable() : enable(true))} aria-label={sound ? "Slå stemme og lyd fra" : "Slå stemme og lyd til"} aria-pressed={sound}>
          {sound ? "🔊" : "🔇"}
        </button>
      </div>

      {menu && (
        <div className="ms-run-menu" role="menu">
          <button className="ms-menu-item" disabled={busy} onClick={() => act("finish")}>
            ✓ Afslut og gem
          </button>
          <button className="ms-menu-item ms-menu-danger" disabled={busy} onClick={() => act("cancel")}>
            ✕ Annullér uden at gemme
          </button>
          <button className="ms-menu-item" onClick={() => setMenu(false)}>
            Luk
          </button>
        </div>
      )}

      <div className="ms-run-head">
        <div className="ms-run-headtext">
          <div className="ms-eyebrow">
            {a.index + 1} af {a.plan.length}
            {inPrep ? " · gør klar" : ""}
            {paused ? " · pause" : ""}
          </div>
          <div className="ms-run-zone">{zoneName(cur.zone)}</div>
          {cur.set && <div className="ms-set">Omgang {cur.set} af 2</div>}
          <div className="ms-dots" aria-hidden>
            {a.plan.map((p, i) => (
              <i key={i} className={i < a.index ? "done" : i === a.index ? "cur" : ""} />
            ))}
          </div>
        </div>
        <div className={`ms-ring ${inPrep ? "prep" : ""}`}>
          <svg viewBox="0 0 128 128">
            <circle className="bg" cx="64" cy="64" r={R} />
            <circle className="fg" cx="64" cy="64" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
          </svg>
          <div className="ms-ring-in">
            <div className="ms-ring-time">{inPrep ? clock(prep) : clock(left)}</div>
            <div className="ms-ring-cap">{inPrep ? "olie på" : `af ${clock(cur.sec)}`}</div>
          </div>
        </div>
      </div>

      {sides && (
        <div className={`ms-sides ${sides.side}`} aria-live="polite">
          <span className={sides.side === "venstre" ? "on" : "done"}>{sides.side === "venstre" ? "◀ Venstre side" : "Venstre side"}</span>
          <span className={sides.side === "hoejre" ? "on" : "done"}>{sides.side === "hoejre" ? "Højre side ▶" : "Højre side ✓"}</span>
          <small>{sides.side === "hoejre" ? `Skift til venstre om ${clock(sides.switchIn)}` : `Nu venstre side · ${clock(sides.switchIn)} tilbage`}</small>
        </div>
      )}

      <div className="ms-run-stage">
        <Body sex={SEX[a.receiver]} states={states} side={sides?.side ?? null} />
      </div>

      <p className="ms-tip">
        {inPrep && <b className="ms-prep">Gør klar — kom olie på. Starter om {prep} s. </b>}
        {ZONES.find((z) => z.id === cur.zone)?.tip}
      </p>
      {(a.note || a.pressure !== "mellem") && (
        <p className="ms-wishline">
          {PRESSURE_ICON[a.pressure]} {pressureName(a.pressure)} tryk{a.note ? ` · “${a.note}”` : ""}
        </p>
      )}

      <div className="ms-controls">
        <button className="ms-ctl" disabled={busy || cur.sec <= 60} onClick={() => act("shorten")} aria-label="Et minut mindre">
          −1′
        </button>
        {inPrep && !paused ? (
          <button className="ms-ctl ms-ctl-main ms-ctl-go" disabled={busy} onClick={() => act("skipPrep")} aria-label="Start nu">
            ▶
          </button>
        ) : (
          <button className="ms-ctl ms-ctl-main" disabled={busy} onClick={() => act(paused ? "resume" : "pause")} aria-label={paused ? "Fortsæt" : "Pause"}>
            {paused ? "▶" : "❚❚"}
          </button>
        )}
        <button className="ms-ctl" disabled={busy || cur.sec >= capSec || atTotalMax} onClick={() => act("extend")} aria-label="Et minut mere">
          +1′
        </button>
      </div>

      <button className="ms-next" disabled={busy} onClick={() => act("next")}>
        {last ? "Færdig ✓" : `Videre nu: ${zoneName(a.plan[a.index + 1].zone).toLowerCase()}${a.plan[a.index + 1].set === 2 ? " (omgang 2)" : ""} →`}
      </button>
    </div>
  );
}

/* ---------- Ønsker ---------- */

function Wishes({ snap, busy, post, voice }: { snap: Snapshot; busy: boolean; post: Post; voice: Voice }) {
  const { me, names, wishes } = snap;
  const mine = wishes[me.person];
  const [draft, setDraft] = useState<Wish>(() => mine ?? defaultWish());
  const [saved, setSaved] = useState(false);
  const partner = other(me.person);
  const theirs = wishes[partner];

  const has = (z: ZoneId) => draft.zones.some((x) => x.zone === z);
  const change = (fn: (d: Wish) => Wish) => {
    setSaved(false);
    setDraft(fn);
  };
  const toggle = (z: ZoneId) =>
    change((d) => {
      if (d.zones.some((x) => x.zone === z)) return d.zones.length === 1 ? d : { ...d, zones: d.zones.filter((x) => x.zone !== z) };
      const free = TOTAL_MAX_MIN - wishMinutes(d);
      if (free < MIN_ZONE_MIN) return d; // 45 min er fyldt
      const zones = [...d.zones, { zone: z, min: Math.min(ZONES.find((x) => x.id === z)!.min, free) }];
      return { ...d, zones: ZONES.filter((x) => zones.some((y) => y.zone === x.id)).map((x) => zones.find((y) => y.zone === x.id)!) };
    });
  const setMin = (z: ZoneId, min: number) =>
    change((d) => {
      const others = wishMinutes(d) - (d.zones.find((x) => x.zone === z)?.min ?? 0);
      const v = Math.max(MIN_ZONE_MIN, Math.min(min, zoneMax(z), TOTAL_MAX_MIN - others));
      return { ...d, zones: d.zones.map((x) => (x.zone === z ? { ...x, min: v } : x)) };
    });

  const states: Partial<Record<ZoneId, ZoneState>> = {};
  for (const z of draft.zones) states[z.zone] = "selected";
  const theirStates: Partial<Record<ZoneId, ZoneState>> = {};
  for (const z of theirs?.zones ?? []) theirStates[z.zone] = "selected";

  return (
    <>
      <header>
        <div className="ms-eyebrow">Dit ønske</div>
        <h1 className="ms-title">
          Næste gang vil jeg have <em>{wishMinutes(draft)} min</em>
        </h1>
        <p className="ms-sub">
          Tryk på kroppen for at vælge steder, og træk i skyderne. Højst {TOTAL_MAX_MIN} min i alt og 15 min pr. sted — over {SPLIT_MIN} min deles stedet i 2 omgange. {names[partner]} ser det, når massagen starter.
        </p>
        {wishMinutes(draft) >= TOTAL_MAX_MIN && <p className="ms-full">De {TOTAL_MAX_MIN} min er brugt. Træk lidt fra et sted for at give mere til et andet.</p>}
      </header>

      <div className="ms-wish">
        <Body sex={SEX[me.person]} states={states} onZone={toggle} />
        <div className="ms-sliders">
          {ZONES.map((z) => {
            const on = has(z.id);
            const min = draft.zones.find((x) => x.zone === z.id)?.min ?? z.min;
            // Skyderen kan højst gå til 15 min — og ikke længere, end der er plads til inden for 45 min.
            // Fast skala 1–15 på alle skydere, så de andre aldrig flytter sig.
            // "limit" er, hvor langt denne skyder kan nå, før de 45 min er brugt (resten vises gråt).
            const max = zoneMax(z.id);
            const limit = Math.max(min, Math.min(max, min + TOTAL_MAX_MIN - wishMinutes(draft)));
            const v = Math.min(min, max);
            const pct = (n: number) => `${((n - MIN_ZONE_MIN) / (max - MIN_ZONE_MIN)) * 100}%`;
            return (
              <div key={z.id} className="ms-slider">
                <div className="ms-slider-head">
                  <button className="ms-toggle" aria-pressed={on} onClick={() => toggle(z.id)}>
                    <i>{on ? "✓" : ""}</i>
                    {z.name}
                  </button>
                  {on && (
                    <span className="ms-slider-val">
                      {min} min{min > SPLIT_MIN ? ` · 2 omgange à ${(min / 2).toLocaleString("da-DK")}` : ""}
                    </span>
                  )}
                </div>
                {on && (
                  <input
                    type="range"
                    className="ms-range"
                    min={MIN_ZONE_MIN}
                    max={max}
                    value={v}
                    style={{ "--p": pct(v), "--l": pct(limit) } as CSSProperties}
                    onChange={(e) => setMin(z.id, Number(e.currentTarget.value))}
                    aria-label={`Minutter på ${z.name}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <span className="ms-label">Tryk</span>
        <div className="ms-seg">
          {PRESSURES.map((p) => (
            <button key={p.id} aria-pressed={draft.pressure === p.id} onClick={() => change((d) => ({ ...d, pressure: p.id }))}>
              <span aria-hidden>{PRESSURE_ICON[p.id]}</span>
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <label>
        <span className="ms-label">Og så … (olie, musik, særlige steder)</span>
        <textarea rows={2} maxLength={300} value={draft.note} placeholder="Fx ekstra tid på højre skulder" onChange={(e) => change((d) => ({ ...d, note: e.currentTarget.value }))} />
      </label>

      <button
        className="ms-pill"
        disabled={busy}
        onClick={async () => {
          if (await post({ kind: "wish", wish: draft })) setSaved(true);
        }}
      >
        {saved ? "Gemt ✓" : "Gem mit ønske"}
      </button>

      <div className="ms-panel">
        <div className="ms-eyebrow">{names[partner]}s ønske</div>
        {theirs ? (
          <div className="ms-their">
            <Body sex={SEX[partner]} states={theirStates} />
            <div>
              <div className="ms-big">{wishMinutes(theirs)} min</div>
              <p className="ms-sub">
                {PRESSURE_ICON[theirs.pressure]} {pressureName(theirs.pressure)} tryk
                {theirs.updatedAt && ` · ${new Date(theirs.updatedAt).toLocaleDateString("da-DK", { day: "numeric", month: "short" })}`}
              </p>
              <p className="ms-sub">{theirs.zones.map((z) => `${zoneName(z.zone)} ${z.min}′`).join(" · ")}</p>
              {theirs.note && <p className="ms-note">“{theirs.note}”</p>}
            </div>
          </div>
        ) : (
          <p className="ms-sub">Intet ønske endnu — standardplanen bruges.</p>
        )}
      </div>

      <VoicePicker voice={voice} tts={!!snap.tts} owner={me.person === "owner"} />
    </>
  );
}

/** Valg af stemme på denne telefon (gemmes på telefonen). */
function VoicePicker({ voice, tts, owner }: { voice: Voice; tts: boolean; owner: boolean }) {
  const sample = "Skift til venstre fod i halvandet minut.";
  return (
    <div className="ms-panel">
      <div className="ms-eyebrow">Stemme på denne telefon</div>
      <p className="ms-sub">Den telefon, der starter massagen, siger kommandoerne højt. Tryk ▶ for at høre en prøve.</p>
      {voice.options.length === 0 && <p className="ms-sub">Telefonen har ingen dansk stemme — der bippes i stedet.</p>}
      <ul className="ms-voices">
        {voice.options.map((o) => (
          <li key={o.id}>
            <button className="ms-voice" aria-pressed={voice.choice === o.id} onClick={() => voice.choose(o.id)}>
              <i aria-hidden>{voice.choice === o.id ? "✓" : ""}</i>
              <span>
                <b>{o.label}</b>
                <small>{o.hint}</small>
              </span>
            </button>
            <button className="ms-iconbtn" onClick={() => voice.test(o.id, sample)} aria-label={`Prøv ${o.label}`}>
              ▶
            </button>
          </li>
        ))}
      </ul>
      {!tts && (
        <p className="ms-sub">
          iPhone lader ikke hjemmesider bruge de forbedrede stemmer, man selv har hentet — kun standardstemmen.
          {owner ? " En naturlig stemme kræver Microsofts stemmer (Christel og Jeppe) — se README." : " Bed Daniel slå de naturlige stemmer til."}
        </p>
      )}
    </div>
  );
}

/* ---------- Regnskab ---------- */

function Score({ snap, busy, post }: { snap: Snapshot; busy: boolean; post: Post }) {
  const { names, sessions } = snap;
  const l = ledger(sessions);
  const debt = debtLine(l, names);
  const [confirm, setConfirm] = useState<string | null>(null);

  return (
    <>
      <header>
        <div className="ms-eyebrow">Regnskabet</div>
        <h1 className="ms-title">
          {debt.debtor ? (
            <>
              {names[debt.debtor]} skylder <em>{debt.min} min</em>
            </>
          ) : (
            <>
              I står <em>lige</em>
            </>
          )}
        </h1>
        <p className="ms-sub">{debt.sub}</p>
      </header>

      <div className="ms-panel">
        <Tug l={l} names={names} />
        <div className="ms-stats">
          {(["owner", "partner"] as Person[]).map((p) => (
            <div key={p} className={`ms-stat ${SEX[p]}`}>
              <b>{l.count[p]}</b>
              <span>
                massage{l.count[p] === 1 ? "" : "r"} givet af {names[p]}
                {l.count[p] > 0 && ` · ⌀ ${minutes(l.gave[p] / l.count[p])}`}
              </span>
            </div>
          ))}
        </div>
      </div>

      {sessions.length > 0 && (
        <div className="ms-panel">
          <h2>Hvor på kroppen</h2>
          <p className="ms-sub">Jo mere guld, jo mere tid har stedet fået.</p>
          <div className="ms-heat">
            {(["owner", "partner"] as Person[]).map((p) => {
              const t = zoneTotals(sessions, p);
              const max = Math.max(1, ...Object.values(t));
              const heat: Partial<Record<ZoneId, number>> = {};
              for (const z of ZONES) heat[z.id] = t[z.id] / max;
              const top = ZONES.filter((z) => t[z.id] > 0)
                .sort((a, b) => t[b.id] - t[a.id])
                .slice(0, 3);
              return (
                <div key={p}>
                  <Body sex={SEX[p]} heat={heat} />
                  <div className="ms-person-name">{names[p]}</div>
                  <div className="ms-heat-top">{top.length ? top.map((z) => `${z.name} ${Math.round(t[z.id] / 60)}′`).join(" · ") : "Ingen endnu"}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="ms-panel">
        <h2>Tidligere</h2>
        {sessions.length === 0 && <p className="ms-sub">Ingen massager endnu. Første tirsdag venter.</p>}
        <ul className="ms-timeline">
          {sessions.map((s) => (
            <li key={s.id} className={SEX[s.giver]}>
              <div className="ms-tl-head">
                <strong>{daDate(s.date, { weekday: "long", day: "numeric", month: "short" })}</strong>
                <span>
                  {minutes(s.sec)}
                  {Math.abs(s.sec - s.plannedSec) >= 60 && (
                    <span className={s.sec > s.plannedSec ? "ms-plus" : "ms-minus"}>
                      {" "}
                      {s.sec > s.plannedSec ? "+" : "−"}
                      {Math.round(Math.abs(s.sec - s.plannedSec) / 60)}
                    </span>
                  )}
                </span>
              </div>
              <div className="ms-tl-zones">
                {names[s.giver]} → {names[s.receiver]} ·{" "}
                {mergeZones(s.zones)
                  .map((z) => `${zoneName(z.zone)} ${Math.round(z.sec / 60)}′`)
                  .join(" · ")}
              </div>
              {confirm === s.id ? (
                <button className="ms-quiet ms-quiet-danger" disabled={busy} onClick={() => post({ kind: "delete", id: s.id })}>
                  Ja, slet den
                </button>
              ) : (
                <button className="ms-quiet" onClick={() => setConfirm(s.id)}>
                  Slet
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/* ---------- Del med Sofie (kun Daniel) ---------- */

function Share({ snap, busy, post }: { snap: Snapshot; busy: boolean; post: Post }) {
  const p = snap.partner;
  const [name, setName] = useState(snap.names.partner);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const make = async () => {
    const s = await post({ kind: "link", name });
    if (s?.link) {
      setLink(s.link);
      setCopied(false);
    }
  };

  return (
    <>
      <header>
        <div className="ms-eyebrow">Del</div>
        <h1 className="ms-title">
          Inviter <em>{snap.names.partner}</em>
        </h1>
        <p className="ms-sub">
          Med linket kommer {snap.names.partner} direkte ind i massage-appen på sin egen telefon — intet andet i dispos. I ser det samme, og hun kan skrive ønsker og styre timeren. Føj siden til hjemmeskærmen, så åbner den som en app.
        </p>
      </header>

      {p?.linked && !link && (
        <p className="ms-ok">
          ✓ {snap.names.partner} har adgang
          {p.lastSeen && ` · sidst set ${new Date(p.lastSeen).toLocaleString("da-DK", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}
        </p>
      )}

      {link && (
        <div className="ms-panel ms-gap">
          <strong>Send dette link til {snap.names.partner}</strong>
          <div className="ms-link-box">{link}</div>
          <div className="ms-row">
            {typeof navigator !== "undefined" && "share" in navigator && (
              <button className="ms-pill" onClick={() => navigator.share({ title: "Massage", text: "Vores massage-app 💆", url: link }).catch(() => {})}>
                Del link
              </button>
            )}
            <button
              className="ms-pill ghost"
              onClick={() =>
                navigator.clipboard
                  ?.writeText(link)
                  .then(() => setCopied(true))
                  .catch(() => {})
              }
            >
              {copied ? "Kopieret ✓" : "Kopiér"}
            </button>
          </div>
          <p className="ms-sub">Linket vises kun nu. Laver du et nyt, holder det gamle op med at virke.</p>
        </div>
      )}

      {!p?.linked && (
        <label>
          <span className="ms-label">Navn</span>
          <input type="text" className="ms-input" value={name} maxLength={40} onChange={(e) => setName(e.currentTarget.value)} />
        </label>
      )}

      <div className="ms-row">
        <button className="ms-pill" disabled={busy} onClick={make}>
          {p?.linked ? "Lav nyt link" : `Lav link til ${name || "Sofie"}`}
        </button>
        {p?.linked && (
          <button
            className="ms-pill ghost"
            disabled={busy}
            onClick={async () => {
              await post({ kind: "unlink" });
              setLink(null);
            }}
          >
            Fjern adgang
          </button>
        )}
      </div>
    </>
  );
}
