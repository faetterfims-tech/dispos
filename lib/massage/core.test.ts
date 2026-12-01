import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAction, buildPlan, clock, defaultWish, ledger, nextMassage, owed, receiverOn, remainingPlanned, sanitizeWish, startActive, totalElapsed, wishMinutes, zoneElapsed, ZONES, type Session } from "./core";

const T0 = 1_764_000_000_000;
const sec = (s: number) => s * 1000;

test("standardplanen er 30 min, og nakken har mest tid", () => {
  const w = defaultWish();
  assert.equal(wishMinutes(w), 30);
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

test("ønsker renses: ukendte zoner fjernes, minutter holdes inden for 1–30, rækkefølge som ZONES", () => {
  const w = sanitizeWish({ zones: [{ zone: "nakke", min: 45 }, { zone: "fodder", min: 0.2 }, { zone: "hoved", min: 5 }, { zone: "ryg", min: "x" }], pressure: "hård", note: "  olie  " });
  assert.deepEqual(w, { zones: [{ zone: "fodder", min: 1 }, { zone: "nakke", min: 30 }], pressure: "mellem", note: "olie" });
  assert.equal(sanitizeWish({ zones: [] }), null);
  assert.equal(sanitizeWish(null), null);
});

test("gæld lægges oven i planen og fordeles, så summen passer", () => {
  const w = sanitizeWish({ zones: [{ zone: "ryg", min: 10 }, { zone: "nakke", min: 10 }, { zone: "haender", min: 5 }], pressure: "fast", note: "" })!;
  const { plan, extraSec } = buildPlan(w, 7 * 60 + 20); // 7 min 20 s → 7 min
  assert.equal(extraSec, 7 * 60);
  assert.equal(plan.reduce((s, p) => s + p.sec, 0), (25 + 7) * 60);
  assert.ok(plan.every((p, i) => p.sec >= w.zones[i].min * 60));
  // højst 30 min ekstra pr. gang
  assert.equal(buildPlan(w, 3 * 3600).extraSec, 30 * 60);
  assert.equal(buildPlan(null, 0).plan.length, ZONES.length);
});

test("timeren: zoner, pause og næste", () => {
  const w = sanitizeWish({ zones: [{ zone: "ryg", min: 2 }, { zone: "nakke", min: 3 }], pressure: "blid", note: "" })!;
  let a = startActive({ id: "x", receiver: "partner", wish: w, owedSec: 0, now: T0 });
  assert.equal(a.giver, "owner");
  assert.equal(remainingPlanned(a, T0), 300);

  // 30 s, pause i 60 s, fortsæt — pausen tæller ikke
  a = applyAction(a, "pause", T0 + sec(30), "d").active!;
  assert.equal(zoneElapsed(a, T0 + sec(90)), 30);
  a = applyAction(a, "resume", T0 + sec(90), "d").active!;
  assert.equal(zoneElapsed(a, T0 + sec(100)), 40);

  // giver 30 s ekstra på ryggen, så videre
  a = applyAction(a, "next", T0 + sec(60 + 150), "d").active!;
  assert.equal(a.index, 1);
  assert.equal(a.done[0].sec, 150);
  a = applyAction(a, "extend", T0 + sec(220), "d").active!;
  assert.equal(a.plan[1].sec, 240);
  assert.equal(totalElapsed(a, T0 + sec(270)), 150 + 60);

  const r = applyAction(a, "next", T0 + sec(210 + 240), "2026-12-03");
  assert.equal(r.active, null);
  assert.ok(r.session);
  assert.equal(r.session!.sec, 150 + 240);
  assert.equal(r.session!.plannedSec, 120 + 240);
  assert.equal(r.session!.date, "2026-12-03");
  assert.equal(r.session!.giver, "owner");
});

test("afslut midt i: resten tæller ikke, og en helt tom massage gemmes ikke", () => {
  let a = startActive({ id: "y", receiver: "owner", wish: null, owedSec: 0, now: T0 });
  a = applyAction(a, "next", T0 + sec(200), "d").active!;
  const r = applyAction(a, "finish", T0 + sec(203), "d"); // 3 s på lægge tæller ikke
  assert.equal(r.session!.sec, 200);
  assert.equal(r.session!.zones[1].sec, 0);

  const empty = startActive({ id: "z", receiver: "owner", wish: null, owedSec: 0, now: T0 });
  assert.equal(applyAction(empty, "finish", T0 + sec(2), "d").session, null);
  assert.deepEqual(applyAction(empty, "cancel", T0, "d"), { active: null, session: null });
});

test("forkortning stopper ved 1 min, og rev tæller op", () => {
  let a = startActive({ id: "s", receiver: "owner", wish: sanitizeWish({ zones: [{ zone: "nakke", min: 2 }] }), owedSec: 0, now: T0 });
  a = applyAction(a, "shorten", T0, "d").active!;
  a = applyAction(a, "shorten", T0, "d").active!;
  assert.equal(a.plan[0].sec, 60);
  assert.equal(a.rev, 3);
});

test("regnskabet: ekstra tid torsdag skal betales tilbage tirsdag", () => {
  const mk = (giver: "owner" | "partner", s: number): Session => ({ id: Math.random().toString(), date: "2026-12-01", receiver: giver === "owner" ? "partner" : "owner", giver, startedAt: "", zones: [], plannedSec: 1800, sec: s, extraSec: 0 });
  const l = ledger([mk("partner", 1800), mk("owner", 1800 + 480)]);
  assert.equal(l.diff, 480);
  assert.equal(owed(l, "owner"), 480); // Sofie skylder Daniel 8 min
  assert.equal(owed(l, "partner"), 0);
  assert.equal(buildPlan(null, owed(l, "owner")).extraSec, 480);
});

test("ur-format", () => {
  assert.equal(clock(75), "1:15");
  assert.equal(clock(3725), "1:02:05");
  assert.equal(clock(-3), "0:00");
});
