import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyAction,
  buildPlan,
  clock,
  cue,
  defaultWish,
  ledger,
  nextMassage,
  owed,
  prepLeft,
  PREP_SEC,
  receiverOn,
  remainingPlanned,
  sanitizeWish,
  settle,
  sideAt,
  spokenDuration,
  startActive,
  totalElapsed,
  wishMinutes,
  zoneElapsed,
  zoneMax,
  ZONES,
  type Session,
} from "./core";

const T0 = 1_764_000_000_000;
const sec = (s: number) => s * 1000;

test("standardplanen er 45 min med alle 11 steder, og nakken har mest tid", () => {
  const w = defaultWish();
  assert.equal(wishMinutes(w), 45);
  assert.equal(w.zones.length, 11);
  assert.ok(w.zones.some((z) => z.zone === "overarme") && w.zones.some((z) => z.zone === "underarme"));
  const neck = ZONES.find((z) => z.id === "nakke")!;
  assert.ok(ZONES.every((z) => z.min <= neck.min));
});

test("tirsdag masseres Daniel, torsdag Sofie", () => {
  assert.equal(receiverOn("2026-12-01"), "owner"); // tirsdag
  assert.equal(receiverOn("2026-12-03"), "partner"); // torsdag
  assert.equal(receiverOn("2026-12-02"), null);
  assert.deepEqual(nextMassage("2026-12-01"), { date: "2026-12-01", receiver: "owner", daysAway: 0 });
  assert.deepEqual(nextMassage("2026-12-02"), { date: "2026-12-03", receiver: "partner", daysAway: 1 });
  assert.deepEqual(nextMassage("2026-12-04"), { date: "2026-12-08", receiver: "owner", daysAway: 4 });
});

test("ønsker renses: ukendte steder fjernes, 1–15 min pr. sted, højst 45 i alt, rækkefølge som ZONES", () => {
  const w = sanitizeWish({ zones: [{ zone: "nakke", min: 45 }, { zone: "fodder", min: 0.2 }, { zone: "hoved", min: 5 }, { zone: "ryg", min: "x" }], pressure: "hård", note: "  olie  " });
  assert.deepEqual(w, { zones: [{ zone: "fodder", min: 1 }, { zone: "nakke", min: 15 }], pressure: "mellem", note: "olie" });
  const big = sanitizeWish({ zones: [{ zone: "ryg", min: 15 }, { zone: "skuldre", min: 15 }, { zone: "nakke", min: 15 }, { zone: "laar", min: 15 }] })!;
  assert.equal(wishMinutes(big), 45);
  assert.deepEqual(sanitizeWish({ zones: [{ zone: "skuldre", min: 20 }] })!.zones, [{ zone: "skuldre", min: 15 }]);
  assert.equal(sanitizeWish({ zones: [] }), null);
  assert.equal(sanitizeWish(null), null);
});

test("gæld lægges oveni uden at sprænge grænsen, og summen passer", () => {
  const w = sanitizeWish({ zones: [{ zone: "ryg", min: 6 }, { zone: "nakke", min: 6 }, { zone: "haender", min: 3 }], pressure: "fast", note: "" })!;
  const { plan, extraSec } = buildPlan(w, 7 * 60 + 20); // 7 min 20 s → 7 min
  assert.equal(extraSec, 7 * 60);
  assert.equal(plan.reduce((s, p) => s + p.sec, 0), (15 + 7) * 60);
  assert.ok(plan.every((p) => p.sec <= zoneMax(p.zone) * 60));
  // Højst 30 min ekstra pr. gang og aldrig over 45 min i alt eller 15 pr. sted.
  const full = buildPlan(w, 3 * 3600);
  assert.equal(full.extraSec, 30 * 60);
  assert.equal(full.plan.reduce((s, p) => s + p.sec, 0), 45 * 60);
  // Standardplanen fylder allerede de 45 min: gælden venter til næste gang.
  assert.equal(buildPlan(defaultWish(), 3 * 3600).extraSec, 0);
});

