/**
 * Tegner en mande- og en kvindekrop set bagfra som SVG-stier, delt op i
 * massagezoner. Ren TypeScript (ingen React), så den kan testes og forhåndsvises.
 *
 * Kroppen bygges af glatte omrids (Catmull-Rom gennem kontrolpunkter), som
 * skæres i vandrette bånd: skuldre, ryg, lænd, baller, lår, lægge osv.
 */
import type { ZoneId } from "@/lib/massage/core";

export type Sex = "m" | "f";

export interface BodyPart {
  key: string;
  zone: ZoneId | null;
  kind: "skin" | "hair" | "line";
  d: string;
}

type P = [number, number]; // [y, værdi]

/** Glat kurve gennem kontrolpunkter [y, v] → værdi ved y (Catmull-Rom på y). */
function curve(points: P[]): (y: number) => number {
  return (y: number) => {
    if (y <= points[0][0]) return points[0][1];
    const last = points[points.length - 1];
    if (y >= last[0]) return last[1];
    let i = 0;
    while (points[i + 1][0] < y) i++;
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const t = (y - p1[0]) / (p2[0] - p1[0]);
    // Catmull-Rom med ujævne afstande håndteres groft ved at skalere tangenterne.
    const m1 = ((p2[1] - p0[1]) / (p2[0] - p0[0] || 1)) * (p2[0] - p1[0]);
    const m2 = ((p3[1] - p1[1]) / (p3[0] - p1[0] || 1)) * (p2[0] - p1[0]);
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
  };
}

const r = (n: number) => Math.round(n * 10) / 10;
const CX = 100;

/** Punkter fra y0 til y1 (inkl.) med fast trin. */
function ys(y0: number, y1: number, step = 2): number[] {
  const out: number[] = [];
  const dir = y1 >= y0 ? 1 : -1;
  for (let y = y0; dir > 0 ? y < y1 : y > y1; y += step * dir) out.push(y);
  out.push(y1);
  return out;
}

const poly = (pts: [number, number][]) => "M" + pts.map(([x, y]) => `${r(x)} ${r(y)}`).join("L") + "Z";

/** Symmetrisk bånd af en krop med halv bredde w(y) mellem y0 og y1. */
function band(w: (y: number) => number, y0: number, y1: number): string {
  const right = ys(y0, y1).map((y) => [CX + w(y), y] as [number, number]);
  const left = ys(y1, y0).map((y) => [CX - w(y), y] as [number, number]);
  return poly([...right, ...left]);
}

/** Et lem mellem inder- og yderkant (afstand fra midten), højre side; spejles med side = -1. */
function limb(inner: (y: number) => number, outer: (y: number) => number, y0: number, y1: number, side: 1 | -1): string {
  const o = ys(y0, y1).map((y) => [CX + side * outer(y), y] as [number, number]);
  const i = ys(y1, y0).map((y) => [CX + side * inner(y), y] as [number, number]);
  return poly([...o, ...i]);
}

interface Spec {
  torso: P[];
  armCx: P[];
  armW: P[];
  armTop: number;
  handW: P[];
  legOuter: P[];
  legInner: P[];
  footOuter: P[];
  footInner: P[];
  neck: string;
  head: { cy: number; rx: number; ry: number };
}

