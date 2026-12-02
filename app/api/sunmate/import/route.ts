import { NextResponse, type NextRequest } from "next/server";
import { saveHours } from "@/lib/sunmate-store";
import { storeConfigured } from "@/lib/store";
import type { SystemHour } from "@/lib/solar/sunmate";

export const dynamic = "force-dynamic";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * POST /api/sunmate/import — gemmer anlægsdata pr. time på serveren (typisk historik
 * fra en CSV), så de ikke kun ligger i én browser. Body: { hours: SystemHour[] }.
 * Timer, der allerede er indsamlet automatisk, overskrives ikke.
 */
export async function POST(req: NextRequest) {
  if (!storeConfigured()) {
    return NextResponse.json({ ok: false, error: "Lageret er ikke koblet på (Upstash)." }, { status: 503 });
  }
  let body: { hours?: unknown; overwrite?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Body er ikke gyldig JSON." }, { status: 400 });
  }
  if (!Array.isArray(body.hours)) {
    return NextResponse.json({ ok: false, error: "Mangler hours." }, { status: 422 });
  }

  const hours: SystemHour[] = [];
  let skipped = 0;
  for (const raw of body.hours as Record<string, unknown>[]) {
    const t = typeof raw?.start === "string" ? Date.parse(raw.start) : NaN;
    if (!Number.isFinite(t)) {
      skipped += 1;
      continue;
    }
    hours.push({
      start: new Date(Math.floor(t / 3_600_000) * 3_600_000).toISOString(),
      pvKWh: num(raw.pvKWh),
      chargeKWh: num(raw.chargeKWh),
      dischargeKWh: num(raw.dischargeKWh),
    });
  }

  try {
    const saved = await saveHours(hours, { onlyMissing: body.overwrite !== true, markRun: false });
    return NextResponse.json({ ok: true, received: hours.length, saved, skipped });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
