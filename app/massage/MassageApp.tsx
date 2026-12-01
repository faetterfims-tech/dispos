"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildPlan,
  clock,
  copenhagenDate,
  defaultWish,
  ledger,
  MAX_ZONE_MIN,
  MIN_ZONE_MIN,
  minutes,
  nextMassage,
  other,
  owed,
  PRESSURES,
  receiverOn,
  remainingPlanned,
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
import { useBeeper, useWakeLock } from "../traening/device";
import Body, { type ZoneState } from "./Body";
import type { Sex } from "./body-geometry";

interface Snapshot {
  ok: boolean;
  configured: boolean;
  now: number;
  me: { person: Person; name: string };
  names: Record<Person, string>;
  partner: { exists: boolean; linked: boolean; lastSeen: string | null } | null;
  active: Active | null;
  sessions: Session[];
  wishes: Partial<Record<Person, Wish>>;
  link?: string;
  error?: string;
}

type Tab = "massage" | "onsker" | "regnskab" | "del";

const SEX: Record<Person, Sex> = { owner: "m", partner: "f" };

/** "tirsdag 2. dec." ud fra YYYY-MM-DD */
const daDate = (date: string, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "short" }) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("da-DK", { ...opts, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
};

const pressureName = (p: Wish["pressure"]) => PRESSURES.find((x) => x.id === p)?.name ?? p;

function debtLine(l: Ledger, names: Record<Person, string>): { text: string; sub: string; debtor: Person | null } {
  const m = Math.round(Math.abs(l.diff) / 60);
  if (m === 0) return { text: "I står lige 🤝", sub: "Ingen skylder noget lige nu.", debtor: null };
  const debtor: Person = l.diff > 0 ? "partner" : "owner";
  return {
    text: `${names[debtor]} skylder ${names[other(debtor)]} ${m} min`,
    sub: `Lægges automatisk oven i næste gang ${names[debtor]} masserer.`,
    debtor,
  };
}

export default function MassageApp() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("massage");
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

  const post = useCallback(
    async (body: object): Promise<Snapshot | null> => {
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

  // Uret tikker lokalt mellem hentningerne.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(id);
  }, [active]);

  if (!snap) {
    return error ? <p className="notice error">{error}</p> : <p className="muted">Henter …</p>;
  }

  const now = Date.now() + offset.current;
  const { me, names } = snap;
  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "massage", label: "Massage", icon: "💆" },
    { id: "onsker", label: "Ønsker", icon: "📝" },
    { id: "regnskab", label: "Regnskab", icon: "⚖️" },
    ...(me.person === "owner" ? [{ id: "del" as Tab, label: "Del", icon: "🔗" }] : []),
  ];

  return (
    <div className="stack">
      {!snap.configured && <p className="notice">Lageret er ikke koblet på endnu — intet bliver gemt.</p>}
      {error && <p className="notice error">{error}</p>}

      {active ? (
        <Running a={active} now={now} names={names} busy={busy} post={post} />
      ) : (
        <>
          <div className="tr-tabs" role="tablist" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
            {tabs.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                <span aria-hidden>{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>
          {tab === "massage" && <Home snap={snap} now={now} busy={busy} post={post} goWish={() => setTab("onsker")} />}
          {tab === "onsker" && <Wishes snap={snap} busy={busy} post={post} />}
          {tab === "regnskab" && <Score snap={snap} busy={busy} post={post} />}
          {tab === "del" && me.person === "owner" && <Share snap={snap} busy={busy} post={post} />}
        </>
      )}
    </div>
  );
}

type Post = (body: object) => Promise<Snapshot | null>;

/* ---------- Forsiden: næste massage + start ---------- */

function Home({ snap, now, busy, post, goWish }: { snap: Snapshot; now: number; busy: boolean; post: Post; goWish: () => void }) {
  const { names, sessions, wishes, me } = snap;
  const today = copenhagenDate(now);
  const todays = receiverOn(today);
  const next = nextMassage(today);
  const [receiver, setReceiver] = useState<Person>(todays ?? next.receiver);
  const l = useMemo(() => ledger(sessions), [sessions]);
  const owedSec = owed(l, receiver);
  const wish = wishes[receiver] ?? null;
  const { plan, extraSec } = buildPlan(wish, owedSec);
  const total = plan.reduce((s, p) => s + p.sec, 0);
  const giver = other(receiver);
  const states: Partial<Record<ZoneId, ZoneState>> = {};
  for (const p of plan) states[p.zone] = "planned";
  const debt = debtLine(l, names);

  // Kvittering lige efter en massage.
  const last = sessions[0];
  const [hideDone, setHideDone] = useState<string | null>(null);
  const showDone = last && hideDone !== last.id && now - Date.parse(last.startedAt) - last.sec * 1000 < 30 * 60_000;

  const when =
    todays === receiver ? "I dag" : next.receiver === receiver ? (next.daysAway === 1 ? "I morgen" : daDate(next.date)) : `Næste gang ${names[receiver]} masseres`;

  return (
    <>
      {showDone && last && (
        <div className="card mz-done-card">
          <div className="mz-done-emoji" aria-hidden>
            🎉
          </div>
          <div>
            <strong>
              {names[last.giver]} masserede {names[last.receiver]} i {minutes(last.sec)}
            </strong>
            <span className="muted">
              {last.sec - last.plannedSec >= 60
                ? `${minutes(last.sec - last.plannedSec)} mere end planlagt — det tæller i regnskabet.`
                : last.plannedSec - last.sec >= 60
                  ? `${minutes(last.plannedSec - last.sec)} kortere end planlagt.`
                  : "Lige efter planen."}{" "}
              {debt.text}.
            </span>
          </div>
          <button className="secondary small-btn" onClick={() => setHideDone(last.id)} aria-label="Luk">
            ✕
          </button>
        </div>
      )}

      <div className={`mz-hero ${receiver === "partner" ? "mz-hero-f" : "mz-hero-m"}`}>
        <div className="mz-hero-text">
          <div className="mz-hero-when">{when}</div>
          <div className="mz-hero-title">
            {names[giver]} masserer {names[receiver]}
          </div>
          <div className="mz-hero-meta">
            {minutes(total)}
            {extraSec > 0 && ` · heraf ${minutes(extraSec)} som ${names[giver]} skylder`}
            {wish && ` · ${pressureName(wish.pressure).toLowerCase()} tryk`}
          </div>
          {wish?.note && <div className="mz-hero-note">“{wish.note}”</div>}
          {!wish && (
            <div className="mz-hero-note">
              {names[receiver]} har ikke skrevet et ønske endnu — standardplanen bruges.
              {receiver === me.person && (
                <>
                  {" "}
                  <button className="mz-link" onClick={goWish}>
                    Skriv dit ønske
                  </button>
                </>
              )}
            </div>
          )}
          <ol className="mz-plan">
            {plan.map((p) => (
              <li key={p.zone}>
                <span>{zoneName(p.zone)}</span>
                <b>{Math.round(p.sec / 60)} min</b>
              </li>
            ))}
          </ol>
        </div>
        <Body sex={SEX[receiver]} states={states} className="mz-hero-body" />
      </div>

      <div className="tr-choice mz-who" role="group" aria-label="Hvem skal masseres?">
        {(["owner", "partner"] as Person[]).map((p) => (
          <button key={p} aria-pressed={receiver === p} onClick={() => setReceiver(p)}>
            {names[p]} masseres
          </button>
        ))}
      </div>

      <button className="save-btn mz-start" disabled={busy} onClick={() => post({ kind: "start", receiver })}>
        ▶ Start massagen
      </button>

      <div className="card mz-debt-mini">
        <strong>{debt.text}</strong>
        <span className="muted">
          Tirsdag masseres {names.owner}, torsdag {names.partner}. {debt.debtor ? debt.sub : ""}
        </span>
      </div>
    </>
  );
}

/* ---------- Massagen, der kører ---------- */

function Running({ a, now, names, busy, post }: { a: Active; now: number; names: Record<Person, string>; busy: boolean; post: Post }) {
  const { init, beep } = useBeeper();
  const [sound, setSound] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  useWakeLock(true);

  const cur = a.plan[a.index];
  const el = zoneElapsed(a, now);
  const left = cur.sec - el;
  const over = left < 0;
  const paused = a.pausedAt !== null;
  const last = a.index === a.plan.length - 1;

  // Bip og vibration, når tiden for en zone er gået. Kun én gang pr. zone.
  const beeped = useRef<string | null>(null);
  const key = `${a.id}:${a.index}`;
  useEffect(() => {
    if (beeped.current === key || left > 0 || paused) return;
    const fresh = left > -3; // åbnet midt i overtid: ingen bip
    beeped.current = key;
    if (!fresh) return;
    beep(880, 180);
    setTimeout(() => beep(1175, 260), 230);
    navigator.vibrate?.([200, 100, 200]);
  }, [key, left, paused, beep]);

  const act = (action: Action) => {
    init();
    setSound(true);
    post({ kind: "action", action, rev: a.rev });
  };

  const states: Partial<Record<ZoneId, ZoneState>> = {};
  a.plan.forEach((p, i) => (states[p.zone] = i < a.index ? "done" : i === a.index ? "current" : "planned"));

  return (
    <div className={`mz-run ${a.receiver === "partner" ? "mz-hero-f" : "mz-hero-m"}`}>
      <div className="mz-run-top">
        <span>
          {names[a.giver]} → {names[a.receiver]}
        </span>
        <span>
          {clock(totalElapsed(a, now))} · ca. {clock(remainingPlanned(a, now))} tilbage
        </span>
      </div>

      <div className="mz-run-main">
        <Body sex={SEX[a.receiver]} states={states} className="mz-run-body" />
        <div className="mz-run-info">
          <div className="mz-run-step">
            Zone {a.index + 1} af {a.plan.length}
          </div>
          <div className="mz-run-zone">{zoneName(cur.zone)}</div>
          <div className={`mz-run-clock ${over ? "over" : ""}`}>{over ? `+${clock(-left)}` : clock(left)}</div>
          <div className="mz-run-sub">{paused ? "Pause" : over ? "Ekstra tid — tæller i regnskabet" : `af ${minutes(cur.sec)}`}</div>
          <div className="mz-run-bar">
            <div style={{ width: `${Math.min(100, (el / cur.sec) * 100)}%` }} />
          </div>
        </div>
      </div>

      <p className="mz-run-tip">{ZONES.find((z) => z.id === cur.zone)?.tip}</p>
      {(a.note || a.pressure !== "mellem") && (
        <p className="mz-run-wish">
          {names[a.receiver]} ønsker {pressureName(a.pressure).toLowerCase()} tryk{a.note ? ` · “${a.note}”` : ""}
        </p>
      )}

      <div className="mz-run-buttons">
        <button className="mz-round" disabled={busy || cur.sec <= 60} onClick={() => act("shorten")} aria-label="Et minut mindre">
          −1
        </button>
        <button className="mz-round mz-round-big" disabled={busy} onClick={() => act(paused ? "resume" : "pause")}>
          {paused ? "▶" : "❚❚"}
        </button>
        <button className="mz-round" disabled={busy} onClick={() => act("extend")} aria-label="Et minut mere">
          +1
        </button>
      </div>

      <button className="mz-next" disabled={busy} onClick={() => act("next")}>
        {last ? "Færdig ✓" : `Næste: ${zoneName(a.plan[a.index + 1].zone)} →`}
      </button>

      <ol className="mz-run-list">
        {a.plan.map((p, i) => (
          <li key={p.zone} className={i < a.index ? "done" : i === a.index ? "cur" : ""}>
            <span>{i < a.index ? "✓" : i + 1}</span>
            {zoneName(p.zone)}
            <b>{i < a.index ? clock(a.done[i]?.sec ?? 0) : `${Math.round(p.sec / 60)} min`}</b>
          </li>
        ))}
      </ol>

      <div className="mz-run-foot">
        {!sound && (
          <button
            className="mz-ghost"
            onClick={() => {
              init();
              setSound(true);
              beep(660, 120, 0.2);
            }}
          >
            🔔 Slå lyd til
          </button>
        )}
        <button className="mz-ghost" disabled={busy} onClick={() => act("finish")}>
          Afslut og gem
        </button>
        {confirmCancel ? (
          <button className="mz-ghost mz-danger" disabled={busy} onClick={() => act("cancel")}>
            Ja, annullér uden at gemme
          </button>
        ) : (
          <button className="mz-ghost" onClick={() => setConfirmCancel(true)}>
            Annullér
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- Ønsker ---------- */

function Wishes({ snap, busy, post }: { snap: Snapshot; busy: boolean; post: Post }) {
  const { me, names, wishes } = snap;
  const mine = wishes[me.person];
  const [draft, setDraft] = useState<Wish>(() => mine ?? defaultWish());
  const [saved, setSaved] = useState(false);
  const theirs = wishes[other(me.person)];

  const has = (z: ZoneId) => draft.zones.some((x) => x.zone === z);
  const toggle = (z: ZoneId) => {
    setSaved(false);
    setDraft((d) => {
      if (d.zones.some((x) => x.zone === z)) {
        if (d.zones.length === 1) return d;
        return { ...d, zones: d.zones.filter((x) => x.zone !== z) };
      }
      const zones = [...d.zones, { zone: z, min: ZONES.find((x) => x.id === z)!.min }];
      return { ...d, zones: ZONES.filter((x) => zones.some((y) => y.zone === x.id)).map((x) => zones.find((y) => y.zone === x.id)!) };
    });
  };
  const step = (z: ZoneId, by: number) => {
    setSaved(false);
    setDraft((d) => ({ ...d, zones: d.zones.map((x) => (x.zone === z ? { ...x, min: Math.min(MAX_ZONE_MIN, Math.max(MIN_ZONE_MIN, x.min + by)) } : x)) }));
  };

  const states: Partial<Record<ZoneId, ZoneState>> = {};
  for (const z of draft.zones) states[z.zone] = "selected";

  return (
    <>
      <div className="card stack">
        <div>
          <h2>Dit ønske til næste massage</h2>
          <span className="muted">Tryk på kroppen eller listen for at vælge steder, og sæt tiden. {names[other(me.person)]} ser det, når massagen starter.</span>
        </div>
        <div className="mz-wish">
          <Body sex={SEX[me.person]} states={states} onZone={toggle} className="mz-wish-body" />
          <ul className="mz-wish-list">
            {ZONES.map((z) => {
              const on = has(z.id);
              const min = draft.zones.find((x) => x.zone === z.id)?.min ?? z.min;
              return (
                <li key={z.id} className={on ? "on" : ""}>
                  <button className="mz-check" aria-pressed={on} onClick={() => toggle(z.id)}>
                    <span aria-hidden>{on ? "✓" : ""}</span>
                    {z.name}
                  </button>
                  {on && (
                    <span className="mz-mini-stepper">
                      <button onClick={() => step(z.id, -1)} disabled={min <= MIN_ZONE_MIN} aria-label={`Mindre tid på ${z.name}`}>
                        −
                      </button>
                      <b>{min}</b>
                      <button onClick={() => step(z.id, 1)} disabled={min >= MAX_ZONE_MIN} aria-label={`Mere tid på ${z.name}`}>
                        +
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="mz-total">
          I alt <b>{wishMinutes(draft)} min</b>
        </div>
        <div>
          <span className="tr-field-label">Tryk</span>
          <div className="tr-choice">
            {PRESSURES.map((p) => (
              <button
                key={p.id}
                aria-pressed={draft.pressure === p.id}
                onClick={() => {
                  setSaved(false);
                  setDraft((d) => ({ ...d, pressure: p.id }));
                }}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          Andet (olie, musik, fokus …)
          <textarea
            rows={2}
            maxLength={300}
            value={draft.note}
            placeholder="Fx ekstra tid på højre skulder"
            onChange={(e) => {
              setSaved(false);
              setDraft((d) => ({ ...d, note: e.target.value }));
            }}
          />
        </label>
        <button
          className="save-btn"
          disabled={busy}
          onClick={async () => {
            if (await post({ kind: "wish", wish: draft })) setSaved(true);
          }}
        >
          {saved ? "Gemt ✓" : "Gem ønske"}
        </button>
      </div>

      <div className="card">
        <h2>{names[other(me.person)]}s ønske</h2>
        {theirs ? (
          <>
            <span className="muted">
              {wishMinutes(theirs)} min · {pressureName(theirs.pressure).toLowerCase()} tryk
              {theirs.updatedAt && ` · opdateret ${new Date(theirs.updatedAt).toLocaleDateString("da-DK", { day: "numeric", month: "short" })}`}
            </span>
            <p className="mz-their">{theirs.zones.map((z) => `${zoneName(z.zone)} ${z.min}`).join(" · ")}</p>
            {theirs.note && <p className="mz-their-note">“{theirs.note}”</p>}
          </>
        ) : (
          <span className="muted">Intet ønske endnu — standardplanen bruges.</span>
        )}
      </div>
    </>
  );
}

/* ---------- Regnskab og historik ---------- */

function Score({ snap, busy, post }: { snap: Snapshot; busy: boolean; post: Post }) {
  const { names, sessions } = snap;
  const l = ledger(sessions);
  const debt = debtLine(l, names);
  const [confirm, setConfirm] = useState<string | null>(null);
  const maxGave = Math.max(1, l.gave.owner, l.gave.partner);

  return (
    <>
      <div className={`card mz-debt ${debt.debtor ? "" : "even"}`}>
        <div className="mz-debt-title">{debt.text}</div>
        <span className="muted">{debt.sub}</span>
        <div className="mz-versus">
          {(["owner", "partner"] as Person[]).map((p) => (
            <div key={p} className={`mz-vs ${p === "partner" ? "f" : "m"}`}>
              <div className="mz-vs-name">{names[p]} har givet</div>
              <div className="mz-vs-time">{clock(l.gave[p])}</div>
              <div className="mz-vs-bar">
                <div style={{ width: `${(l.gave[p] / maxGave) * 100}%` }} />
              </div>
              <div className="small">
                {l.count[p]} massage{l.count[p] === 1 ? "" : "r"}
                {l.count[p] > 0 && ` · ⌀ ${minutes(l.gave[p] / l.count[p])}`}
              </div>
            </div>
          ))}
        </div>
      </div>

      {sessions.length > 0 && (
        <div className="card">
          <h2>Hvor på kroppen</h2>
          <div className="mz-zones-grid">
            {(["owner", "partner"] as Person[]).map((p) => {
              const t = zoneTotals(sessions, p);
              const max = Math.max(1, ...Object.values(t));
              return (
                <div key={p}>
                  <div className="small">{names[p]} har fået</div>
                  {ZONES.map((z) => (
                    <div key={z.id} className={`mz-zbar ${p === "partner" ? "f" : "m"}`}>
                      <span>{z.name}</span>
                      <div>
                        <i style={{ width: `${(t[z.id] / max) * 100}%` }} />
                      </div>
                      <b>{Math.round(t[z.id] / 60)}</b>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <span className="small">Minutter i alt pr. sted.</span>
        </div>
      )}

      <div className="card">
        <h2>Tidligere</h2>
        {sessions.length === 0 && <span className="muted">Ingen massager endnu.</span>}
        <ul className="mz-history">
          {sessions.map((s) => (
            <li key={s.id}>
              <div className="mz-history-head">
                <strong>{daDate(s.date)}</strong>
                <span>
                  {names[s.giver]} → {names[s.receiver]} · <b>{minutes(s.sec)}</b>
                  {Math.abs(s.sec - s.plannedSec) >= 60 && (
                    <span className={s.sec > s.plannedSec ? "mz-plus" : "mz-minus"}>
                      {" "}
                      ({s.sec > s.plannedSec ? "+" : "−"}
                      {minutes(Math.abs(s.sec - s.plannedSec))})
                    </span>
                  )}
                </span>
              </div>
              <div className="small">
                {s.zones
                  .filter((z) => z.sec > 0)
                  .map((z) => `${zoneName(z.zone)} ${Math.round(z.sec / 60)}`)
                  .join(" · ")}
              </div>
              {confirm === s.id ? (
                <button className="mz-ghost mz-danger" disabled={busy} onClick={() => post({ kind: "delete", id: s.id })}>
                  Ja, slet
                </button>
              ) : (
                <button className="mz-ghost" onClick={() => setConfirm(s.id)}>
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
    <div className="card stack">
      <div>
        <h2>Del med {snap.names.partner}</h2>
        <span className="muted">
          {snap.names.partner} åbner linket på sin telefon og kommer direkte ind i massage-appen — intet andet i dispos. I ser præcis det samme, og hun kan skrive sine ønsker og starte timeren derfra. Føj siden til hjemmeskærmen, så åbner den som en app.
        </span>
      </div>

      {p?.linked && !link && (
        <p className="notice good">
          ✓ {snap.names.partner} har adgang
          {p.lastSeen && ` · sidst set ${new Date(p.lastSeen).toLocaleString("da-DK", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}
        </p>
      )}

      {link && (
        <div className="card tr-invite-fresh stack">
          <strong>Send dette link til {snap.names.partner}</strong>
          <div className="tr-invite-link">{link}</div>
          <div className="controls">
            {typeof navigator !== "undefined" && "share" in navigator && (
              <button onClick={() => navigator.share({ title: "Massage", text: "Vores massage-app 💆", url: link }).catch(() => {})}>Del link</button>
            )}
            <button
              className="secondary"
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
          <span className="small">Linket vises kun nu. Laver du et nyt, holder det gamle op med at virke.</span>
        </div>
      )}

      {!p?.linked && (
        <label className="field">
          Navn
          <input type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="mz-input" />
        </label>
      )}

      <div className="controls">
        <button disabled={busy} onClick={make}>
          {p?.linked ? "Lav nyt link" : `Lav link til ${name || "Sofie"}`}
        </button>
        {p?.linked && (
          <button
            className="secondary"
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
    </div>
  );
}
