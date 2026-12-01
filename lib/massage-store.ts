import "server-only";
import type { NextRequest } from "next/server";
import { del, get, hdel, hgetall, hset, set, setIfAbsent } from "./store";
import { hashToken, isOwnerHeader, newToken, tokenLooksValid } from "./traening/invite-core";
import { parseActive, sanitizeWish, type Active, type Person, type Session, type Wish } from "./massage/core";

/**
 * Massage-appens data i Upstash Redis. Der er ét fælles sæt data for Daniel og Sofie:
 *   massage:active   → Active-JSON (massagen, der er i gang)
 *   massage:sessions → { id: Session-JSON }
 *   massage:wishes   → { owner | partner: Wish-JSON }
 *   massage:partner  → Partner-JSON (Sofies adgang; kun en hash af linket gemmes)
 */
const K = { active: "massage:active", sessions: "massage:sessions", wishes: "massage:wishes", partner: "massage:partner" };

/** Cookien fra Sofies link. Samme navn som i middleware.ts. */
export const MASSAGE_COOKIE = "dispos_massage";

export interface Partner {
  name: string;
  /** ISO */
  createdAt: string;
  /** Mangler, når adgangen er fjernet */
  tokenHash?: string;
  lastSeen?: string;
}

export interface Me {
  person: Person;
  name: string;
}

const parse = <T>(v: string | null | undefined): T | null => {
  if (!v) return null;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
};

export const getPartner = async () => parse<Partner>(await get(K.partner));

/** Hvem kalder? Daniel (Dispos-koden) eller Sofie (cookie fra linket). */
export async function massageUser(req: NextRequest): Promise<Me | null> {
  if (isOwnerHeader(req.headers.get("authorization"), process.env.DISPOS_PASSWORD)) return { person: "owner", name: "Daniel" };
  const token = req.cookies.get(MASSAGE_COOKIE)?.value;
  if (!token) return null;
  return partnerByToken(token);
}

export async function partnerByToken(token: string): Promise<Me | null> {
  if (!tokenLooksValid(token)) return null;
  const p = await getPartner();
  if (!p?.tokenHash || p.tokenHash !== hashToken(token)) return null;
  const now = new Date();
  if (!p.lastSeen || now.getTime() - Date.parse(p.lastSeen) > 3600_000) {
    await set(K.partner, JSON.stringify({ ...p, lastSeen: now.toISOString() })).catch(() => {});
  }
  return { person: "partner", name: p.name };
}

/** Nyt link til Sofie. Et evt. gammelt link holder op med at virke. */
export async function newPartnerLink(name: string): Promise<string> {
  const old = await getPartner();
  const token = newToken();
  const p: Partner = { name, createdAt: old?.createdAt ?? new Date().toISOString(), tokenHash: hashToken(token), ...(old?.lastSeen ? { lastSeen: old.lastSeen } : {}) };
  await set(K.partner, JSON.stringify(p));
  return token;
}

export async function revokePartner(): Promise<void> {
  const p = await getPartner();
  if (!p) return;
  const rest = { ...p };
  delete rest.tokenHash;
  await set(K.partner, JSON.stringify(rest));
}

export async function loadAll(): Promise<{ active: Active | null; sessions: Session[]; wishes: Partial<Record<Person, Wish>>; partner: Partner | null }> {
  const [a, s, w, p] = await Promise.all([get(K.active), hgetall(K.sessions), hgetall(K.wishes), get(K.partner)]);
  const sessions = Object.values(s)
    .map((v) => parse<Session>(v))
    .filter((x): x is Session => !!x)
    .sort((x, y) => y.startedAt.localeCompare(x.startedAt));
  const wishes: Partial<Record<Person, Wish>> = {};
  for (const person of ["owner", "partner"] as const) {
    const raw = parse<Wish>(w[person]);
    const clean = raw ? sanitizeWish(raw) : null;
    if (clean) wishes[person] = { ...clean, ...(raw?.updatedAt ? { updatedAt: raw.updatedAt } : {}) };
  }
  return { active: parseActive(parse(a)), sessions, wishes, partner: parse<Partner>(p) };
}

export const getActive = async () => parseActive(parse(await get(K.active)));
export const saveActive = (a: Active) => set(K.active, JSON.stringify(a));
/** Start kun, hvis der ikke allerede kører en massage. */
export const startActiveIfNone = (a: Active) => setIfAbsent(K.active, JSON.stringify(a));
export const clearActive = () => del(K.active);
export const saveSession = (s: Session) => hset(K.sessions, { [s.id]: JSON.stringify(s) });
export const deleteSession = (id: string) => hdel(K.sessions, id);
export const saveWish = (person: Person, w: Wish) => hset(K.wishes, { [person]: JSON.stringify(w) });
