/**
 * Den almindelige elafgift for husholdninger, DKK/kWh ekskl. moms.
 *
 * Kilder: Den Juridiske Vejledning E.A.4.3.6.1 (satser 2021–2025),
 * Skattestyrelsen "Midlertidig nedsættelse af elafgiften i 2026 og 2027" (0,8 øre).
 * Reduceret elvarmeafgift (forbrug over 4.000 kWh/år for registrerede elvarmekunder)
 * er ikke med — fra 2026 er satserne alligevel ens.
 */
const RATES: { from: string; rate: number }[] = [
  { from: "2021-01-01", rate: 0.9 },
  { from: "2022-01-01", rate: 0.903 },
  { from: "2022-07-01", rate: 0.763 },
  { from: "2022-10-01", rate: 0.723 },
  { from: "2023-01-01", rate: 0.008 },
  { from: "2023-07-01", rate: 0.697 },
  { from: "2024-01-01", rate: 0.761 },
  { from: "2025-01-01", rate: 0.72 },
  { from: "2026-01-01", rate: 0.008 },
];

/** Satsen kendes til og med denne dato. Derefter bruges Eloverbliks elafgift-tarif. */
export const KNOWN_UNTIL = "2027-12-31";

/** Elafgift på en lokal dato, eller null hvis den ikke er kendt her. */
export function elafgift(day: string): number | null {
  if (day < RATES[0].from || day > KNOWN_UNTIL) return null;
  let rate = RATES[0].rate;
  for (const r of RATES) if (day >= r.from) rate = r.rate;
  return rate;
}

export const isTaxTariff = (name: string) => /afgift/i.test(name);
