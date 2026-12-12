/** Måledata for én lokal dag. Arrays starter ved lokal midnat, ét felt pr. `r` minutter. */
export interface MeterDay {
  /** Opløsning i minutter (15 eller 60). */
  r: number;
  /** Købt fra nettet, kWh pr. interval (null = mangler). */
  i: (number | null)[];
  /** Solgt til nettet, kWh pr. interval, hvis der er et produktionsmålepunkt. */
  x?: (number | null)[] | null;
}

/** Spotpriser for én lokal dag. DKK/kWh ekskl. moms. */
export interface SpotDay {
  r: number;
  p: (number | null)[];
}

/** En tarif i en gyldighedsperiode. Priser i DKK/kWh ekskl. moms. */
export interface TariffPeriod {
  name: string;
  owner: string;
  /** Lokal dato, gyldig fra og med. */
  from: string;
  /** Lokal dato, gyldig til (ikke med). null = løbende. */
  to: string | null;
  /** 1 pris (hele døgnet), 24 (pr. time) eller 96 (pr. kvarter). */
  prices: number[];
}

export interface Subscription {
  name: string;
  owner: string;
  /** Pris ekskl. moms pr. periode. */
  price: number;
  /** "P1M", "P1D" osv. fra Eloverblik. */
  periodType: string | null;
  quantity: number;
}

export interface TariffSet {
  periods: TariffPeriod[];
  subscriptions: Subscription[];
  fetchedAt: string;
  /** Hvor de historiske perioder kom fra. */
  history: "datahub" | "none";
  /** Produktionsmålepunktets tariffer (indfødning, balance), trækkes fra salgsprisen. */
  production?: TariffPeriod[];
}

export interface Settings {
  /** Leverandørens tillæg, DKK/kWh ekskl. moms. */
  markup: number;
  /** Fradrag i salgsprisen (DKK/kWh) i forhold til spotprisen. */
  sellFee: number;
  /** Leverandørens faste abonnement, kr. pr. måned inkl. moms. */
  supplierMonthly: number;
}

export const DEFAULT_SETTINGS: Settings = { markup: 0, sellFee: 0, supplierMonthly: 0 };

/** Opsummering af én dag: [kWh købt, kr. købt inkl. moms, kWh solgt, kr. solgt, est (1 = tariffer skønnet), manglende priser]. */
export type DaySummary = [number, number, number, number, 0 | 1, number];

/** Prisen i et kvarter (DKK/kWh). */
export interface PriceSlot {
  /** UTC-ms. */
  t: number;
  spot: number | null;
  /** Net- og systemtariffer ekskl. moms. */
  tariff: number;
  /** Elafgift ekskl. moms. */
  tax: number;
  /** Leverandørens tillæg ekskl. moms. */
  markup: number;
  /** Samlet pris inkl. 25 % moms. null hvis spotprisen mangler. */
  total: number | null;
  /** Tariffer for salg ekskl. moms. */
  sellTariff?: number;
  /** Salgspris: spot minus tariffer for salg og elselskabets gebyr (uden moms). */
  sell?: number | null;
}
