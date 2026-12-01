/**
 * Kroppen som én glat silhuet (set bagfra) for mand og kvinde.
 * Ren TypeScript (ingen React), så den kan testes og forhåndsvises.
 *
 * Omridset er håndplacerede punkter for højre halvdel, som spejles. Mellem
 * punkterne trækkes bløde kurver (Catmull-Rom → Bézier); "hjørner" (armhule,
 * skridt) holdes skarpe. Zonerne er enkle figurer, der klippes til silhuetten.
 */
import type { ZoneId } from "@/lib/massage/core";

export type Sex = "m" | "f";

type Pt = [number, number, 1?]; // x, y, hjørne
const CX = 100;

/* Højre halvdel fra toppen af hovedet og rundt til skridtet. */
const RIGHT: Record<Sex, Pt[]> = {
  m: [
    [100, 6], [110, 8], [116.5, 17], [118, 30], [116.5, 41], [112.5, 50], [108, 56],
    // hals og kappemuskel
    [108.5, 65], [111, 73], [122, 78.5], [134, 82.5], [143, 87],
    // skulder og arm (yderside)
    [149.5, 94], [152.5, 105], [152.5, 117], [153.5, 133], [154.5, 150], [155, 165], [157, 181], [157, 198], [155.5, 214],
    // hånd
    [157.5, 226], [159, 240], [157.5, 253], [152.5, 262], [147.5, 261], [145, 251], [145, 237], [146, 223],
    // arm (inderside) op til armhulen
    [145, 212], [144, 196], [142, 180], [141, 165], [140, 150], [138.5, 136], [136.5, 123, 1],
    // overkrop
    [134, 131], [132.5, 147], [128.5, 165], [127.5, 181], [130, 198], [134, 215], [135.5, 232],
    // ben (yderside)
    [135, 251], [133, 271], [129.5, 291], [125, 309], [122.5, 322], [124.5, 335], [125.5, 347], [123.5, 366], [119, 386], [115.5, 400],
    // fod (hæl)
    [116.5, 411], [120.5, 420], [119.5, 428], [112, 431], [105.5, 428.5], [103.5, 418],
    // ben (inderside)
    [104.5, 404], [105.5, 389], [106, 369], [107, 350], [106, 335], [105.5, 322], [104.5, 300], [103, 277], [101.8, 257], [100, 247, 1],
  ],
  f: [
    // hoved med knold
    [100, 3], [106, 4], [110.5, 9], [111.5, 14], [115.5, 22], [117, 33], [115.5, 43], [111.5, 51], [106.5, 56.5],
    [106.5, 65], [108, 73], [117, 77.5], [127, 81], [134.5, 85.5],
    [139.5, 92], [142, 102], [142.5, 113], [143.5, 129], [144.5, 148], [145, 163], [146.5, 179], [146.5, 197], [145.5, 213],
    [147.5, 225], [148.5, 238], [147, 250], [143, 257], [139, 256], [137.5, 246.5], [137.5, 234], [138.5, 222],
    [137.5, 212], [136.5, 196], [134.5, 180], [133.5, 164], [132.5, 148], [131, 134], [129.5, 122, 1],
    [127, 130], [125, 148], [120.5, 167], [121, 182], [126.5, 198], [132.5, 214], [135, 231],
    [134.5, 250], [132, 272], [127.5, 295], [122, 318], [123, 331], [124, 343], [121.5, 364], [116.5, 387], [113, 401],
    [114, 411], [117, 420.5], [115.5, 428], [108.5, 430], [103.5, 427.5], [103, 416],
    [104, 402], [105, 387], [105.5, 368], [106, 350], [105, 334], [104.5, 320], [103.5, 298], [102.3, 276], [101.2, 258], [100, 250, 1],
  ],
};

const fmt = (n: number) => String(Math.round(n * 10) / 10);

