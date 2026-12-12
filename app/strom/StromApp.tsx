"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DaySummary, PriceSlot, Settings } from "@/lib/strom/types";
import { DualBars, PriceChart, Comparison, levelOf, type Col, type Level } from "./charts";
import { fmt3, fmtKr, fmtKwh, fmtPrice, monthName, MONTHS, MONTHS_SHORT, weekdayDate } from "./format";
type Tab = "priser" | "forbrug" | "indstillinger";
type Range = "dag" | "maaned" | "aar" | "aarraekke";

interface Overview {
  configured: { eloverblik: boolean };
  meta: {
    points: { id: string; type: string; address: string; gridOperator: string | null }[];
    lastSync: string | null;
    lastMeterDay: string | null;
    lastError: string | null;
    backTo: string | null;
    backDone: boolean;
    area: string;
  };
  settings: Settings;
  subscriptionsMonthly: number;
  subscriptions: { name: string; price: number; periodType: string | null }[];
  tariffs: { fetchedAt: string | null; history: string; current: { name: string; min: number; max: number; tax: boolean }[]; elafgift: number | null };
  summary: Record<string, DaySummary>;
}

interface PricesResp {
  area: string;
  hasTariffs: boolean;
  days: { date: string; est: boolean; slots: PriceSlot[] }[];
  now: number;
}

interface DayResp {
  date: string;
  res: number;
  est: boolean;
  hasExport?: boolean;
  rows: { t: number; k: number | null; p: number | null; c: number | null; x: number | null; sp: number | null }[];
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !(body && typeof body === "object" && "log" in body)) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body as T;
}

const todayStr = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" });
const addDays = (d: string, n: number) => {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
};
const daysInMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const prevMonth = (ym: string, n = 1) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 - n, 1));
  return d.toISOString().slice(0, 7);
};

interface Agg {
  kwh: number;
  cost: number;
  exp: number;
  rev: number;
  est: boolean;
  missing: number;
  days: number;
}
const emptyAgg = (): Agg => ({ kwh: 0, cost: 0, exp: 0, rev: 0, est: false, missing: 0, days: 0 });
function addTo(a: Agg, s: DaySummary) {
  a.kwh += s[0];
  a.cost += s[1];
  a.exp += s[2];
  a.rev += s[3];
  a.est ||= s[4] === 1;
  a.missing += s[5];
  a.days++;
}