const SPECS: Record<Sex, Spec> = {
  m: {
    torso: [[74, 12], [79, 20], [85, 31], [92, 41], [100, 45.5], [110, 45.5], [125, 43], [150, 39], [172, 36], [192, 39], [212, 43], [232, 43], [246, 40]],
    armCx: [[82, 46.5], [110, 51.5], [140, 55.5], [168, 58], [200, 61], [230, 63]],
    armW: [[82, 10.5], [98, 11.5], [122, 9.6], [150, 8], [168, 7], [190, 7], [230, 5]],
    armTop: 81,
    handW: [[228, 5], [236, 6.8], [247, 7], [256, 5.6], [263, 2]],
    legOuter: [[212, 43], [236, 43], [262, 40], [290, 35], [318, 27.5], [340, 29], [362, 25.5], [392, 17]],
    legInner: [[236, 2], [250, 2.5], [266, 4], [290, 7], [318, 10], [340, 9], [362, 10], [392, 11.5]],
    footOuter: [[390, 17], [402, 21], [414, 22.5], [424, 21.5]],
    footInner: [[390, 11.5], [402, 8.5], [414, 7.5], [424, 8.5]],
    neck: "M89 46C90 60 88 70 85 82L115 82C112 70 110 60 111 46Z",
    head: { cy: 34, rx: 16, ry: 20 },
  },
  f: {
    torso: [[74, 10], [79, 16], [85, 25], [92, 33], [100, 36.5], [110, 36.5], [125, 34.5], [150, 30], [172, 27], [192, 34], [212, 43], [232, 44.5], [246, 41]],
    armCx: [[83, 39.5], [110, 43.5], [140, 46.5], [168, 49.5], [200, 52], [230, 54]],
    armW: [[83, 8.6], [98, 9.2], [122, 7.6], [150, 6.4], [168, 5.6], [190, 5.4], [230, 4.1]],
    armTop: 82,
    handW: [[228, 4.1], [236, 5.8], [247, 6], [255, 4.8], [261, 1.8]],
    legOuter: [[212, 43], [236, 44.5], [262, 40.5], [290, 34], [318, 25.5], [340, 26.5], [362, 23], [392, 15]],
    legInner: [[236, 2], [250, 2.5], [266, 3.5], [290, 6], [318, 8.5], [340, 8], [362, 9], [392, 10.5]],
    footOuter: [[390, 15], [402, 18.5], [413, 19.5], [422, 18.5]],
    footInner: [[390, 10.5], [402, 8], [413, 7.2], [422, 8]],
    neck: "M91 46C92 60 90 70 88 82L112 82C110 70 108 60 109 46Z",
    head: { cy: 35, rx: 15, ry: 19 },
  },
};

/** Afgrænsning af zonerne på kroppen (y-værdier). */
const Y = { shoulderTop: 74, back: 104, lowBack: 160, glutes: 196, glutesEnd: 246, knee: 318, ankle: 391, wrist: 228, deltoid: 110 };