test("steder over 10 min deles i 2 omgange — omgang 2 lige før nakken", () => {
  const w = sanitizeWish({ zones: [{ zone: "ryg", min: 4 }, { zone: "skuldre", min: 15 }, { zone: "haender", min: 2 }, { zone: "nakke", min: 6 }] })!;
  const { plan } = buildPlan(w, 0);
  assert.deepEqual(
    plan.map((p) => [p.zone, p.sec, p.set ?? 0]),
    [["ryg", 240, 0], ["skuldre", 450, 1], ["haender", 120, 0], ["skuldre", 450, 2], ["nakke", 360, 0]],
  );
  assert.equal(buildPlan(sanitizeWish({ zones: [{ zone: "skuldre", min: 10 }] }), 0).plan.length, 1);
  // Flere store steder: alle omgang 2 samlet før nakken
  const many = buildPlan(sanitizeWish({ zones: [{ zone: "laar", min: 12 }, { zone: "ryg", min: 11 }, { zone: "nakke", min: 8 }] }), 0).plan;
  assert.deepEqual(
    many.map((p) => [p.zone, p.sec, p.set ?? 0]),
    [["laar", 360, 1], ["ryg", 330, 1], ["laar", 360, 2], ["ryg", 330, 2], ["nakke", 480, 0]],
  );
});

test("timeren går selv videre, når tiden er gået — også uden at nogen trykker", () => {
  const w = sanitizeWish({ zones: [{ zone: "ryg", min: 2 }, { zone: "nakke", min: 3 }], pressure: "blid", note: "" })!;
  let a = startActive({ id: "x", receiver: "partner", wish: w, owedSec: 0, now: T0 });
  assert.equal(a.giver, "owner");
  assert.equal(remainingPlanned(a, T0), 300 + 2 * PREP_SEC); // 10 s klar før hvert sted

  // Pause i 60 s tæller ikke. (Ryggen starter efter 10 s klar-tid.)
  a = applyAction(a, "pause", T0 + sec(30), "d").active!;
  assert.equal(settle(a, T0 + sec(500), "d").changed, false);
  a = applyAction(a, "resume", T0 + sec(90), "d").active!;
  assert.equal(zoneElapsed(a, T0 + sec(100)), 30);

  // Ryggen slutter ved 190 s, så 10 s klar-tid, og nakken starter ved 200 s.
  const gap = settle(a, T0 + sec(195), "d").active!;
  assert.equal(gap.index, 1);
  assert.equal(prepLeft(gap, T0 + sec(195)), 5);
  assert.equal(zoneElapsed(gap, T0 + sec(195)), 0);
  const r = settle(a, T0 + sec(220), "d");
  assert.ok(r.changed && r.active);
  assert.equal(r.active!.index, 1);
  assert.equal(r.active!.done[0].sec, 120);
  assert.equal(zoneElapsed(r.active!, T0 + sec(220)), 20);
  assert.equal(totalElapsed(r.active!, T0 + sec(220)), 140);

  // Hele massagen forbi: gemmes automatisk.
  const end = settle(a, T0 + sec(2000), "2026-12-03");
  assert.equal(end.active, null);
  assert.equal(end.session!.sec, 300);
  assert.equal(end.session!.date, "2026-12-03");
});

test("+1 giver ekstra tid (op til grænsen), og det tæller i regnskabet", () => {
  let a = startActive({ id: "c", receiver: "owner", wish: sanitizeWish({ zones: [{ zone: "nakke", min: 9 }] }), owedSec: 0, now: T0 });
  a = applyAction(a, "extend", T0, "d").active!;
  a = applyAction(a, "extend", T0, "d").active!;
  assert.equal(a.plan[0].sec, 600);
  const end = settle(a, T0 + sec(3600), "d");
  assert.equal(end.session!.sec, 600);
  let s = startActive({ id: "s", receiver: "owner", wish: sanitizeWish({ zones: [{ zone: "skuldre", min: 15 }] }), owedSec: 0, now: T0 });
  s = applyAction(s, "extend", T0, "d").active!;
  assert.equal(s.plan[0].sec, 450); // en omgang er højst 7½ min
  // Fuld plan på 45 min: +1 gør ingenting
  const f = startActive({ id: "f", receiver: "owner", wish: null, owedSec: 0, now: T0 });
  assert.equal(applyAction(f, "extend", T0, "d").active!.plan[0].sec, f.plan[0].sec);
});

