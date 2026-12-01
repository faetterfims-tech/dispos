import { NextResponse, type NextRequest } from "next/server";
import { massageUser } from "@/lib/massage-store";
import { isTtsVoice, speech, ttsConfigured } from "@/lib/massage-tts";

export const dynamic = "force-dynamic";

/** GET /api/massage/tal?v=christel|jeppe&t=<tekst> — sætningen som MP3 (naturlig stemme). */
export async function GET(req: NextRequest) {
  if (!ttsConfigured()) return NextResponse.json({ ok: false, error: "Naturlig stemme er ikke sat op." }, { status: 503 });
  const me = await massageUser(req).catch(() => null);
  if (!me) return NextResponse.json({ ok: false, error: "Ingen adgang." }, { status: 401 });
  const text = (req.nextUrl.searchParams.get("t") ?? "").trim();
  const voice = req.nextUrl.searchParams.get("v");
  if (!text || text.length > 200 || !isTtsVoice(voice)) return NextResponse.json({ ok: false, error: "Ugyldig forespørgsel." }, { status: 400 });
  try {
    const mp3 = await speech(text, voice);
    return new NextResponse(Buffer.from(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=31536000, immutable", "Content-Length": String(mp3.byteLength) },
    });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ ok: false, error: "Stemmen kunne ikke hentes." }, { status: 502 });
  }
}
