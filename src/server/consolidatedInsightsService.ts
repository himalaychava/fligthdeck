/**
 * Consolidated Insights — one downloadable report for a customer that sits
 * under several customer IDs.
 *
 * ── Which IDs belong together ──
 * Customer ID pages that share a GBL Client ID AND the same customer name
 * (case-insensitive). An ID with no GBL Client ID, or two conflicting ones,
 * belongs to no group (see gblClientIndex). IDs over names: the GBL decides,
 * the name only stops two differently named customers under one GBL merging.
 *
 * ── Where the figures come from ──
 * Each ID's SAVED insights, read through the report store exactly as the
 * Insights page reads them. Nothing is recalculated from raw CSP data. The one
 * exception is active contracts, read live from Clarizen with the Executive
 * Account Summary's rule (end date on or after today).
 *
 * ── Access ──
 * Every ID is checked with canAccessClient. IDs the caller cannot open are
 * dropped here, before anything leaves the server; only their count is kept.
 * The report needs at least two IDs the caller can open.
 *
 * Opportunity rules are deliberately not part of this report.
 */
import type {
  CiContract,
  CiCustomerId,
  CiEssentialManagement,
  CiNamedId,
  ConsolidatedInsightsReport,
  ConsolidatedSummary,
} from "@/lib/consolidatedInsightsTypes";
import { SERVICE_CATEGORY_LABELS, serviceCategoryFor } from "@/constants/serviceCategories";
import { canAccessClient, type AccessContext } from "./accessControl";
import { getCaseSeverity } from "./aiInsightsService";
import { matchesEcProduct } from "@/lib/ecProductMatch";
import {
  getClarizenRowsForClient,
  getContractsForClient,
  getEcProductsForClient,
  isSev1,
  safeReadClientOverview,
} from "./caseDataReader";
import { getOccProductName, readClarizenMaster } from "./dataIngestionService";
import { getBuyingGroupForCustomerNumber, getGblClientForCustomerNumber } from "./gblClientIndex";
import {
  backfillAnalysisShape,
  readSavedInsights,
  type SavedInsights,
} from "./insightsCacheService";
import { readReport } from "./reportStore";

const ESSENTIAL_MANAGEMENT_LABEL = SERVICE_CATEGORY_LABELS["analytics cloud service"];
/** Longest cases sent per product per ID — matches the Insights page's "top 5 cases per product". */
const LONG_RUNNING_CASES_PER_PRODUCT = 5;

interface Member {
  clientId: string;
  customerNumber: string;
  name: string;
}

const text = (v: unknown): string => String(v ?? "").trim();

// ── Grouping ─────────────────────────────────────────────────────────────────

let groupMemo: {
  overview: unknown[];
  clarizen: unknown[];
  byClient: Map<string, Member[]>;
} | null = null;

/** clientId → every member of its group (2+), for all grouped IDs. */
function groupIndex(): Map<string, Member[]> {
  const overview = safeReadClientOverview();
  const clarizen = readClarizenMaster();
  if (groupMemo && groupMemo.overview === overview && groupMemo.clarizen === clarizen) {
    return groupMemo.byClient;
  }

  const groups = new Map<string, Member[]>();
  for (const row of overview) {
    const clientId = text(row.client_id);
    const customerNumber = text(row.cmr_number);
    const name = text(row.client_name);
    if (!clientId || !customerNumber || !name) continue;
    const gbl = getGblClientForCustomerNumber(customerNumber);
    if (!gbl) continue;
    const key = `${gbl.id}\u0000${name.toLowerCase()}`;
    const members = groups.get(key) ?? [];
    members.push({ clientId, customerNumber, name });
    groups.set(key, members);
  }

  const byClient = new Map<string, Member[]>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    members.sort((a, b) =>
      a.customerNumber.localeCompare(b.customerNumber, undefined, { numeric: true }),
    );
    for (const m of members) byClient.set(m.clientId, members);
  }
  groupMemo = { overview, clarizen, byClient };
  return byClient;
}

function groupFor(clientId: string): Member[] {
  return groupIndex().get(clientId) ?? [];
}

/** Whether to show the note and button on this ID's Insights page. */
export function getConsolidatedSummary(
  clientId: string,
  access: AccessContext,
): ConsolidatedSummary {
  const members = groupFor(clientId);
  const accessible = members.filter((m) => canAccessClient(access, m.clientId));
  return {
    eligible: accessible.length >= 2,
    totalIds: members.length,
    accessibleIds: accessible.length,
  };
}

