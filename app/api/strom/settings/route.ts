import { NextResponse, type NextRequest } from "next/server";
import { getSettings, saveSettings } from "@/lib/strom/repo";
import type { Settings } from "@/lib/strom/types";

export const dynamic = "force-dynamic";

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** POST { markup, sellFee, supplierMonthly } — gemmer og beder om genberegning af alle dage. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Partial<Settings>;
  const cur = await getSettings();
  const next: Settings = {
    markup: clamp(body.markup, -5, 5, cur.markup),
    sellFee: clamp(body.sellFee, -5, 5, cur.sellFee),
    supplierMonthly: clamp(body.supplierMonthly, 0, 10_000, cur.supplierMonthly),
  };
  await saveSettings(next);
  return NextResponse.json({ ok: true, settings: next });
}
