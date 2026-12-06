/**
 * Consolidated Insights — the shapes passed from the server to the report.
 *
 * Kept out of src/server so the browser can import them: the report is drawn
 * in the browser from exactly this payload and nothing else.
 *
 * One customer can sit under several customer IDs. Those IDs form a group when
 * they share a GBL Client ID AND the same customer name. Each ID's figures come
 * from its own SAVED insights (never recalculated from raw CSP data); the one
 * exception is active contracts, which are read live from Clarizen with the
 * same rule as the Executive Account Summary.
 */

/** Whether the Insights page should offer the download, and how many IDs it covers. */
export interface ConsolidatedSummary {
  eligible: boolean;
  /** Customer IDs in the group (same GBL Client ID and same name). */
  totalIds: number;
  /** Of those, how many the caller is allowed to open. */
  accessibleIds: number;
}

export interface CiNamedId {
  id: string;
  name: string;
}

export interface CiProductStat {
  productName: string;
  totalCases: number;
  sev1Cases: number;
  sev2Cases: number;
  sev3Cases: number;
  sev4Cases: number;
  openCases: number;
}

/**
 * One contract (work order) and one of its products — a contract covering
 * three products gives three rows. Ended contracts are included, flagged
 * inactive, because the app's EC product list counts them too.
 */
export interface CiContract {
  /** Product name for the contract's product code, else the code, else "—". */
  product: string;
  /** The contract's project name, "" when blank. */
  projectName: string;
  workOrder: string;
  /** "Not set" when blank. */
  deliveryType: string;
  /** YYYY-MM-DD, or "" when unknown. */
  endDate: string;
  /** End date on or after today — the Executive Account Summary's rule. */
  active: boolean;
}

export interface CiUpgrade {
  productName: string;
  productVersion: string;
  lifecycleStatus: string;
  endOfSupport: string;
  isEC: boolean;
}

/** One case that took, or is taking, more than 30 days to resolve. */
export interface CiLongCase {
  caseNumber: string;
  status: string;
  /** Days from open to close — or, for a case still open, to when the insights were saved. */
  resolutionDays: number;
  openDate: string;
  closeDate: string;
  isStillOpen: boolean;
}

/** Long-running cases for one product on one ID. */
export interface CiLongRunningGroup {
  productName: string;
  /** Every long-running case for the product on this ID. */
  caseCount: number;
  /** The longest few only — enough for the report's top 5 per product. */
  cases: CiLongCase[];
}

/** Essential Management (service category) cases on one ID. */
export interface CiEssentialManagement {
  totalCases: number;
  sev1Cases: number;
  sev2Cases: number;
  sev3Cases: number;
  sev4Cases: number;
  openCases: number;
}

export interface CiCustomerId {
  clientId: string;
  customerNumber: string;
  /**
   * "saved"         saved insights with case data
   * "no-case-data"  saved, but the customer has no CSP cases (contract-only)
   * "not-generated" no saved insights for this ID yet
   */
  insights: "saved" | "no-case-data" | "not-generated";
  savedAt: string | null;
  /** The CSP case-type filter the insights were saved with, e.g. "Software,SaaS". */
  caseFilter: string | null;
  /** True when the saved insights were limited to an open/close date range. */
  dateFiltered: boolean;
  dataRange: { earliest: string; latest: string; totalCases: number } | null;
  /** Totals include Essential Management cases, as on the ID's Insights page. */
  totalCases: number;
  sev1Cases: number;
  openCases: number;
  /** Product cases only — Essential Management is kept out, as on the Insights page. */
  productStats: CiProductStat[];
  /**
   * The ID's EC products exactly as its Insights page lists them (every
   * contracted product, ended contracts included).
   */
  ecProducts: string[];
  /** The ID's Non-EC products exactly as its Insights page counts them. */
  nonEcProducts: string[];
  /** Of nonEcProducts, those an EC contract on ANOTHER of the customer's IDs covers. */
  coveredByOtherId: string[];
  em: CiEssentialManagement;
  upgrades: CiUpgrade[];
  longRunning: CiLongRunningGroup[];
  contracts: CiContract[];
}

export interface ConsolidatedInsightsReport {
  customerName: string;
  gbl: CiNamedId;
  /** Distinct Global Buying Groups across the included IDs (usually one). */
  buyingGroups: CiNamedId[];
  /** Server date, YYYY-MM-DD. Also the cut-off for "active" contracts. */
  generatedOn: string;
  /** Every ID in the group, including any the caller cannot open. */
  totalIds: number;
  /** Only the IDs the caller can open. */
  ids: CiCustomerId[];
  /** Customer level: every EC product across the included IDs. */
  ecProducts: string[];
  /** Customer level: products raising cases that no EC product on any included ID covers. */
  nonEcProducts: string[];
}