function build(sex: Sex): BodyPart[] {
  const s = SPECS[sex];
  const tw = curve(s.torso);
  const acx = curve(s.armCx);
  const aw0 = curve(s.armW);
  // Rund top på armen (skulderkappen).
  const capH = 13;
  const aw = (y: number) => {
    const w = aw0(y);
    if (y >= s.armTop + capH) return w;
    const t = (s.armTop + capH - y) / capH;
    return w * Math.sqrt(Math.max(0, 1 - t * t));
  };
  const hw = curve(s.handW);
  const lo = curve(s.legOuter);
  const li = curve(s.legInner);
  const fo = curve(s.footOuter);
  const fi = curve(s.footInner);

  const parts: BodyPart[] = [];
  const add = (key: string, zone: ZoneId | null, d: string, kind: BodyPart["kind"] = "skin") => parts.push({ key, zone, kind, d });

  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "h" : "v";
    const inner = (y: number) => acx(y) - aw(y);
    const outer = (y: number) => acx(y) + aw(y);
    // Skulderkappe (deltamusklen) hører til skuldrene, resten af armen er neutral.
    add(`delt-${tag}`, "skuldre", limb(inner, outer, s.armTop, Y.deltoid, side));
    add(`arm-${tag}`, null, limb(inner, outer, Y.deltoid, Y.wrist, side));
    // Hånd: lidt længere ude end håndleddet.
    const hcx = (y: number) => acx(Y.wrist) + (y - Y.wrist) * 0.12;
    add(`hand-${tag}`, "haender", limb((y) => hcx(y) - hw(y), (y) => hcx(y) + hw(y), Y.wrist, s.handW[s.handW.length - 1][0], side));

    // Ben: lår og lægge.
    add(`thigh-${tag}`, "laar", limb(li, lo, 232, Y.knee, side));
    add(`calf-${tag}`, "laegge", limb(li, lo, Y.knee, Y.ankle, side));
    // Fod (hæl set bagfra) med rund bund.
    const fEnd = s.footOuter[s.footOuter.length - 1][0];
    const o = ys(Y.ankle - 1, fEnd, 1.5).map((y) => [CX + side * fo(y), y] as [number, number]);
    const i = ys(fEnd, Y.ankle - 1, 1.5).map((y) => [CX + side * fi(y), y] as [number, number]);
    const mid = CX + (side * (fo(fEnd) + fi(fEnd))) / 2;
    const foot =
      "M" + o.map(([x, y]) => `${r(x)} ${r(y)}`).join("L") +
      `Q${r(mid)} ${r(fEnd + 9)} ${r(i[0][0])} ${r(i[0][1])}` +
      "L" + i.map(([x, y]) => `${r(x)} ${r(y)}`).join("L") + "Z";
    add(`foot-${tag}`, "fodder", foot);
  }

  // Overkrop i bånd.
  add("skuldre", "skuldre", band(tw, Y.shoulderTop, Y.back));
  add("ryg", "ryg", band(tw, Y.back, Y.lowBack));
  add("laend", "laend", band(tw, Y.lowBack, Y.glutes));
  // Baller: bånd med rund bund og en balde-fold i midten.
  {
    const right = ys(Y.glutes, Y.glutesEnd).map((y) => [CX + tw(y), y] as [number, number]);
    const left = ys(Y.glutesEnd, Y.glutes).map((y) => [CX - tw(y), y] as [number, number]);
    const w = tw(Y.glutesEnd);
    const bottom = sex === "f" ? 258 : 255;
    const d =
      "M" + right.map(([x, y]) => `${r(x)} ${r(y)}`).join("L") +
      `C${r(CX + w - 2)} ${bottom} ${CX + 10} ${bottom + 1} ${CX + 1} ${bottom - 5}` +
      `L${CX - 1} ${bottom - 5}` +
      `C${CX - 10} ${bottom + 1} ${r(CX - w + 2)} ${bottom} ${r(left[0][0])} ${r(left[0][1])}` +
      "L" + left.map(([x, y]) => `${r(x)} ${r(y)}`).join("L") + "Z";
    add("baller", "baller", d);
  }

  add("nakke", "nakke", s.neck);

  // Hoved og hår.
  const { cy, rx, ry } = s.head;
  add("ear-h", null, `M${CX + rx - 1} ${cy - 2}a3.2 6 0 1 1 0 11Z`);
  add("ear-v", null, `M${CX - rx + 1} ${cy - 2}a3.2 6 0 1 0 0 11Z`);
  add("head", null, `M${CX - rx} ${cy}a${rx} ${ry} 0 1 1 ${2 * rx} 0a${rx} ${ry} 0 1 1 ${-2 * rx} 0Z`);
  if (sex === "m") {
    // Kort hår, der slutter lidt over nakken.
    const yb = cy + 9;
    const xo = rx * Math.sqrt(1 - ((yb - cy) / ry) ** 2) + 0.6;
    add("hair", null, `M${r(CX - xo)} ${yb}A${rx + 0.6} ${ry + 0.6} 0 1 1 ${r(CX + xo)} ${yb}Q${CX} ${yb + 6} ${r(CX - xo)} ${yb}Z`, "hair");
  } else {
    // Sat op i en knold — så nakken er fri til massage.
    const yb = cy + 11;
    const xo = rx * Math.sqrt(1 - ((yb - cy) / ry) ** 2) + 1;
    add("hair", null, `M${r(CX - xo)} ${yb}A${rx + 1} ${ry + 1} 0 1 1 ${r(CX + xo)} ${yb}Q${CX + 4} ${yb + 3} ${CX} ${yb + 6}Q${CX - 4} ${yb + 3} ${r(CX - xo)} ${yb}Z`, "hair");
    add("bun", null, `M${CX - 9} ${cy - 17}a9 8 0 1 1 18 0a9 8 0 1 1 -18 0Z`, "hair");
  }

  // Detaljer: rygsøjle, skulderblade, balde-kløft.
  const sb = sex === "m" ? 26 : 21;
  add("spine", null, `M${CX} 84C${CX} 120 ${CX} 160 ${CX} 196`, "line");
  add("blade-h", null, `M${CX + 9} 108C${CX + sb - 6} 112 ${CX + sb + 2} 122 ${CX + sb - 2} 140`, "line");
  add("blade-v", null, `M${CX - 9} 108C${CX - sb + 6} 112 ${CX - sb - 2} 122 ${CX - sb + 2} 140`, "line");
  add("cleft", null, `M${CX} 204L${CX} ${sex === "f" ? 252 : 249}`, "line");
  add("dimples", null, `M${CX - 11} 186a1.5 1.5 0 1 0 .1 0M${CX + 11} 186a1.5 1.5 0 1 0 .1 0`, "line");
  return parts;
}

const cache: Partial<Record<Sex, BodyPart[]>> = {};
export const bodyParts = (sex: Sex) => (cache[sex] ??= build(sex));

/** Hvor zonens "midte" er (til etiketter / pile). */
export const ZONE_ANCHOR: Record<ZoneId, [number, number]> = {
  nakke: [100, 64],
  skuldre: [100, 90],
  ryg: [100, 132],
  laend: [100, 178],
  baller: [100, 222],
  laar: [100, 278],
  laegge: [100, 352],
  fodder: [100, 408],
  haender: [100, 246],
};