// ── Per-ID facts ─────────────────────────────────────────────────────────────

/** Read an ID's saved insights the same way GET /insights/:id/saved does. */
async function readSaved(clientId: string): Promise<SavedInsights | null> {
  const stored = await readReport(clientId);
  if (!stored) return null;
  return readSavedInsights(clientId) ?? backfillAnalysisShape(stored);
}

/**
 * Every contract, one row per work order and product, flagged active or not.
 *
 * Contracts and their end dates come from getContractsForClient — the function
 * behind the Contract page and the Executive Account Summary — so "active"
 * can never disagree with them. Products and delivery types are read off each
 * work order's Clarizen rows.
 */
function contractsFor(clientId: string, today: string): CiContract[] {
  const keyOf = (workOrder: string, projectName: string) => workOrder || `__no-wo__${projectName}`;
  const contracts = getContractsForClient(clientId);
  if (contracts.length === 0) return [];

  const detail = new Map<string, { utl30: Set<string>; delivery: Set<string> }>();
  for (const row of getClarizenRowsForClient(clientId)) {
    const workOrder = text(row["IBM Work Number."] ?? row["IBM Work Number"]);
    const projectName = text(row["Name"]);
    if (!workOrder && !projectName) continue;
    const key = keyOf(workOrder, projectName);
    const d = detail.get(key) ?? { utl30: new Set<string>(), delivery: new Set<string>() };
    const code = text(row["Product Code (UTL30)"]);
    if (code) d.utl30.add(code);
    const delivery = text(row["Delivery Type"]);
    if (delivery) d.delivery.add(delivery);
    detail.set(key, d);
  }

  const out: CiContract[] = [];
  for (const c of contracts) {
    const d = detail.get(keyOf(c.workOrderNumber, c.projectName));
    const codes = d && d.utl30.size > 0 ? [...d.utl30].sort() : [""];
    const deliveryType = d && d.delivery.size > 0 ? [...d.delivery].sort().join(", ") : "Not set";
    for (const code of codes) {
      out.push({
        product: (code && getOccProductName(code)) || code || "—",
        projectName: c.projectName,
        workOrder: c.workOrderNumber,
        deliveryType,
        endDate: c.endDate,
        active: c.endDate !== "" && c.endDate >= today,
      });
    }
  }
  return out;
}

/**
 * Essential Management cases. Total, Sev1 and open are the saved service
 * category figures; Sev2–4 are counted from the saved case lists, because the
 * saved summary holds Sev1 only. Buckets match productStats exactly.
 */
function essentialManagementFor(saved: SavedInsights): CiEssentialManagement {
  const a = saved.analysis;
  const block = (a.serviceCategories ?? []).find((s) => s.label === ESSENTIAL_MANAGEMENT_LABEL);
  const em: CiEssentialManagement = {
    totalCases: block?.totalCases ?? 0,
    sev1Cases: block?.sev1Cases ?? 0,
    sev2Cases: 0,
    sev3Cases: 0,
    sev4Cases: 0,
    openCases: block?.openCases ?? 0,
  };
  if (!block) return em;
  for (const c of [...(a.openCases ?? []), ...(a.closedCases ?? [])]) {
    if (serviceCategoryFor(c.productName) !== ESSENTIAL_MANAGEMENT_LABEL || isSev1(c)) continue;
    const sev = getCaseSeverity(c);
    if (sev === 2) em.sev2Cases++;
    else if (sev === 3) em.sev3Cases++;
    else em.sev4Cases++;
  }
  return em;
}

const EMPTY_EM: CiEssentialManagement = {
  totalCases: 0,
  sev1Cases: 0,
  sev2Cases: 0,
  sev3Cases: 0,
  sev4Cases: 0,
  openCases: 0,
};

