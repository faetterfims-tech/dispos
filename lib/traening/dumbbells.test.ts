import { test } from "node:test";
import assert from "node:assert/strict";
import { afterTest, availableKg, nextKg, sanitizeDumbbells, snapKg, startWeight } from "./loads";
import { suggest } from "./logic";
import { exerciseById } from "./program";

const d = { min: 2, max: 20, step: 2.5 };

test("tilgængelige vægte og afrunding", () => {
  assert.deepEqual(availableKg(d), [2, 4.5, 7, 9.5, 12, 14.5, 17, 19.5, 20]);
  assert.equal(snapKg(10, d), 9.5);
  assert.equal(snapKg(1, d), 2);
  assert.equal(snapKg(50, d), 20);
  assert.equal(snapKg(10, null), 10);
  assert.equal(nextKg(9.5, d, 1), 12);
  assert.equal(nextKg(20, d, 1), 20);
  assert.equal(nextKg(2, d, -1), 2);
  assert.equal(nextKg(10, null, 1), 12);
});

test("validering", () => {
  assert.deepEqual(sanitizeDumbbells({ min: 2, max: 24, step: 2 }), { min: 2, max: 24, step: 2 });
  assert.equal(sanitizeDumbbells({ min: 10, max: 5, step: 2 }), null);
  assert.equal(sanitizeDumbbells({ min: 2, max: 24, step: 0 }), null);
  assert.equal(sanitizeDumbbells("x"), null);
});

test("startvægt holder sig inden for håndvægtene", () => {
  const goblet = exerciseById("goblet")!;
  const small = { min: 2, max: 8, step: 1 };
  assert.ok(startWeight(goblet, { bodyKg: 85, dumbbells: small }) <= 8);
  const side = exerciseById("sideloeft")!;
  assert.equal(startWeight(side, { bodyKg: 85, dumbbells: { min: 3, max: 20, step: 1 } }), 3);
});

test("progression bruger næste mulige vægt, og stopper ved de tungeste", () => {
  const roning = exerciseById("roning")!;
  const last = { id: "roning", sets: Array.from({ length: 4 }, () => ({ kg: 9.5, reps: 12 })) };
  assert.equal(suggest(roning, last, { dumbbells: d }).sets[0].kg, 12);
  const atMax = { id: "roning", sets: Array.from({ length: 4 }, () => ({ kg: 20, reps: 12 })) };
  const s = suggest(roning, atMax, { dumbbells: d });
  assert.equal(s.sets[0].kg, 20);
  assert.equal(s.sets[0].reps, 13);
  assert.match(s.hint, /tungeste/);
  const tooHeavy = { id: "roning", sets: Array.from({ length: 4 }, () => ({ kg: 12, reps: 5 })) };
  assert.ok([2, 4.5, 7, 9.5].includes(suggest(roning, tooHeavy, { dumbbells: d }).sets[0].kg));
});

test("testsæt på de tungeste vægte giver flere gentagelser", () => {
  const curl = exerciseById("curl")!;
  const r = afterTest(curl, 10, 20, { min: 2, max: 10, step: 2 });
  assert.equal(r.kg, 10);
  assert.ok(r.reps > curl.target[1]);
});
