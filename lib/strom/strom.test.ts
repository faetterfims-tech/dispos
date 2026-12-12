import assert from "node:assert/strict";
import test from "node:test";
import { monthlySubscriptions, slotPrices, summarizeDay, tariffsForDay } from "./calc";
import { elafgift } from "./elafgift";
import { gridCKind, isProductionTariff, mergeIntoDays, mergeTariffHistory, parseCharges, parseDatahubPricelist, parseGridCTariffs, parseTimeSeries, spotIntoDays } from "./parse";
import { dayMinutes, dayStart } from "./time";
import { DEFAULT_SETTINGS, type MeterDay, type TariffPeriod } from "./types";

const close = (a: number | null, b: number, eps = 1e-9) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test("elafgift følger satserne", () => {
  assert.equal(elafgift("2025-06-01"), 0.72);
  assert.equal(elafgift("2026-12-11"), 0.008);
  assert.equal(elafgift("2023-03-01"), 0.008);
  assert.equal(elafgift("2023-08-01"), 0.697);
  assert.equal(elafgift("2028-01-01"), null);
});

test("dage med sommertid har 23 og 25 timer", () => {
  assert.equal(dayMinutes("2026-03-29"), 23 * 60);
  assert.equal(dayMinutes("2026-10-25"), 25 * 60);
  assert.equal(dayMinutes("2026-12-11"), 24 * 60);
  assert.equal(new Date(dayStart("2026-12-11")).toISOString(), "2026-12-10T23:00:00.000Z");
});

const hourly = (v: (h: number) => number) => Array.from({ length: 24 }, (_, h) => v(h));

const periods: TariffPeriod[] = [
  { name: "Nettarif C time", owner: "579", from: "2026-10-01", to: null, prices: hourly((h) => (h >= 17 && h < 21 ? 0.6 : 0.2)) },
  { name: "Nettarif C time", owner: "579", from: "2026-04-01", to: "2026-10-01", prices: hourly(() => 0.1) },
  { name: "Systemtarif", owner: "5790000432752", from: "2026-01-01", to: null, prices: [0.07] },
  { name: "Elafgift", owner: "5790000432752", from: "2026-01-01", to: null, prices: [0.008] },
];

test("tariffer vælges efter dato, og ældste periode bruges som skøn bagud", () => {
  const dec = tariffsForDay(periods, "2026-12-11");
  assert.equal(dec.grid.length, 2);
  assert.equal(dec.tax.length, 1);
  assert.equal(dec.est, false);
  const old = tariffsForDay(periods, "2025-12-11");
  assert.equal(old.est, true);
});

test("pris pr. kvarter = (spot + tariffer + afgift + tillæg) × 1,25", () => {
  const spot = { r: 15, p: new Array(96).fill(1.0) };
  const { slots } = slotPrices("2026-12-11", spot, periods, { ...DEFAULT_SETTINGS, markup: 0.02 });
  assert.equal(slots.length, 96);
  close(slots[0].total, (1 + 0.2 + 0.07 + 0.008 + 0.02) * 1.25);
  close(slots[18 * 4].total, (1 + 0.6 + 0.07 + 0.008 + 0.02) * 1.25);
  // Elafgift fra tabellen, ikke dobbelt
  close(slots[0].tax, 0.008);
});

test("timepriser bruges til alle fire kvarterer", () => {
  const spot = { r: 60, p: hourly((h) => h) };
  const { slots } = slotPrices("2026-12-11", spot, [], DEFAULT_SETTINGS);
  close(slots[5 * 4 + 3].spot, 5);
});

test("dagens udgift lægger kvarterpriser sammen pr. måleinterval", () => {
  const spot = { r: 15, p: new Array(96).fill(0).map((_, i) => (i % 4) * 0.1) }; // 0, .1, .2, .3 → snit .15
  const meter: MeterDay = { r: 60, i: new Array(24).fill(1), x: new Array(24).fill(0.5) };
  const [kwh, cost, exp, rev, est, missing] = summarizeDay("2026-12-11", meter, spot, [], DEFAULT_SETTINGS);
  assert.equal(kwh, 24);
  close(cost, 24 * (0.15 + 0.008) * 1.25, 0.01);
  assert.equal(exp, 12);
  close(rev, 12 * 0.15, 0.01);
  assert.equal(est, 0);
  assert.equal(missing, 0);
});

test("mangler spotprisen, tælles intervallet som manglende", () => {
  const meter: MeterDay = { r: 60, i: [1, ...new Array(23).fill(0)] };
  const s = summarizeDay("2026-12-11", meter, null, [], DEFAULT_SETTINGS);
  assert.equal(s[1], 0);
  assert.equal(s[5], 1);
});

const tsBody = {
  result: [
    {
      success: true,
      id: "571",
      MyEnergyData_MarketDocument: {
        TimeSeries: [
          {
            businessType: "A04",
            MarketEvaluationPoint: { mRID: { name: "571" } },
            Period: [
              {
                resolution: "PT15M",
                timeInterval: { start: "2026-12-10T23:00:00Z", end: "2026-12-11T23:00:00Z" },
                Point: [
                  { position: "1", "out_Quantity.quantity": "0.250", "out_Quantity.quality": "A04" },
                  { position: "96", "out_Quantity.quantity": "1.5", "out_Quantity.quality": "A04" },
                ],
              },
            ],
          },
        ],
      },
    },
    { success: false, id: "572", errorText: "NoValidMeteringPoint" },
  ],
};