async function customerIdFacts(m: Member, today: string): Promise<CiCustomerId> {
  const saved = await readSaved(m.clientId);
  const hasCases = !!saved && saved.hasCaseData !== false && !!saved.analysis;
  const base: CiCustomerId = {
    clientId: m.clientId,
    customerNumber: m.customerNumber,
    insights: !saved ? "not-generated" : hasCases ? "saved" : "no-case-data",
    savedAt: saved?.savedAt ?? null,
    caseFilter: null,
    dateFiltered: false,
    dataRange: null,
    totalCases: 0,
    sev1Cases: 0,
    openCases: 0,
    productStats: [],
    // No saved analysis: the same live lookup the Insights page saves from.
    ecProducts: hasCases ? [] : getEcProductsForClient(m.clientId),
    nonEcProducts: [],
    coveredByOtherId: [],
    em: EMPTY_EM,
    upgrades: [],
    longRunning: [],
    contracts: contractsFor(m.clientId, today),
  };
  if (!saved || !hasCases) return base;

  const a = saved.analysis;
  // The saved filter carries hwSwSaas too, which SavedInsights does not declare.
  const filter = (saved.dateFilter ?? null) as
    (SavedInsights["dateFilter"] & { hwSwSaas?: string }) | null;
  return {
    ...base,
    caseFilter: filter?.hwSwSaas || null,
    dateFiltered: !!(filter?.openFrom || filter?.openTo || filter?.closeFrom || filter?.closeTo),
    dataRange: saved.dataRange ?? null,
    totalCases: a.totalCases ?? 0,
    sev1Cases: a.sev1Cases ?? 0,
    openCases: (a.openCases ?? []).length,
    productStats: (a.productStats ?? []).map((p) => ({
      productName: p.productName,
      totalCases: p.totalCases,
      sev1Cases: p.sev1Cases,
      sev2Cases: p.sev2Cases ?? 0,
      sev3Cases: p.sev3Cases ?? 0,
      sev4Cases: p.sev4Cases ?? 0,
      openCases: p.openCases,
    })),
    ecProducts: a.ecProducts ?? [],
    nonEcProducts: a.nonEcProducts ?? [],
    em: essentialManagementFor(saved),
    upgrades: (a.upgradeCandidates ?? []).map((u) => ({
      productName: u.productName,
      productVersion: u.productVersion,
      lifecycleStatus: u.lifecycleStatus,
      endOfSupport: u.endOfSupport,
      isEC: u.isEC ?? false,
    })),
    // Saved cases are already longest first. Each ID sends its longest few per
    // product, which always contains the group's longest few for that product.
    longRunning: (a.longResolutionCases ?? []).map((g) => ({
      productName: g.productName,
      caseCount: g.caseCount,
      cases: [...(g.cases ?? [])]
        .sort((x, y) => y.resolutionDays - x.resolutionDays)
        .slice(0, LONG_RUNNING_CASES_PER_PRODUCT)
        .map((c) => ({
          caseNumber: c.caseNumber,
          status: c.status,
          resolutionDays: c.resolutionDays,
          openDate: c.openDate,
          closeDate: c.closeDate,
          isStillOpen: c.isStillOpen,
        })),
    })),
  };
}

// ── Report ───────────────────────────────────────────────────────────────────

/**
 * The report payload for the group this ID belongs to, limited to the IDs the
 * caller can open. Null when the caller can open fewer than two.
 */
export async function buildConsolidatedInsights(
  clientId: string,
  access: AccessContext,
): Promise<ConsolidatedInsightsReport | null> {
  const members = groupFor(clientId);
  const accessible = members.filter((m) => canAccessClient(access, m.clientId));
  const self = members.find((m) => m.clientId === clientId);
  const gbl = self && getGblClientForCustomerNumber(self.customerNumber);
  if (accessible.length < 2 || !self || !gbl) return null;

  const today = new Date().toISOString().slice(0, 10);
  const ids = await Promise.all(accessible.map((m) => customerIdFacts(m, today)));

  // Customer level. Each ID's own EC/Non-EC lists stay exactly as its Insights
  // page shows them; across IDs, a Non-EC product is covered when an EC
  // contract on another of the customer's IDs matches it (same rule).
  const ecProducts = [...new Set(ids.flatMap((i) => i.ecProducts))].sort();
  for (const i of ids) {
    const others = [...new Set(ids.filter((o) => o !== i).flatMap((o) => o.ecProducts))];
    i.coveredByOtherId = i.nonEcProducts.filter((p) => matchesEcProduct(p, others));
  }
  const nonEcProducts = [...new Set(ids.flatMap((i) => i.nonEcProducts))]
    .filter((p) => !matchesEcProduct(p, ecProducts))
    .sort();

  const buyingGroups = new Map<string, CiNamedId>();
  for (const m of accessible) {
    const bg = getBuyingGroupForCustomerNumber(m.customerNumber);
    if (bg && !buyingGroups.has(bg.id)) buyingGroups.set(bg.id, bg);
  }

  return {
    customerName: self.name,
    gbl,
    buyingGroups: [...buyingGroups.values()],
    generatedOn: today,
    totalIds: members.length,
    ids,
    ecProducts,
    nonEcProducts,
  };
}
