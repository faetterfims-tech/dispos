import { NextResponse, type NextRequest } from "next/server";
import { storeConfigured } from "@/lib/store";
import { resetBackfill, sync } from "@/lib/strom/repo";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Én indsamlingsrunde: spotpriser, tariffer og måledata fra Eloverblik.
 * GitHub Actions kalder den dagligt (se .github/workflows/strom.yml), og siden kalder den,
 * når den åbnes, og igen og igen, mens historikken hentes første gang.
 * ?tariffer=1 henter tariffer igen med det samme. ?forfra=1 starter historikken forfra.
 */
async function run(req: NextRequest) {
  if (!storeConfigured()) {
    return NextResponse.json({ ok: false, error: "Lageret er ikke koblet på (Upstash for Redis i Vercel → Storage)." }, { status: 500 });
  }
  const q = req.nextUrl.searchParams;
  if (q.get("forfra") === "1") await resetBackfill();
  const result = await sync(45_000, { forceTariffs: q.get("tariffer") === "1" });
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}

export const GET = run;
export const POST = run;