test("gettimeseries læses og lægges i lokale dage", () => {
  const { points, errors } = parseTimeSeries(tsBody);
  assert.equal(points.length, 2);
  assert.equal(errors.length, 1);
  const days = new Map<string, MeterDay>();
  const touched = mergeIntoDays(points, "i", days);
  assert.deepEqual([...touched], ["2026-12-11"]);
  const d = days.get("2026-12-11")!;
  assert.equal(d.r, 15);
  assert.equal(d.i.length, 96);
  assert.equal(d.i[0], 0.25);
  assert.equal(d.i[95], 1.5);
  assert.equal(d.i[1], null);
});

test("skift fra time- til kvarterdata bevarer den anden serie", () => {
  const days = new Map<string, MeterDay>([["2026-12-11", { r: 60, i: new Array(24).fill(null), x: new Array(24).fill(2) }]]);
  mergeIntoDays(parseTimeSeries(tsBody).points, "i", days);
  const d = days.get("2026-12-11")!;
  assert.equal(d.r, 15);
  assert.equal(d.x!.length, 96);
  assert.equal(d.x![0], 0.5);
});

test("spotpriser fordeles på lokale dage i kr/kWh", () => {
  const start = dayStart("2026-12-11");
  const recs = Array.from({ length: 96 }, (_, i) => ({ ms: start + i * 900_000, dkkPerMWh: 1117.21349 }));
  const days = spotIntoDays(recs, 15);
  const d = days.get("2026-12-11")!;
  assert.equal(d.p.length, 96);
  close(d.p[0], 1.117213, 1e-6);
});

test("getcharges læses til perioder og abonnementer", () => {
  const body = {
    result: [
      {
        success: true,
        result: {
          subscriptions: [{ name: "Net abo C forbrug", owner: "579", price: 30, quantity: 1, periodType: "P1M", validFromDate: "2026-01-01T00:00:00Z" }],
          fees: [],
          tariffs: [
            { name: "Nettarif C time", owner: "579", periodType: "P1H", validFromDate: "2026-09-30T22:00:00.000Z", validToDate: null, prices: [{ position: "2", price: 0.2 }, { position: "1", price: 0.1 }] },
          ],
        },
      },
    ],
  };
  const r = parseCharges(body);
  assert.equal(r.periods[0].from, "2026-10-01");
  assert.deepEqual(r.periods[0].prices, [0.1, 0.2]);
  assert.equal(r.subscriptions.length, 1);
  assert.equal(monthlySubscriptions({ periods: [], subscriptions: r.subscriptions, fetchedAt: "", history: "none" }, DEFAULT_SETTINGS), 37.5);
});

test("DatahubPricelist-historik flettes under de aktuelle perioder", () => {
  const recs = [
    { ValidFrom: "2026-04-01T00:00:00", ValidTo: "2026-10-01T00:00:00", Price1: 0.1, Price2: null },
    { ValidFrom: "2026-10-01T00:00:00", ValidTo: null, Price1: 0.2, Price2: 0.3, ...Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`Price${i + 3}`, 0.2])) },
  ];
  const hist = parseDatahubPricelist(recs, "Nettarif C time", "579");
  assert.deepEqual(hist[0].prices, [0.1]);
  assert.equal(hist[1].prices.length, 24);
  const merged = mergeTariffHistory([{ name: "Nettarif C time", owner: "579", from: "2026-10-01", to: null, prices: [0.5] }], hist);
  assert.equal(merged.length, 2);
  assert.equal(merged[1].from, "2026-04-01");
  assert.equal(merged[1].to, "2026-10-01");
});

test("netselskabets C-tarif: genkender tarif og rabat, ikke lokal kollektiv eller indfødning", () => {
  assert.equal(gridCKind("Nettarif C"), "tariff");
  assert.equal(gridCKind("Nettarif C time"), "tariff");
  assert.equal(gridCKind("Rabat på Nettarif C -  KONSTANT Net A/S"), "rebate");
  assert.equal(gridCKind("Rabat Nettarif C - KONSTANT Net A/S"), "rebate");
  assert.equal(gridCKind("Nettarif C lokal kollektiv"), null);
  assert.equal(gridCKind("Rabat Nettarif C lokal kollektiv"), null);
  assert.equal(gridCKind("Nettarif indfødning C"), null);
  assert.equal(gridCKind("Nettarif B lav"), null);
});

test("netselskabets C-tarif: skiftende navne bliver én tarif uden overlap", () => {
  const row = (Note: string, ValidFrom: string, ValidTo: string | null, p: number) => ({
    Note,
    ValidFrom: `${ValidFrom}T00:00:00`,
    ValidTo: ValidTo ? `${ValidTo}T00:00:00` : null,
    ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`Price${i + 1}`, i >= 17 && i < 21 ? p * 3 : p])),
  });
  const out = parseGridCTariffs(
    [
      row("Nettarif C time", "2026-01-01", "2026-04-01", 0.06),
      row("Nettarif C", "2026-03-01", "2026-04-01", 0.0605),
      row("Nettarif C", "2026-04-01", null, 0.07),
      row("Rabat på Nettarif C -  KONSTANT Net A/S", "2026-03-01", null, -0.01),
      row("Nettarif C lokal kollektiv", "2026-03-01", null, 9),
    ],
    "5790000683345",
  );
  const t = out.filter((p) => p.name.startsWith("Nettarif"));
  assert.deepEqual(t.map((p) => [p.from, p.to]), [["2026-01-01", "2026-03-01"], ["2026-03-01", "2026-04-01"], ["2026-04-01", null]]);
  assert.equal(out.filter((p) => p.name.startsWith("Rabat")).length, 1);
  assert.ok(Math.abs(t[2].prices[17] - 0.21) < 1e-9);
});

test("produktionstariffer genkendes, så de ikke lægges i købsprisen", () => {
  assert.equal(isProductionTariff("Indfødningstarif produktion"), true);
  assert.equal(isProductionTariff("Balancetarif for produktion"), true);
  assert.equal(isProductionTariff("Systemtarif"), false);
});