test("Videre og Afslut: en tom massage gemmes ikke", () => {
  let a = startActive({ id: "y", receiver: "owner", wish: null, owedSec: 0, now: T0 });
  a = applyAction(a, "next", T0 + sec(100), "d").active!; // 10 s klar + 90 s
  assert.equal(a.done[0].sec, 90);
  assert.equal(prepLeft(a, T0 + sec(100)), 10); // klar-tid før næste sted
  const r = applyAction(a, "finish", T0 + sec(113), "d"); // 3 s tæller ikke
  assert.equal(r.session!.sec, 90);
  const empty = startActive({ id: "z", receiver: "owner", wish: null, owedSec: 0, now: T0 });
  assert.equal(applyAction(empty, "finish", T0 + sec(2), "d").session, null);
  assert.deepEqual(applyAction(empty, "cancel", T0, "d"), { active: null, session: null });
  const short = applyAction(empty, "shorten", T0, "d").active!;
  assert.equal(short.plan[0].sec, 180);
  assert.equal(short.rev, 2);
});

test("sider: højre først, så venstre; ingen sider på ryg og skuldre", () => {
  assert.deepEqual(sideAt("fodder", 0, 180), { side: "hoejre", switchIn: 90 });
  assert.deepEqual(sideAt("fodder", 90, 180), { side: "venstre", switchIn: 90 });
  assert.equal(sideAt("ryg", 10, 240), null);
  assert.equal(sideAt("skuldre", 10, 240), null);
});

test("talte kommandoer", () => {
  assert.equal(spokenDuration(90), "halvandet minut");
  assert.equal(spokenDuration(60), "et minut");
  assert.equal(spokenDuration(150), "2 og et halvt minut");
  assert.equal(spokenDuration(360), "6 minutter");
  assert.equal(spokenDuration(30), "et halvt minut");
  assert.equal(cue({ zone: "fodder", sec: 180 }, "hoejre", "start", true), "Vi starter med højre fod i halvandet minut.");
  assert.equal(cue({ zone: "fodder", sec: 180 }, "venstre", "switch"), "Skift til venstre fod i halvandet minut.");
  assert.equal(cue({ zone: "nakke", sec: 360 }, null, "start"), "Næste: nakken i 6 minutter.");
  assert.equal(cue({ zone: "laegge", sec: 120 }, "hoejre", "start"), "Næste: højre læg i et minut.");
  assert.equal(cue({ zone: "skuldre", sec: 450, set: 2 }, null, "start"), "Næste: skuldrene igen, anden omgang, i 7 og et halvt minut.");
  assert.equal(cue({ zone: "laar", sec: 360, set: 1 }, "hoejre", "start"), "Næste: højre lår, første omgang, i 3 minutter.");
});

test("regnskabet: ekstra tid torsdag skal betales tilbage tirsdag", () => {
  const mk = (giver: "owner" | "partner", s: number): Session => ({ id: Math.random().toString(), date: "2026-12-01", receiver: giver === "owner" ? "partner" : "owner", giver, startedAt: "", zones: [], plannedSec: 1800, sec: s, extraSec: 0 });
  const l = ledger([mk("partner", 1800), mk("owner", 1800 + 480)]);
  assert.equal(l.diff, 480);
  assert.equal(owed(l, "owner"), 480);
  assert.equal(owed(l, "partner"), 0);
  assert.equal(buildPlan(sanitizeWish({ zones: [{ zone: "ryg", min: 6 }, { zone: "nakke", min: 6 }] }), owed(l, "owner")).extraSec, 480);
});

test("ur-format", () => {
  assert.equal(clock(75), "1:15");
  assert.equal(clock(3725), "1:02:05");
  assert.equal(clock(-3), "0:00");
});

test("10 s til at gøre klar ved start og mellem steder — kan springes over", () => {
  let a = startActive({ id: "p", receiver: "owner", wish: null, owedSec: 0, now: T0 });
  assert.equal(prepLeft(a, T0), 10);
  assert.equal(zoneElapsed(a, T0 + sec(5)), 0);
  a = applyAction(a, "skipPrep", T0 + sec(4), "d").active!;
  assert.equal(prepLeft(a, T0 + sec(4)), 0);
  assert.equal(zoneElapsed(a, T0 + sec(14)), 10);
  // Pause under klar-tid forlænger den
  let b = startActive({ id: "q", receiver: "owner", wish: null, owedSec: 0, now: T0 });
  b = applyAction(b, "pause", T0 + sec(3), "d").active!;
  b = applyAction(b, "resume", T0 + sec(60), "d").active!;
  assert.equal(prepLeft(b, T0 + sec(60)), 7);
});
