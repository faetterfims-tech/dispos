import "server-only";
import { get as kvGet, setEx } from "../store";

/**
 * Klient til Eloverbliks Customer API.
 * Docs: https://api.eloverblik.dk/customerapi/index.html
 *
 * Refresh-token laves på eloverblik.dk → Log ind → (dit navn) → Datadeling → Opret token.
 * Det byttes til et adgangstoken, der gælder i 24 timer (gemmes i Redis i 23 timer).
 * Eloverblik svarer ofte langsomt eller med 503/429 i travle perioder — vi prøver igen et par gange.
 */
const BASE = "https://api.eloverblik.dk/customerapi/api";
const TOKEN_KEY = "strom:eltoken";

export class EloverblikError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function eloverblikConfigured(): boolean {
  return Boolean(refreshToken());
}

function refreshToken(): string {
  return (process.env.ELOVERBLIK_REFRESH_TOKEN ?? "").trim().replace(/^["']|["']$/g, "").replace(/^Bearer\s+/i, "").trim();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function raw(path: string, init: RequestInit & { bearer: string; timeoutMs?: number }): Promise<Response> {
  let last: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 45_000);
    try {
      const res = await fetch(BASE + path, {
        ...init,
        headers: { Authorization: `Bearer ${init.bearer}`, Accept: "application/json", "Content-Type": "application/json", ...(init.headers ?? {}) },
        cache: "no-store",
        signal: ctrl.signal,
      });
      if (res.status !== 429 && res.status !== 503 && res.status !== 502) return res;
      last = res;
    } catch (err) {
      if (attempt === 2) throw new EloverblikError(504, `Eloverblik svarede ikke (${(err as Error).name === "AbortError" ? "timeout" : (err as Error).message}).`);
    } finally {
      clearTimeout(timer);
    }
    await sleep(2000 * (attempt + 1));
  }
  throw new EloverblikError(last?.status ?? 503, `Eloverblik er travl lige nu (HTTP ${last?.status ?? "?"}). Prøver igen næste gang.`);
}

async function accessToken(): Promise<string> {
  const cached = await kvGet(TOKEN_KEY).catch(() => null);
  if (cached) return cached;
  const rt = refreshToken();
  if (!rt) throw new EloverblikError(500, "ELOVERBLIK_REFRESH_TOKEN er ikke sat i Vercel.");
  const res = await raw("/token", { method: "GET", bearer: rt });
  if (res.status === 401) throw new EloverblikError(401, "Eloverblik afviser refresh-tokenet. Lav et nyt på eloverblik.dk (Datadeling) og læg det i ELOVERBLIK_REFRESH_TOKEN.");
  if (!res.ok) throw new EloverblikError(res.status, `Eloverblik token: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: string };
  if (!body.result) throw new EloverblikError(502, "Eloverblik gav intet adgangstoken.");
  await setEx(TOKEN_KEY, body.result, 23 * 3600).catch(() => undefined);
  return body.result;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const bearer = await accessToken();
  const res = await raw(path, { ...init, bearer });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new EloverblikError(res.status, `Eloverblik ${path.split("/").slice(0, 4).join("/")}: HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  return (await res.json()) as T;
}

const body = (ids: string[]) => JSON.stringify({ meteringPoints: { meteringPoint: ids } });

export interface MeteringPoint {
  id: string;
  type: string;
  address: string;
  gridOperator: string | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function meteringPoints(): Promise<MeteringPoint[]> {
  const res = await call<{ result?: any[] }>("/meteringpoints/meteringpoints?includeAll=false");
  return (res.result ?? []).map((m) => ({
    id: String(m.meteringPointId),
    type: String(m.typeOfMP ?? ""),
    address: [m.streetName, m.buildingNumber].filter(Boolean).join(" ") + (m.cityName ? `, ${m.cityName}` : ""),
    gridOperator: m.gridOperatorName ?? null,
  }));
}

/** Rå svar fra gettimeseries. from/to: "ÅÅÅÅ-MM-DD" (to er ikke med). */
export async function timeSeries(ids: string[], from: string, to: string, aggregation: "Actual" | "Quarter" | "Hour" = "Actual"): Promise<any> {
  return call<any>(`/meterdata/gettimeseries/${from}/${to}/${aggregation}`, { method: "POST", body: body(ids) });
}

export async function charges(ids: string[]): Promise<any> {
  return call<any>("/meteringpoints/meteringpoint/getcharges", { method: "POST", body: body(ids) });
}
