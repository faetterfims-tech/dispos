import { NextResponse, type NextRequest } from "next/server";
import { storeConfigured } from "@/lib/store";
import { meterRows, monthlySubscriptions, slotPrices } from "@/lib/strom/calc";
import { eloverblikConfigured, type MeteringPoint } from "@/lib/strom/eloverblik";
import { elafgift, isTaxTariff } from "@/lib/strom/elafgift";
import { ensureSpot, getMeta, getMeterDay, getSettings, getSummaries, getTariffs, priceArea } from "@/lib/strom/repo";
import { addDays, todayLocal } from "@/lib/strom/time";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * GET /api/strom/data?view=overview          alle dagsopsummeringer + status
 * GET /api/strom/data?view=day&date=ÅÅÅÅ-MM-DD måledata med priser for én dag
 * GET /api/strom/data?view=prices            priser pr. kvarter i dag og i morgen
 */
export async function GET(req: NextRequest) {
  if (!storeConfigured()) {
    return NextResponse.json({ error: "Lageret er ikke koblet på (Upstash for Redis i Vercel → Storage)." }, { status: 500 });
  }
  const view = req.nextUrl.searchParams.get("view") ?? "overview";
  try {
    if (view === "prices") return NextResponse.json(await prices());
    if (view === "day") {
      const date = req.nextUrl.searchParams.get("date");
      if (!isDay(date)) return NextResponse.json({ error: "Brug ?date=ÅÅÅÅ-MM-DD" }, { status: 400 });
      return NextResponse.json(await day(date));
    }
    return NextResponse.json(await overview());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}

async function prices() {
  const today = todayLocal();
  const tomorrow = addDays(today, 1);
  const [spots, tariffs, settings] = await Promise.all([ensureSpot([today, tomorrow]), getTariffs(), getSettings()]);
  const periods = tariffs?.periods ?? [];
  const days = [today, tomorrow]
    .filter((d) => spots.has(d))
    .map((d) => {
      const { slots, est } = slotPrices(d, spots.get(d) ?? null, periods, settings, tariffs?.production ?? []);
      return { date: d, est, slots };
    });
  return { area: priceArea(), hasTariffs: periods.length > 0, days, now: Date.now() };
}

async function day(date: string) {
  const [meter, tariffs, settings] = await Promise.all([getMeterDay(date), getTariffs(), getSettings()]);
  if (!meter) return { date, rows: [], res: 60, est: false };
  const spots = await ensureSpot([date]);
  const { rows, est } = meterRows(date, meter, spots.get(date) ?? null, tariffs?.periods ?? [], settings);
  return { date, res: meter.r, rows, est, hasExport: Boolean(meter.x) };
}

async function overview() {
  const [meta, summary, tariffs, settings] = await Promise.all([getMeta(), getSummaries(), getTariffs(), getSettings()]);
  let pts: MeteringPoint[] = [];
  try {
    pts = JSON.parse(meta.points || "[]");
  } catch {
    /* ignorer */
  }
  const today = todayLocal();
  // Aktuelle tariffer til visning under Indstillinger.
  const current = (tariffs?.periods ?? [])
    .filter((p) => p.from <= today && (p.to == null || today < p.to))
    .map((p) => ({ name: p.name, min: Math.min(...p.prices), max: Math.max(...p.prices), tax: isTaxTariff(p.name) }));
  return {
    configured: { eloverblik: eloverblikConfigured() },
    meta: {
      points: pts,
      lastSync: meta.lastSync || null,
      lastMeterDay: meta.lastMeterDay || null,
      lastError: meta.lastError || null,
      backTo: meta.backTo || null,
      backDone: meta.backDone === "1",
      area: priceArea(),
    },
    settings,
    subscriptionsMonthly: monthlySubscriptions(tariffs, settings),
    subscriptions: tariffs?.subscriptions ?? [],
    tariffs: { fetchedAt: tariffs?.fetchedAt ?? null, history: tariffs?.history ?? "none", current, elafgift: elafgift(today) },
    summary,
  };
}