/** Lukket, glat sti gennem punkterne. Hjørnepunkter bevares skarpe. */
function smoothClosed(pts: Pt[]): string {
  // Start ved et hjørne, så hvert stykke går fra hjørne til hjørne.
  const start = pts.findIndex((p) => p[2]);
  const ring = [...pts.slice(start), ...pts.slice(0, start)];
  ring.push(ring[0]);
  let d = `M${fmt(ring[0][0])} ${fmt(ring[0][1])}`;
  for (let i = 0; i < ring.length - 1; i++) {
    const p1 = ring[i];
    const p2 = ring[i + 1];
    const p0 = p1[2] || i === 0 ? p1 : ring[i - 1];
    const p3 = p2[2] || i + 2 >= ring.length ? p2 : ring[i + 2];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(p2[0])} ${fmt(p2[1])}`;
  }
  return d + "Z";
}

function buildOutline(sex: Sex): string {
  const right = RIGHT[sex];
  // Venstre side: spejlet og i omvendt rækkefølge, uden midterpunkterne (top og skridt).
  const left: Pt[] = right
    .slice(1, -1)
    .reverse()
    .map(([x, y, c]) => (c ? [2 * CX - x, y, 1] : [2 * CX - x, y]) as Pt);
  return smoothClosed([...right, ...left]);
}

export interface ZoneShape {
  zone: ZoneId;
  d: string;
}

/** Halv bredde af "overkroppen" for zonerne, så armene ikke kommer med. */
const TORSO: Record<Sex, number> = { m: 36.5, f: 33 };
/** Hvor armen begynder (x) — lige uden for armhulen. */
const ARM: Record<Sex, number> = { m: 136.5, f: 129 };

function buildZones(sex: Sex): ZoneShape[] {
  const t = TORSO[sex];
  const L = CX - t;
  const R = CX + t;
  const rect = (x0: number, y0: number, x1: number, y1: number) => `M${x0} ${y0}H${x1}V${y1}H${x0}Z`;
  const gl = sex === "f" ? 254 : 251; // ballernes bund
  return [
    { zone: "nakke", d: rect(80, 54, 120, 79) },
    { zone: "skuldre", d: rect(40, 79, 160, 113) },
    { zone: "ryg", d: rect(L, 113, R, 165) },
    { zone: "laend", d: rect(L, 165, R, 200) },
    { zone: "baller", d: `M${L} 200H${R}V228C${R} ${gl} ${CX + 5} ${gl + 2} ${CX} ${gl - 8}C${CX - 5} ${gl + 2} ${L} ${gl} ${L} 228Z` },
    { zone: "laar", d: `M${L - 4} 228C${L} ${gl} ${CX - 5} ${gl + 2} ${CX} ${gl - 8}C${CX + 5} ${gl + 2} ${R} ${gl} ${R + 4} 228V322H${L - 4}Z` },
    { zone: "laegge", d: rect(60, 322, 140, 399) },
    { zone: "fodder", d: rect(60, 399, 140, 436) },
    // Armene: alt uden for overkroppen mellem skulderkappen og håndleddet.
    { zone: "overarme", d: rect(ARM[sex], 113, 175, 167) + rect(25, 113, 200 - ARM[sex], 167) },
    { zone: "underarme", d: rect(ARM[sex], 167, 175, 221) + rect(25, 167, 200 - ARM[sex], 221) },
    { zone: "haender", d: rect(138.5, 221, 175, 268) + rect(25, 221, 61.5, 268) },
  ];
}

/** Diskrete linjer: rygsøjle og balde-fold. */
function buildLines(sex: Sex): string[] {
  const gl = sex === "f" ? 254 : 251;
  return [`M${CX} 86C${CX} 130 ${CX} 165 ${CX} 204`, `M${CX} 212L${CX} ${gl - 9}`];
}

/** Område, der farves lidt mørkere som hår (kun kvinden). */
const HAIR: Record<Sex, string | null> = { m: null, f: "M80 0H120V47C112 50 88 50 80 47Z" };

export interface BodyShape {
  outline: string;
  zones: ZoneShape[];
  lines: string[];
  hair: string | null;
}

const cache: Partial<Record<Sex, BodyShape>> = {};
export const bodyShape = (sex: Sex): BodyShape =>
  (cache[sex] ??= { outline: buildOutline(sex), zones: buildZones(sex), lines: buildLines(sex), hair: HAIR[sex] });
