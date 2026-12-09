import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { storeConfigured } from "@/lib/store";
import { ttsConfigured } from "@/lib/massage-tts";
import { cleanName } from "@/lib/traening/invite-core";
import {
  clearActive,
  deleteSession,
  getActive,
  loadAll,
  massageUser,
  newPartnerLink,
  revokePartner,
  saveActive,
  saveSession,
  saveWish,
  startActiveIfNone,
  type Me,
} from "@/lib/massage-store";
import { applyAction, copenhagenDate, isAction, isPerson, ledger, owed, sanitizeWish, settle, startActive } from "@/lib/massage/core";

export const dynamic = "force-dynamic";

const BUILD = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.VERCEL_DEPLOYMENT_ID ?? "dev";

const fail = (error: string, status: number, extra: object = {}) => NextResponse.json({ ok: false, error, ...extra }, { status });

/**
 * Gå automatisk videre, når tiden for et sted er gået — uanset om en telefon er
 * tændt. Kaldes ved hver forespørgsel, så tilstanden altid er opdateret.
 */
async function settleActive(): Promise<void> {
  const a = await getActive();
  if (!a) return;
  const r = settle(a, Date.now(), copenhagenDate(a.startedAt));
  if (!r.changed) return;
  if (r.session) await saveSession(r.session);
  if (r.active) await saveActive(r.active);
  else await clearActive();
}

/** Alt, appen skal bruge — det samme for Daniel og Sofie (kun linkstyring er Daniels). */
async function snapshot(me: Me) {
  const { active, sessions, wishes, partner } = await loadAll();
  return {
    ok: true,
    configured: true,
    now: Date.now(),
    me,
    names: { owner: "Daniel", partner: partner?.name ?? "Sofie" },
    /** Naturlig stemme (Azure) er sat op */
    tts: ttsConfigured(),
    /** Hvilken udgave af appen serveren kører — telefonen genindlæser, når den ændrer sig */
    build: BUILD,
    partner: me.person === "owner" ? { exists: !!partner, linked: !!partner?.tokenHash, lastSeen: partner?.lastSeen ?? null } : null,
    active,
    sessions,
    wishes,
  };
}

/** GET /api/massage — fælles tilstand. */
export async function GET(req: NextRequest) {
  if (!storeConfigured()) {
    return NextResponse.json({ ok: true, configured: false, now: Date.now(), me: { person: "owner", name: "Daniel" }, names: { owner: "Daniel", partner: "Sofie" }, partner: null, active: null, sessions: [], wishes: {} });
  }
  try {
    const me = await massageUser(req);
    if (!me) return fail("Linket virker ikke længere. Bed Daniel om et nyt.", 401);
    await settleActive();
    return NextResponse.json(await snapshot(me));
  } catch (err) {
    console.error(err);
    return fail(err instanceof Error ? err.message : "Kunne ikke hente massage-data.", 502);
  }
}

/**
 * POST /api/massage
 *   { kind: "wish", wish }              — gem mit ønske til næste massage
 *   { kind: "start", receiver }         — start en massage ("owner" | "partner")
 *   { kind: "action", action, rev }     — next | pause | resume | extend | shorten | finish | cancel
 *   { kind: "delete", id }              — slet en tidligere massage
 *   { kind: "link", name? }             — (kun Daniel) nyt link til Sofie
 *   { kind: "unlink" }                  — (kun Daniel) fjern Sofies adgang
 * Svarer med hele tilstanden (som GET).
 */
export async function POST(req: NextRequest) {
  if (!storeConfigured()) return fail("Lageret er ikke koblet på.", 503);
  let me: Me | null;
  try {
    me = await massageUser(req);
  } catch (err) {
    console.error(err);
    return fail("Kunne ikke tjekke adgang.", 502);
  }
  if (!me) return fail("Linket virker ikke længere. Bed Daniel om et nyt.", 401);

  let body: { kind?: unknown; wish?: unknown; receiver?: unknown; action?: unknown; rev?: unknown; id?: unknown; name?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Body er ikke gyldig JSON.", 400);
  }

  try {
    await settleActive();
    const now = Date.now();
    let link: string | undefined;

    switch (body.kind) {
      case "wish": {
        const w = sanitizeWish(body.wish);
        if (!w) return fail("Vælg mindst ét sted på kroppen.", 422);
        await saveWish(me.person, { ...w, updatedAt: new Date(now).toISOString() });
        break;
      }
      case "start": {
        if (!isPerson(body.receiver)) return fail("Hvem skal masseres?", 422);
        const { sessions, wishes } = await loadAll();
        const a = startActive({ id: randomBytes(6).toString("hex"), receiver: body.receiver, wish: wishes[body.receiver] ?? null, owedSec: owed(ledger(sessions), body.receiver), now });
        // Er der allerede startet en (fx fra den anden telefon), vises den i stedet.
        await startActiveIfNone(a);
        break;
      }
      case "action": {
        if (!isAction(body.action)) return fail("Ukendt handling.", 422);
        const a = await getActive();
        if (!a) break; // allerede afsluttet på den anden telefon
        // "Næste" og "Afslut" kun, hvis telefonen så den nyeste tilstand — ellers kunne to tryk springe en zone over.
        if ((body.action === "next" || body.action === "finish") && body.rev !== a.rev) break;
        const r = applyAction(a, body.action, now, copenhagenDate(a.startedAt));
        if (r.session) await saveSession(r.session);
        if (r.active) await saveActive(r.active);
        else await clearActive();
        break;
      }
      case "delete": {
        if (typeof body.id !== "string" || !/^[a-f0-9]{6,32}$/.test(body.id)) return fail("Mangler id.", 400);
        await deleteSession(body.id);
        break;
      }
      case "link": {
        if (me.person !== "owner") return fail("Kun Daniel kan lave links.", 403);
        const token = await newPartnerLink(cleanName(body.name) ?? "Sofie");
        link = new URL(`/m/${token}`, req.nextUrl.origin).toString();
        break;
      }
      case "unlink": {
        if (me.person !== "owner") return fail("Kun Daniel kan fjerne adgang.", 403);
        await revokePartner();
        break;
      }
      default:
        return fail("Ukendt forespørgsel.", 400);
    }

    return NextResponse.json({ ...(await snapshot(me)), ...(link ? { link } : {}) });
  } catch (err) {
    console.error(err);
    return fail(err instanceof Error ? err.message : "Noget gik galt.", 502);
  }
}