export default function StromApp() {
  // Husk sidst valgte fane og periode.
  const [tab, setTab] = useState<Tab>("forbrug");
  const [range, setRange] = useState<Range>("maaned");
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem("strom-view") || "{}");
      if (v.tab) setTab(v.tab);
      if (v.range) setRange(v.range);
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("strom-view", JSON.stringify({ tab, range }));
    } catch {}
  }, [tab, range]);
  const [ov, setOv] = useState<Overview | null>(null);
  const [prices, setPrices] = useState<PricesResp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const syncRun = useRef(false);

  const loadOverview = useCallback(async () => {
    try {
      setOv(await getJson<Overview>("/api/strom/data?view=overview"));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const loadPrices = useCallback(async () => {
    try {
      setPrices(await getJson<PricesResp>("/api/strom/data?view=prices"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  /** Kører indsamlingen igen og igen, til historikken er hentet (højst 40 runder). */
  const runSync = useCallback(
    async (opts: { force?: boolean; query?: string } = {}) => {
      if (syncRun.current) return;
      syncRun.current = true;
      try {
        for (let i = 0; i < 40; i++) {
          setSyncing(i === 0 ? "Henter nye data …" : "Henter historik fra Eloverblik …");
          const r = await getJson<{ ok: boolean; done: boolean; backTo: string | null; error?: string }>(`/api/strom/sync${i === 0 && opts.query ? `?${opts.query}` : ""}`, { method: "POST" });
          await loadOverview();
          if (!r.ok) {
            setError(r.error ?? "Indsamlingen fejlede.");
            break;
          }
          if (r.backTo) setSyncing(`Henter historik … nået til ${r.backTo}`);
          if (r.done) break;
        }
        await loadPrices();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSyncing(null);
        syncRun.current = false;
      }
    },
    [loadOverview, loadPrices],
  );

  useEffect(() => {
    loadOverview();
    loadPrices();
  }, [loadOverview, loadPrices]);

  // Hent nyt i baggrunden, hvis det er længe siden, eller historikken ikke er færdig.
  useEffect(() => {
    if (!ov || !ov.configured.eloverblik) return;
    const age = ov.meta.lastSync ? Date.now() - Date.parse(ov.meta.lastSync) : Infinity;
    if (age > 3 * 3600_000 || !ov.meta.backDone) runSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ov === null]);

  // Priserne: opdater hvert 5. minut (og fanger morgendagens priser efter kl. 13).
  useEffect(() => {
    const id = setInterval(loadPrices, 5 * 60_000);
    const onVis = () => document.visibilityState === "visible" && loadPrices();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [loadPrices]);

  const address = ov?.meta.points.find((p) => p.type === "E17")?.address;

  return (
    <div className="st-app">
      <header className="st-head">
        <h1 className="st-title">{tab === "priser" ? "Priser" : tab === "forbrug" ? "Forbrug" : "Indstillinger"}</h1>
      </header>

      {syncing && <p className="st-banner">{syncing}</p>}
      {error && <p className="st-banner st-error">{error}</p>}

      {tab === "priser" && <PricesTab prices={prices} />}
      {tab === "forbrug" &&
        (ov ? (
          <ConsumptionTab ov={ov} range={range} setRange={setRange} day={day} setDay={setDay} />
        ) : (
          <p className="st-muted">Henter …</p>
        ))}
      {tab === "indstillinger" && ov && <SettingsTab ov={ov} onSaved={loadOverview} runSync={runSync} busy={!!syncing} />}

      <nav className="st-nav" role="tablist">
        {(
          [
            ["priser", "Priser", <path key="p" d="M3 17l4.5-5 3.5 3 4-6 3 3.5L21 9" />],
            ["forbrug", "Forbrug", <path key="f" d="M5 20V13M10 20V6M15 20v-9M20 20v-5M3 20h18" />],
            ["indstillinger", "Indstillinger", <path key="i" d="M4 7h10M18 7h2M4 17h3M11 17h9M14 4.5v5M7 14.5v5" />],
          ] as [Tab, string, any][]
        ).map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            <svg viewBox="0 0 24 24" aria-hidden>{icon}</svg>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/* ───────────── Priser ───────────── */

/** Salgspris for en time: spot − tariffer for salg − elselskabets gebyr (uden moms). */
function sellOfHour(slots: PriceSlot[], t: number): number | null {
  const vs = slots
    .filter((x) => x.t >= t && x.t < t + 3600_000)
    .map((x) => x.sell ?? (x.spot == null ? null : x.spot - (x.sellTariff ?? 0)))
    .filter((v): v is number => v != null);
  return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
}

function hourly(slots: PriceSlot[]) {
  const out: { t: number; total: number | null; spot: number | null; tariff: number; tax: number }[] = [];
  for (let i = 0; i < slots.length; i += 4) {
    const part = slots.slice(i, i + 4);
    const vals = part.map((s) => s.total).filter((v): v is number => v != null);
    const sp = part.map((s) => s.spot).filter((v): v is number => v != null);
    out.push({
      t: part[0].t,
      total: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null,
      spot: sp.length ? sp.reduce((a, b) => a + b, 0) / sp.length : null,
      tariff: part.reduce((a, s) => a + s.tariff, 0) / part.length,
      tax: part[0].tax,
    });
  }
  return out;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" });

function PricesTab({ prices }: { prices: PricesResp | null }) {
  const mobile = useIsMobile();
  const [which, setWhich] = useState(0);
  const [quarter, setQuarter] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!prices) return <p className="st-muted">Henter priser …</p>;
  const today = prices.days.find((d) => d.date === todayStr());
  const tomorrow = prices.days.find((d) => d.date === addDays(todayStr(), 1));
  const days = [today, tomorrow].filter(Boolean) as PricesResp["days"];
  const sel0 = days[Math.min(which, days.length - 1)];
  // Morgendagens priser kommer ca. kl. 13; før da er der intet at vælge imellem.
  const afterOne = Number(new Date(now).toLocaleString("en-GB", { timeZone: "Europe/Copenhagen", hour: "2-digit", hour12: false })) >= 13;
  const sel = sel0;
  const seg = (
    <div className="st-seg st-seg-sm" role="tablist">
      {days.map((d, i) => (
        <button key={d.date} role="tab" aria-selected={sel?.date === d.date} onClick={() => setWhich(i)}>
          {d === today ? "I dag" : "I morgen"}
        </button>
      ))}
      {!tomorrow && afterOne && (
        <button disabled title="Morgendagens priser er ikke offentliggjort endnu">
          I morgen · henter …
        </button>
      )}
    </div>
  );
  const showSeg = days.length > 1 || (!!today && afterOne);
  const nowSlot = today?.slots.find((s) => s.t <= now && now < s.t + 15 * 60_000);

  if (mobile && sel) {
    const nowH = Math.floor(now / 3600_000) * 3600_000;
    const rows: MRow[] = hourly(sel.slots).map((h) => ({
      key: hhmm(h.t).slice(0, 2),
      label: hhmm(h.t).slice(0, 2),
      kwh: null,
      cost: null,
      p: h.total,
      s: sellOfHour(sel.slots, h.t),
      cur: h.t === nowH,
      sub: h.t === nowH ? "nu" : undefined,
    }));
    const [, mm, dd] = sel.date.split("-").map(Number);
    return (
      <div className="st-stack">
        <MobileChart
          title={`${sel0 === today ? "I dag" : "I morgen"} · ${wdOf(sel.date)} ${dd}. ${MONTHS_SHORT[mm - 1].replace(".", "").toLowerCase()}`}
          rows={rows}
          unit="time"
          priceOnly
          scaleMax={Math.max(...days.flatMap((d) => hourly(d.slots).map((x) => x.total ?? 0)))}
          onPrev={() => setWhich(0)}
          onNext={() => setWhich(1)}
          canPrev={sel0 !== today && !!today}
          canNext={sel0 === today && !!tomorrow}
          note="Køb: hele bjælken, inkl. alt · Salg: den mørke del, spot − tariffer for salg − gebyr, uden moms"
        />
        {showSeg && seg}
      </div>
    );
  }

  return (
    <div className="st-stack">
      {!prices.hasTariffs && (
        <p className="st-banner">Ingen tariffer endnu — priserne viser kun spotpris, elafgift og moms, til Eloverblik er koblet på.</p>
      )}
      {today && nowSlot && <NowCard slots={today.slots} cur={nowSlot} />}

      {showSeg && seg}
      {false && (
        <div className="st-seg st-seg-sm" role="tablist">
          {days.map((d, i) => (
            <button key={d.date} role="tab" aria-selected={sel?.date === d.date} onClick={() => setWhich(i)}>
              {d === today ? "I dag" : "I morgen"}
            </button>
          ))}
          {!tomorrow && (
            <button disabled title="Morgendagens priser offentliggøres ca. kl. 13">
              I morgen · ca. kl. 13
            </button>
          )}
        </div>
      )}

      {sel && <DayPrices day={sel} quarter={quarter} setQuarter={setQuarter} now={now} />}
      {!today && <p className="st-muted">Ingen priser for i dag endnu.</p>}
      <p className="st-foot">
        Spotpris fra Energinet ({prices.area}) + net- og systemtariffer fra Eloverblik + elafgift + evt. tillæg, alt med 25 % moms.
      </p>
    </div>
  );
}

function NowCard({ slots, cur }: { slots: PriceSlot[]; cur: PriceSlot }) {
  const totals = slots.map((s) => s.total).filter((v): v is number => v != null);
  const avg = totals.reduce((a, b) => a + b, 0) / (totals.length || 1);
  const lvl = levelOf(cur.total, avg);
  return (
    <section className="st-card">
      <div className="st-now">
        <div>
          <div className="st-label">Lige nu · {hhmm(cur.t)}–{hhmm(cur.t + 15 * 60_000)}</div>
          <div className="st-big">
            {fmtPrice(cur.total)} <small>kr/kWh</small>
          </div>
          <LevelTag level={lvl} />
        </div>
        <dl className="st-break">
          <dt>Spot</dt>
          <dd>{fmtPrice(cur.spot == null ? null : cur.spot * 1.25)}</dd>
          <dt>Tariffer</dt>
          <dd>{fmtPrice(cur.tariff * 1.25)}</dd>
          <dt>Elafgift</dt>
          <dd>{fmtPrice(cur.tax * 1.25)}</dd>
          {cur.markup !== 0 && (
            <>
              <dt>Tillæg</dt>
              <dd>{fmtPrice(cur.markup * 1.25)}</dd>
            </>
          )}
        </dl>
      </div>
      <p className="st-foot">Delene er vist inkl. moms.</p>
    </section>
  );
}

function LevelTag({ level }: { level: Level | null }) {
  if (!level) return null;
  const text = level === "low" ? "Billig" : level === "high" ? "Dyr" : "Middel";
  return <span className={`st-tag st-${level}`}>{text}</span>;
}

function DayPrices({ day, quarter, setQuarter, now }: { day: PricesResp["days"][number]; quarter: boolean; setQuarter: (b: boolean) => void; now: number }) {
  const rows = quarter ? day.slots.map((s) => ({ t: s.t, total: s.total })) : hourly(day.slots).map((h) => ({ t: h.t, total: h.total }));
  const step = quarter ? 15 : 60;
  const vals = rows.map((r) => r.total).filter((v): v is number => v != null);
  const avg = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const minRow = rows.find((r) => r.total === min);
  const maxRow = rows.find((r) => r.total === max);
  const cheap3 = cheapestWindow(hourly(day.slots), 3);

  return (
    <>
      <section className="st-card">
        <div className="st-stats">
          <div>
            <strong>{fmtPrice(min)}</strong>
            <span>Laveste{minRow ? ` · ${hhmm(minRow.t)}` : ""}</span>
          </div>
          <div>
            <strong>{fmtPrice(avg)}</strong>
            <span>Gennemsnit</span>
          </div>
          <div>
            <strong>{fmtPrice(max)}</strong>
            <span>Højeste{maxRow ? ` · ${hhmm(maxRow.t)}` : ""}</span>
          </div>
        </div>
        <PriceChart rows={rows} stepMin={step} avg={avg} now={now} />
        <div className="st-row-between">
          <div className="st-legend">
            <span><i className="st-low" />Billig</span>
            <span><i className="st-mid" />Middel</span>
            <span><i className="st-high" />Dyr</span>
          </div>
          <div className="st-seg st-seg-xs" role="tablist">
            <button role="tab" aria-selected={!quarter} onClick={() => setQuarter(false)}>Time</button>
            <button role="tab" aria-selected={quarter} onClick={() => setQuarter(true)}>Kvarter</button>
          </div>
        </div>
        {cheap3 && (
          <p className="st-tip">
            Billigste 3 timer i træk: <strong>{hhmm(cheap3.t)}–{hhmm(cheap3.t + 3 * 3600_000)}</strong> · snit {fmtPrice(cheap3.avg)} kr/kWh
          </p>
        )}
        {day.est && <p className="st-foot">Tarifferne for dagen er skønnet.</p>}
      </section>

      <section className="st-card st-list">
        {rows.map((r) => {
          const lvl = levelOf(r.total, avg);
          const isNow = r.t <= now && now < r.t + step * 60_000;
          return (
            <div key={r.t} className={`st-li${isNow ? " st-li-now" : ""}`}>
              <span className="st-li-time">{hhmm(r.t)}</span>
              <span className="st-li-bar">
                <i className={lvl ? `st-${lvl}` : ""} style={{ width: `${r.total == null || max <= 0 ? 0 : Math.max(2, (Math.max(0, r.total) / max) * 100)}%` }} />
              </span>
              <span className="st-li-val">{fmtPrice(r.total)}</span>
            </div>
          );
        })}
      </section>
    </>
  );
}

function cheapestWindow(hours: { t: number; total: number | null }[], n: number) {
  let best: { t: number; avg: number } | null = null;
  for (let i = 0; i + n <= hours.length; i++) {
    const part = hours.slice(i, i + n);
    if (part.some((h) => h.total == null)) continue;
    const avg = part.reduce((a, h) => a + (h.total as number), 0) / n;
    if (!best || avg < best.avg) best = { t: part[0].t, avg };
  }
  return best;
}


/* ───────────── Mobil: måned som lodret liste ───────────── */

function useIsMobile() {
  const q = "(max-width: 600px)";
  const [m, setM] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return m;
}

const WD = ["sø", "ma", "ti", "on", "to", "fr", "lø"];
const wdOf = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return WD[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
};

interface MRow {
  key: string;
  label: string;
  sub?: string;
  kwh: number | null;
  cost: number | null;
  p: number | null;
  future?: boolean;
  cur?: boolean;
  s?: number | null;
  date?: string;
}

/** Fælles lodret graf til mobil: én række pr. time/dag/måned/år, fylder skærmen uden at rulle. */
function MobileChart({ title, rows, onPrev, onNext, canPrev, canNext, onPick, unit, loading, priceOnly, invert, note, scaleMax, caption, pick }: {
  title: string;
  rows: MRow[];
  onPrev?: () => void;
  onNext?: () => void;
  canPrev?: boolean;
  canNext?: boolean;
  onPick?: (key: string) => void;
  unit: string;
  loading?: boolean;
  priceOnly?: boolean;
  invert?: boolean;
  note?: string;
  scaleMax?: number;
  caption?: string;
  pick?: { type: "date" | "month" | "year"; value: string; min?: string; max?: string; options?: string[]; onChange: (v: string) => void };
}) {
  const kwh = rows.reduce((a, r) => a + (r.kwh ?? 0), 0);
  const cost = rows.reduce((a, r) => a + (r.cost ?? 0), 0);
  const ps = rows.map((r) => r.p).filter((v): v is number => v != null);
  const avgP = priceOnly ? ps.reduce((a, b) => a + b, 0) / (ps.length || 1) : kwh > 0 ? cost / kwh : 0;
  const priced = rows.filter((r) => r.p != null && (priceOnly || (r.kwh ?? 0) > 0));
  const lo = priced.length ? priced.reduce((a, r) => ((r.p as number) < (a.p as number) ? r : a)) : null;
  const hi = priced.length ? priced.reduce((a, r) => ((r.p as number) > (a.p as number) ? r : a)) : null;
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const ss = rows.map((r) => r.s).filter((v): v is number => v != null);
  const sAvg = ss.length ? ss.reduce((a, b) => a + b, 0) / ss.length : null;
  const valOf = (r: MRow) => (priceOnly ? r.p : r.kwh);
  const maxKwh = scaleMax || Math.max(0, ...rows.map((r) => valOf(r) ?? 0)) || 1;

  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(() => (typeof window === "undefined" ? 480 : Math.max(240, window.innerHeight - 330)));
  useEffect(() => {
    // Tilpas højden, så hele siden (inkl. vælgeren under grafen) står uden at rulle.
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      // Mål hvor langt indholdet (inkl. vælgeren) når ned, også når der er plads tilovers.
      const stack = (el.closest(".st-stack") as HTMLElement) || el;
      const app = el.closest(".st-app") as HTMLElement | null;
      const pad = app ? parseFloat(getComputedStyle(app).paddingBottom) || 0 : 0;
      // Bunden er toppen af bundmenuen (den er fast og kan være højere end forventet på iPhone),
      // ellers den synlige højde. visualViewport er den rigtige højde i iOS' hjemmeskærms-apps.
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const nav = app?.querySelector(".st-nav") as HTMLElement | null;
      const navTop = nav && getComputedStyle(nav).position === "fixed" ? nav.getBoundingClientRect().top : null;
      const limit = navTop != null ? Math.min(vh, navTop) - 8 : vh - pad;
      const over = stack.getBoundingClientRect().bottom - limit;
      const cur = el.getBoundingClientRect().height;
      const next = Math.max(240, Math.floor(cur - over - 2));
      if (Math.abs(next - cur) > 1) setH(next);
    };
    let raf = 0;
    const run = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        fit();
        raf = requestAnimationFrame(fit);
      });
    };
    run();
    window.addEventListener("resize", run);
    window.visualViewport?.addEventListener("resize", run);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", run);
      window.visualViewport?.removeEventListener("resize", run);
    };
  }, [h, rows.length]);

  const n = Math.max(1, rows.length);
  const rowH = h / n;
  const fs = Math.max(10, Math.min(14, rowH * 0.62));

  return (
    <section className={`st-card st-mm${priceOnly ? " st-mm-price" : ""}`}>
      <div className="st-mm-stats">
        <div>
          <b className="st-t-low">{lo ? fmtPrice(lo.p) : "–"}</b>
          <span>Laveste{lo ? ` · ${lo.label}${lo.sub ? ` ${lo.sub}` : ""}` : ""}</span>
        </div>
        <div>
          <b>{ps.length ? fmtPrice(avgP) : "–"}</b>
          <span>Gennemsnit</span>
        </div>
        <div>
          <b className="st-t-high">{hi ? fmtPrice(hi.p) : "–"}</b>
          <span>Højeste{hi ? ` · ${hi.label}${hi.sub ? ` ${hi.sub}` : ""}` : ""}</span>
        </div>
      </div>
      <div className={`st-mm-cols${priceOnly ? "" : " st-mm-cols4"}`} aria-hidden style={{ fontSize: fs }}>
        {pick ? (
          <span className="st-mm-pick" style={{ gridColumn: "1 / 3" }}>
            <button aria-label="Forrige" disabled={!canPrev} onClick={onPrev}>‹</button>
            <label>
              <span>{caption}</span>
              <svg viewBox="0 0 12 12" aria-hidden><path d="M3 4.5l3 3 3-3" /></svg>
              {pick.type === "year" ? (
                <select aria-label="Vælg år" value={pick.value} onChange={(e) => pick.onChange(e.target.value)}>
                  {(pick.options ?? []).map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={pick.type}
                  aria-label={pick.type === "date" ? "Vælg dato" : "Vælg måned"}
                  value={pick.value}
                  min={pick.min}
                  max={pick.max}
                  onChange={(e) => e.target.value && pick.onChange(e.target.value)}
                />
              )}
            </label>
            <button aria-label="Næste" disabled={!canNext} onClick={onNext}>›</button>
          </span>
        ) : (
          <>
            <span className="st-mm-cap">{caption ?? (priceOnly ? "kl." : "")}</span>
            <span />
          </>
        )}
        <span className="st-mm-r st-mm-rs">{priceOnly ? "salg" : "kWh"}</span>
        <span className="st-mm-r">{priceOnly ? "køb" : "kr/kWh"}</span>
      </div>
      <div
        className={`st-mm-list${priceOnly ? " st-mm-pl" : ""}`}
        ref={ref}
        onPointerDown={(e) => (swipe.current = { x: e.clientX, y: e.clientY })}
        onPointerUp={(e) => {
          const st = swipe.current;
          swipe.current = null;
          if (!st) return;
          const dx = e.clientX - st.x, dy = e.clientY - st.y;
          if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
          if (dx > 0 && onPrev && canPrev) onPrev();
          if (dx < 0 && onNext && canNext) onNext();
        }} style={{ height: h, fontSize: fs }}>
        {loading && <p className="st-muted">Henter …</p>}
        {!loading &&
          [...rows].reverse().map((r) => {
            const lv = levelOf(r.p, avgP);
            const level = invert && lv ? (lv === "low" ? "high" : lv === "high" ? "low" : lv) : lv;
            const v = valOf(r);
            return (
              <button
                key={r.key}
                className={`st-mm-row${r.cur ? " st-mm-cur" : ""}${v == null ? " st-mm-empty" : ""}`}
                style={{ height: rowH }}
                disabled={v == null || !onPick}
                onClick={() => onPick && onPick(r.key)}
                aria-label={`${r.label}${r.sub ? ` ${r.sub}` : ""}: ${v == null ? "ingen data" : priceOnly ? `${fmtPrice(r.p)} kr/kWh` : `${fmtKwh(r.kwh ?? 0)}, ${fmtPrice(r.p)} kr/kWh, ${fmtKr(r.cost ?? 0)}`}`}
              >
                <span className="st-mm-date">
                  {r.label}
                  {r.sub && <em>{r.sub}</em>}
                </span>
                <span className="st-mm-track">{v != null && v > 0 && <i className={`st-${level ?? "mid"}`} style={{ width: `${Math.max(1.5, (v / maxKwh) * 100)}%` }} />}
                  {priceOnly && r.s != null && (
                    <b className="st-mm-sell" style={{ width: `${Math.max(0, Math.min(100, (r.s / maxKwh) * 100))}%` }} />
                  )}
                </span>
                {priceOnly && <span className="st-mm-s">{r.s == null ? "" : fmtPrice(r.s)}</span>}
                {!priceOnly && <span className="st-mm-kwh">{r.kwh == null ? (r.future ? "" : "–") : fmt3(r.kwh)}</span>}
                <span className={`st-mm-p st-t-${level ?? "mid"}`}>{r.p == null ? "" : fmtPrice(r.p)}</span>
              </button>
            );
          })}
      </div>
      {!priceOnly && (
        <div className="st-mm-total">
          <div>
            <span>Samlet forbrug</span>
            <b>{fmtKwh(kwh)}</b>
          </div>
          <div>
            <span>Samlet udgift</span>
            <b className="st-mm-cost">{fmtKr(cost)}</b>
          </div>
        </div>
      )}
    </section>
  );
}

function aggRow(key: string, label: string, a: Agg | undefined, extra: Partial<MRow> = {}): MRow {
  return { key, label, kwh: a && a.days ? a.kwh : null, cost: a && a.days ? a.cost : null, p: a && a.kwh > 0 ? a.cost / a.kwh : null, ...extra };
}

function MobileDay({ ov, day, setDay, first, last }: { ov: Overview; day: string; setDay: (d: string) => void; first: string; last: string }) {
  const [data, setData] = useState<DayResp | null>(null);
  useEffect(() => {
    let alive = true;
    getJson<DayResp>(`/api/strom/data?view=day&date=${day}`).then((d) => alive && setData(d)).catch(() => alive && setData({ date: day, res: 60, est: false, rows: [] }));
    return () => {
      alive = false;
    };
  }, [day]);
  const rows: MRow[] = useMemo(() => {
    const out: MRow[] = [];
    if (!data) return out;
    const per = Math.max(1, Math.round(60 / data.res));
    for (let i = 0, h = 0; i < data.rows.length; i += per, h++) {
      const part = data.rows.slice(i, i + per);
      const ks = part.filter((r) => r.k != null);
      const k = ks.length ? ks.reduce((a, r) => a + (r.k as number), 0) : null;
      const cs = part.filter((r) => r.c != null);
      const c = cs.length ? cs.reduce((a, r) => a + (r.c as number), 0) : null;
      out.push({ key: String(h), label: String(h).padStart(2, "0"), kwh: k, cost: c, p: k && c != null && k > 0 ? c / k : null });
    }
    return out;
  }, [data]);
  const [y, m, d] = day.split("-").map(Number);
  return (
    <MobileChart
      title={`${wdOf(day)} ${d}. ${MONTHS[m - 1]} ${y}`}
      caption={`${wdOf(day)} ${d}. ${MONTHS_SHORT[m - 1].replace(".", "").toLowerCase()} ${y}`}
      pick={{ type: "date", value: day, min: first, max: last, onChange: (v) => setDay(v < first ? first : v > last ? last : v) }}
      rows={rows}
      loading={!data}
      unit="time"
      onPrev={() => setDay(addDays(day, -1))}
      onNext={() => setDay(addDays(day, 1))}
      canPrev={day > first}
      canNext={day < last}
    />
  );
}

function MobileMonth({ ov, byMonth, onDay }: { ov: Overview; byMonth: Map<string, Agg>; onDay: (d: string) => void }) {
  const months = useMemo(() => {
    const ms = [...byMonth.keys()].sort();
    const cur = todayStr().slice(0, 7);
    if (!ms.includes(cur) && (ms.length === 0 || ms[ms.length - 1] < cur)) ms.push(cur);
    return ms;
  }, [byMonth]);
  const [idx, setIdx] = useState(months.length - 1);
  const month = months[Math.min(idx, months.length - 1)];
  const today = todayStr();
  const dayMax = useMemo(() => Math.max(1, ...Object.values(ov.summary).map((x) => x[0] || 0)), [ov]);
  const rows: MRow[] = Array.from({ length: daysInMonth(month) }, (_, i) => {
    const d = `${month}-${String(i + 1).padStart(2, "0")}`;
    const s = ov.summary[d];
    return { key: String(i + 1), date: d, label: String(i + 1), sub: wdOf(d), kwh: s ? s[0] : null, cost: s ? s[1] : null, p: s && s[0] > 0 ? s[1] / s[0] : null, future: d > today, cur: d === ov.meta.lastMeterDay };
  });
  return (
    <MobileChart
      title={monthName(month)}
      caption={`${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`}
      pick={{
        type: "month",
        value: month,
        min: months[0],
        max: months[months.length - 1],
        onChange: (v) => {
          const i = months.indexOf(v);
          setIdx(i >= 0 ? i : v < months[0] ? 0 : months.length - 1);
        },
      }}
      rows={rows}
      unit="dag"
      onPick={(k) => {
        const d = `${month}-${k.padStart(2, "0")}`;
        if (ov.summary[d]) onDay(d);
      }}
      scaleMax={dayMax}
      onPrev={() => setIdx((i) => Math.max(0, i - 1))}
      onNext={() => setIdx((i) => Math.min(months.length - 1, i + 1))}
      canPrev={idx > 0}
      canNext={idx < months.length - 1}
    />
  );
}

function MobileYear({ byMonth }: { byMonth: Map<string, Agg> }) {
  const years = useMemo(() => [...new Set([...byMonth.keys()].map((m) => m.slice(0, 4)))].sort(), [byMonth]);
  const [idx, setIdx] = useState(years.length - 1);
  const y = years[Math.min(idx, years.length - 1)] ?? todayStr().slice(0, 4);
  const cur = todayStr().slice(0, 7);
  const rows: MRow[] = MONTHS_SHORT.map((name, i) => {
    const k = `${y}-${String(i + 1).padStart(2, "0")}`;
    return aggRow(String(i), name.replace(".", ""), byMonth.get(k), { future: k > cur, cur: k === cur });
  });
  const monthMax = Math.max(1, ...[...byMonth.values()].map((a) => a.kwh));
  return (
    <MobileChart
      title={y}
      caption={y}
      pick={{ type: "year", value: y, options: years, onChange: (v) => setIdx(Math.max(0, years.indexOf(v))) }}
      rows={rows}
      unit="måned"
      scaleMax={monthMax}
      onPrev={() => setIdx((i) => Math.max(0, i - 1))}
      onNext={() => setIdx((i) => Math.min(years.length - 1, i + 1))}
      canPrev={idx > 0}
      canNext={idx < years.length - 1}
    />
  );
}

function MobileYears({ byMonth }: { byMonth: Map<string, Agg> }) {
  const byYear = new Map<string, Agg>();
  for (const [m, a] of byMonth) {
    const y = m.slice(0, 4);
    const t = byYear.get(y) ?? emptyAgg();
    t.kwh += a.kwh;
    t.cost += a.cost;
    t.days += a.days;
    byYear.set(y, t);
  }
  const ys = [...byYear.keys()].sort();
  const rows = ys.map((y) => aggRow(y, y, byYear.get(y), { cur: y === todayStr().slice(0, 4) }));
  return <MobileChart title={ys.length ? `${ys[0]}–${ys[ys.length - 1]}` : "Årrække"} caption="år" rows={rows} unit="år" />;
}

/* ───────────── Forbrug ───────────── */

function ConsumptionTab({ ov, range, setRange, day, setDay }: { ov: Overview; range: Range; setRange: (r: Range) => void; day: string | null; setDay: (d: string | null) => void }) {
  const summary = ov.summary;
  const dayKeys = useMemo(() => Object.keys(summary).sort(), [summary]);
  const mobile = useIsMobile();

  const byMonth = useMemo(() => {
    const m = new Map<string, Agg>();
    for (const d of dayKeys) {
      const k = d.slice(0, 7);
      if (!m.has(k)) m.set(k, emptyAgg());
      addTo(m.get(k)!, summary[d]);
    }
    return m;
  }, [dayKeys, summary]);

  if (!ov.configured.eloverblik) {
    return (
      <section className="st-card">
        <h2>Kobl Eloverblik på</h2>
        <p>
          Lav et refresh-token på <strong>eloverblik.dk</strong> → log ind med MitID → dit navn øverst til højre → <strong>Datadeling</strong> → Opret
          token. Læg det i Vercel som <code>ELOVERBLIK_REFRESH_TOKEN</code> og redeploy.
        </p>
      </section>
    );
  }
  if (dayKeys.length === 0) {
    return <p className="st-muted">Ingen forbrugsdata endnu. Første hentning fra Eloverblik kan tage et par minutter.</p>;
  }

  const openDay = (d: string) => {
    setDay(d);
    setRange("dag");
  };

  const seg = (
    <div className="st-seg" role="tablist">
      {(
        [
          ["dag", "Dag"],
          ["maaned", "Måned"],
          ["aar", "År"],
          ["aarraekke", "Årrække"],
        ] as [Range, string][]
      ).map(([id, label]) => (
        <button key={id} role="tab" aria-selected={range === id} onClick={() => setRange(id)}>
          {label}
        </button>
      ))}
    </div>
  );

  // Mobil: samme lodrette graf for dag, måned, år og årrække; vælgeren under grafen.
  if (mobile) {
    const curDay = day ?? ov.meta.lastMeterDay ?? dayKeys[dayKeys.length - 1];
    return (
      <div className="st-stack">
        {range === "dag" && <MobileDay ov={ov} day={curDay} setDay={setDay} first={dayKeys[0]} last={dayKeys[dayKeys.length - 1]} />}
        {range === "maaned" && <MobileMonth ov={ov} byMonth={byMonth} onDay={openDay} />}
        {range === "aar" && <MobileYear byMonth={byMonth} />}
        {range === "aarraekke" && <MobileYears byMonth={byMonth} />}
        {seg}
      </div>
    );
  }

  return (
    <div className="st-stack">
      {seg}

      {range === "dag" && <DayView ov={ov} day={day ?? ov.meta.lastMeterDay ?? dayKeys[dayKeys.length - 1]} setDay={setDay} first={dayKeys[0]} last={dayKeys[dayKeys.length - 1]} />}
      {range === "maaned" && <MonthsView ov={ov} byMonth={byMonth} onDay={openDay} />}
      {range === "aar" && <YearsView byMonth={byMonth} />}
      {range === "aarraekke" && <YearRowView byMonth={byMonth} />}
    </div>
  );
}

function Stats({ kwh, cost, sub }: { kwh: number; cost: number; sub?: string }) {
  return (
    <div className="st-stats">
      <div>
        <strong>{fmtKwh(kwh)}</strong>
        <span>Forbrug</span>
      </div>
      <div>
        <strong>{kwh > 0 ? fmtPrice(cost / kwh) : "–"}</strong>
        <span>kr/kWh i snit</span>
      </div>
      <div>
        <strong className="st-cost">{fmtKr(cost)}</strong>
        <span>{sub ?? "Udgift"}</span>
      </div>
    </div>
  );
}

function ExportLine({ exp, rev }: { exp: number; rev: number }) {
  if (exp <= 0.05) return null;
  return (
    <p className="st-foot">
      Solgt {fmtKwh(exp)} for ca. {fmtKr(rev)}
    </p>
  );
}

function DayView({ ov, day, setDay, first, last }: { ov: Overview; day: string; setDay: (d: string) => void; first: string; last: string }) {
  const [data, setData] = useState<DayResp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setData(null);
    getJson<DayResp>(`/api/strom/data?view=day&date=${day}`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setErr((e as Error).message));
    return () => {
      alive = false;
    };
  }, [day]);

  const s = ov.summary[day];
  const hours = useMemo(() => {
    if (!data) return [];
    const per = Math.max(1, Math.round(60 / data.res));
    const out: { t: number; k: number | null; c: number | null; p: number | null }[] = [];
    for (let i = 0; i < data.rows.length; i += per) {
      const part = data.rows.slice(i, i + per);
      const ks = part.filter((r) => r.k != null);
      const k = ks.length ? ks.reduce((a, r) => a + (r.k as number), 0) : null;
      const cs = part.filter((r) => r.c != null);
      const c = cs.length ? cs.reduce((a, r) => a + (r.c as number), 0) : null;
      const ps = part.filter((r) => r.p != null);
      const p = ps.length ? ps.reduce((a, r) => a + (r.p as number), 0) / ps.length : null;
      out.push({ t: part[0].t, k, c, p });
    }
    return out;
  }, [data]);

  const pAvg = useMemo(() => {
    const v = hours.map((h) => h.p).filter((x): x is number => x != null);
    return v.reduce((a, b) => a + b, 0) / (v.length || 1);
  }, [hours]);

  const cols: Col[] = hours.map((h) => ({
    key: String(h.t),
    label: new Date(h.t).toLocaleTimeString("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit" }).replace(/^0/, ""),
    top: h.c,
    topText: h.c == null ? "–" : fmt3(h.c),
    bottom: h.p,
    bottomText: h.p == null ? "–" : fmt3(h.p),
    level: levelOf(h.p, pAvg),
  }));

  return (
    <>
      <div className="st-datenav">
        <button aria-label="Forrige dag" disabled={day <= first} onClick={() => setDay(addDays(day, -1))}>
          ‹
        </button>
        <span>{weekdayDate(day)}</span>
        <button aria-label="Næste dag" disabled={day >= last} onClick={() => setDay(addDays(day, 1))}>
          ›
        </button>
      </div>
      <section className="st-card">
        {s ? <Stats kwh={s[0]} cost={s[1]} /> : <p className="st-muted">Ingen data for dagen.</p>}
        {err && <p className="st-error-text">{err}</p>}
        {!data && !err && <p className="st-muted">Henter …</p>}
        {data && hours.length > 0 && <DualBars cols={cols} />}
        <BarsLegend />
        {s && <ExportLine exp={s[2]} rev={s[3]} />}
        {data?.est && <p className="st-foot">* Tarifferne for dagen er skønnet ud fra de ældste kendte.</p>}
      </section>
    </>
  );
}

function BarsLegend() {
  return (
    <div className="st-legend">
      <span>
        <i className="st-costdot" />
        Udgift (kr)
      </span>
      <span>
        <i className="st-pricedot" />
        Pris (kr/kWh)
      </span>
    </div>
  );
}

function MonthsView({ ov, byMonth, onDay }: { ov: Overview; byMonth: Map<string, Agg>; onDay: (d: string) => void }) {
  const [count, setCount] = useState(3);
  const months = [...byMonth.keys()].sort().reverse();
  const cur = todayStr().slice(0, 7);
  if (!months.includes(cur) && months[0] < cur) months.unshift(cur);
  return (
    <>
      {months.slice(0, count).map((m, i) => (
        <div key={m} className="st-stack">
          <MonthCard ov={ov} month={m} agg={byMonth.get(m) ?? emptyAgg()} onDay={onDay} />
          {i === 0 && <CompareCard ov={ov} month={m} />}
        </div>
      ))}
      {count < months.length && (
        <button className="st-more" onClick={() => setCount((c) => c + 3)}>
          Vis flere måneder
        </button>
      )}
    </>
  );
}

function MonthCard({ ov, month, agg, onDay }: { ov: Overview; month: string; agg: Agg; onDay: (d: string) => void }) {
  const n = daysInMonth(month);
  const today = todayStr();
  const avgP = agg.kwh > 0 ? agg.cost / agg.kwh : 0;
  const cols: Col[] = [];
  for (let i = 1; i <= n; i++) {
    const d = `${month}-${String(i).padStart(2, "0")}`;
    const s = ov.summary[d];
    const p = s && s[0] > 0 ? s[1] / s[0] : null;
    cols.push({
      key: d,
      label: String(i),
      top: s ? s[1] : null,
      topText: s ? fmt3(s[1]) : d > today ? "" : "–",
      bottom: p,
      bottomText: p == null ? (d > today ? "" : "–") : fmt3(p),
      level: levelOf(p, avgP),
      current: d === ov.meta.lastMeterDay,
      dim: !s,
    });
  }
  return (
    <>
      <h2 className="st-section">{monthName(month)}</h2>
      <section className="st-card">
        <Stats kwh={agg.kwh} cost={agg.cost} />
        <DualBars cols={cols} onPick={(k) => ov.summary[k] && onDay(k)} />
        <BarsLegend />
        <ExportLine exp={agg.exp} rev={agg.rev} />
        <p className="st-foot">
          + faste abonnementer ca. {fmtKr(ov.subscriptionsMonthly)}/md (ikke med i udgiften).
          {agg.est ? " * Nogle tariffer er skønnet." : ""}
          {agg.missing > 0 ? ` ${agg.missing} intervaller mangler pris.` : ""}
        </p>
      </section>
    </>
  );
}

function CompareCard({ ov, month }: { ov: Overview; month: string }) {
  const last = prevMonth(month, 12);
  const series = (ym: string) => {
    const n = daysInMonth(ym);
    let acc = 0;
    const pts: (number | null)[] = [];
    let any = false;
    for (let i = 1; i <= n; i++) {
      const s = ov.summary[`${ym}-${String(i).padStart(2, "0")}`];
      if (s) {
        acc += s[1];
        any = true;
        pts.push(acc);
      } else pts.push(null);
    }
    // Afbryd linjen efter sidste dag med data.
    let lastIdx = pts.length - 1;
    while (lastIdx >= 0 && pts[lastIdx] == null) lastIdx--;
    return { pts: pts.slice(0, lastIdx + 1).map((v, i, a) => v ?? (i > 0 ? a[i - 1] : 0) ?? 0), any };
  };
  const a = series(month);
  const b = series(last);
  if (!b.any) return null;
  return (
    <section className="st-card">
      <h3 className="st-card-title">
        Sammenligning <span className="st-muted">{MONTHS_SHORT[Number(month.slice(5)) - 1]}</span>
      </h3>
      <Comparison now={a.pts as number[]} prev={b.pts as number[]} days={daysInMonth(month)} labels={[month.slice(0, 4), last.slice(0, 4)]} />
    </section>
  );
}

function YearsView({ byMonth }: { byMonth: Map<string, Agg> }) {
  const years = [...new Set([...byMonth.keys()].map((m) => m.slice(0, 4)))].sort().reverse();
  return (
    <>
      {years.map((y) => {
        const total = emptyAgg();
        const cols: Col[] = [];
        const monthsWithData: Agg[] = [];
        for (let m = 1; m <= 12; m++) {
          const a = byMonth.get(`${y}-${String(m).padStart(2, "0")}`);
          if (a) monthsWithData.push(a);
        }
        for (const a of monthsWithData) {
          total.kwh += a.kwh;
          total.cost += a.cost;
          total.exp += a.exp;
          total.rev += a.rev;
        }
        const avgP = total.kwh ? total.cost / total.kwh : 0;
        for (let m = 1; m <= 12; m++) {
          const a = byMonth.get(`${y}-${String(m).padStart(2, "0")}`);
          const p = a && a.kwh > 0 ? a.cost / a.kwh : null;
          cols.push({
            key: `${y}-${m}`,
            label: MONTHS_SHORT[m - 1].slice(0, 3),
            top: a ? a.cost : null,
            topText: a ? fmt3(a.cost) : "",
            bottom: p,
            bottomText: p == null ? "" : fmt3(p),
            level: levelOf(p, avgP),
            dim: !a,
          });
        }
        return (
          <div key={y} className="st-stack">
            <h2 className="st-section">{y}</h2>
            <section className="st-card">
              <Stats kwh={total.kwh} cost={total.cost} />
              <DualBars cols={cols} />
              <BarsLegend />
              <ExportLine exp={total.exp} rev={total.rev} />
            </section>
          </div>
        );
      })}
    </>
  );
}

function YearRowView({ byMonth }: { byMonth: Map<string, Agg> }) {
  const years = new Map<string, Agg>();
  for (const [m, a] of byMonth) {
    const y = m.slice(0, 4);
    if (!years.has(y)) years.set(y, emptyAgg());
    const t = years.get(y)!;
    t.kwh += a.kwh;
    t.cost += a.cost;
    t.exp += a.exp;
    t.rev += a.rev;
    t.days += a.days;
  }
  const keys = [...years.keys()].sort();
  const all = emptyAgg();
  for (const a of years.values()) {
    all.kwh += a.kwh;
    all.cost += a.cost;
  }
  const avgP = all.kwh ? all.cost / all.kwh : 0;
  const cols: Col[] = keys.map((y) => {
    const a = years.get(y)!;
    const p = a.kwh ? a.cost / a.kwh : null;
    return { key: y, label: y, top: a.cost, topText: fmt3(a.cost), bottom: p, bottomText: p == null ? "" : fmt3(p), level: levelOf(p, avgP) };
  });
  return (
    <section className="st-card">
      <Stats kwh={all.kwh} cost={all.cost} sub="Udgift i alt" />
      <DualBars cols={cols} wide />
      <BarsLegend />
      <div className="st-table">
        {keys.map((y) => {
          const a = years.get(y)!;
          return (
            <div key={y}>
              <span>{y}</span>
              <span>{fmtKwh(a.kwh)}</span>
              <span>{fmtKr(a.cost)}</span>
              <span className="st-muted">{a.days} dage</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ───────────── Indstillinger ───────────── */

function SettingsTab({ ov, onSaved, runSync, busy }: { ov: Overview; onSaved: () => void; runSync: (o?: { query?: string }) => void; busy: boolean }) {
  const [markup, setMarkup] = useState(String(ov.settings.markup).replace(".", ","));
  const [sellFee, setSellFee] = useState(String(ov.settings.sellFee).replace(".", ","));
  const [monthly, setMonthly] = useState(String(ov.settings.supplierMonthly).replace(".", ","));
  const [saved, setSaved] = useState<string | null>(null);
  const toNum = (s: string) => Number(s.replace(",", "."));

  const save = async () => {
    setSaved(null);
    await getJson("/api/strom/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markup: toNum(markup), sellFee: toNum(sellFee), supplierMonthly: toNum(monthly) }),
    });
    setSaved("Gemt — alle dage regnes om.");
    onSaved();
    runSync();
  };

  const m = ov.meta;
  return (
    <div className="st-stack">
      <section className="st-card">
        <h3 className="st-card-title">Status</h3>
        <dl className="st-kv">
          <dt>Eloverblik</dt>
          <dd>{ov.configured.eloverblik ? "Forbundet" : "Ikke sat op"}</dd>
          {m.points.map((p) => (
            <FragmentKV key={p.id} k={p.type === "E17" ? "Forbrug" : p.type === "E18" ? "Produktion" : p.type} v={`${p.id}${p.gridOperator ? ` · ${p.gridOperator}` : ""}`} />
          ))}
          <dt>Prisområde</dt>
          <dd>{m.area}</dd>
          <dt>Seneste måledata</dt>
          <dd>{m.lastMeterDay ? weekdayDate(m.lastMeterDay) : "–"}</dd>
          <dt>Senest hentet</dt>
          <dd>{m.lastSync ? new Date(m.lastSync).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", dateStyle: "short", timeStyle: "short" }) : "–"}</dd>
          <dt>Historik</dt>
          <dd>{m.backDone ? "Færdig" : m.backTo ? `Hentet tilbage til ${m.backTo}` : "Ikke startet"}</dd>
        </dl>
        {m.lastError && <p className="st-error-text">Seneste fejl: {m.lastError}</p>}
        <div className="st-buttons">
          <button className="st-btn" disabled={busy} onClick={() => runSync()}>
            Hent nu
          </button>
          <button className="st-btn st-btn-2" disabled={busy} onClick={() => runSync({ query: "tariffer=1" })}>
            Hent tariffer igen
          </button>
        </div>
      </section>

      <section className="st-card">
        <h3 className="st-card-title">Elaftale</h3>
        <label className="st-field">
          <span>Tillæg pr. kWh (kr, ekskl. moms)</span>
          <input inputMode="decimal" value={markup} onChange={(e) => setMarkup(e.target.value)} />
        </label>
        <label className="st-field">
          <span>Leverandørens abonnement (kr/md inkl. moms)</span>
          <input inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
        </label>
        <label className="st-field">
          <span>Fradrag i salgspris pr. kWh (kr)</span>
          <input inputMode="decimal" value={sellFee} onChange={(e) => setSellFee(e.target.value)} />
        </label>
        <button className="st-btn" onClick={save}>
          Gem
        </button>
        {saved && <p className="st-foot">{saved}</p>}
      </section>

      <section className="st-card">
        <h3 className="st-card-title">Tariffer i dag (ekskl. moms)</h3>
        {ov.tariffs.current.length === 0 ? (
          <p className="st-muted">Ingen tariffer hentet endnu.</p>
        ) : (
          <dl className="st-kv">
            {ov.tariffs.current.map((t) => (
              <FragmentKV
                key={t.name}
                k={t.name}
                v={t.tax && ov.tariffs.elafgift != null ? `${fmtPrice(ov.tariffs.elafgift, 3)} (sats)` : t.min === t.max ? fmtPrice(t.min, 4) : `${fmtPrice(t.min, 4)}–${fmtPrice(t.max, 4)}`}
              />
            ))}
            {!ov.tariffs.current.some((t) => t.tax) && ov.tariffs.elafgift != null && <FragmentKV k="Elafgift (sats)" v={fmtPrice(ov.tariffs.elafgift, 3)} />}
          </dl>
        )}
        {ov.subscriptions.length > 0 && (
          <>
            <h4 className="st-sub">Abonnementer (ekskl. moms)</h4>
            <dl className="st-kv">
              {ov.subscriptions.map((s) => (
                <FragmentKV key={s.name} k={s.name} v={`${fmtPrice(s.price)} kr${s.periodType ? ` / ${s.periodType}` : ""}`} />
              ))}
            </dl>
          </>
        )}
        <p className="st-foot">
          Historiske tariffer: {ov.tariffs.history === "datahub" ? "fra Energinets prisliste (DataHub)" : "ikke fundet — ældre dage bruger de ældste kendte tariffer (skøn)"}. Elafgift
          efter Skattestyrelsens satser for hvert år.
        </p>
      </section>
    </div>
  );
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}

