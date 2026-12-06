/**
 * GBL Client ID (and Global Buying Group) per customer number, read live from
 * Clarizen — no re-upload needed when Clarizen changes.
 *
 * A customer number has a GBL Client ID only when its rows agree on ONE:
 *
 *  - Rows filed under an end customer (`holderCustomerNumber` set, see
 *    endCustomerRules) still carry the reseller's GBL, so they are skipped.
 *    Otherwise an SBM end customer would show SBM's GBL as its own.
 *  - Blank and "Unassigned" are not IDs.
 *  - Rows carrying two different GBL Client IDs give no answer rather than a
 *    guess — the page shows "—" and the ID is left out of any group.
 */
import { readClarizenMaster, type ClarizenCustomer } from "./dataIngestionService";

export interface GblClient {
  id: string;
  name: string;
}

interface Entry {
  gbl: GblClient | null;
  buyingGroup: GblClient | null;
}

const text = (v: unknown): string => String(v ?? "").trim();

/** Customer numbers compare without leading zeros, as everywhere else. */
function normNumber(v: unknown): string {
  const s = text(v);
  return s.replace(/^0+/, "") || s;
}

function assignedId(v: unknown): string {
  const s = text(v);
  return s && s.toLowerCase() !== "unassigned" ? s : "";
}

/** The single value a customer's rows agree on, or null when none or several. */
function single(ids: Map<string, string> | undefined): GblClient | null {
  if (!ids || ids.size !== 1) return null;
  const [[id, name]] = [...ids];
  return { id, name };
}

function collect(
  into: Map<string, Map<string, string>>,
  customer: string,
  id: string,
  name: string,
): void {
  let ids = into.get(customer);
  if (!ids) {
    ids = new Map();
    into.set(customer, ids);
  }
  // Keep the first non-blank name seen for this ID.
  if (!ids.get(id)) ids.set(id, name);
}

let memo: { source: ClarizenCustomer[]; index: Map<string, Entry> } | null = null;

function index(): Map<string, Entry> {
  const rows = readClarizenMaster();
  if (memo && memo.source === rows) return memo.index;

  const gbls = new Map<string, Map<string, string>>();
  const groups = new Map<string, Map<string, string>>();
  for (const r of rows) {
    if (text(r.holderCustomerNumber)) continue;
    const customer = normNumber(r.customerNumber);
    if (!customer) continue;
    const gbl = assignedId(r["GBL Client ID"]);
    if (gbl) collect(gbls, customer, gbl, text(r["GBL Client Name"]));
    const bg = assignedId(r["Global Buying Group ID"]);
    if (bg) collect(groups, customer, bg, text(r["Global Buying Group"]));
  }

  const result = new Map<string, Entry>();
  for (const customer of new Set([...gbls.keys(), ...groups.keys()])) {
    result.set(customer, {
      gbl: single(gbls.get(customer)),
      buyingGroup: single(groups.get(customer)),
    });
  }
  memo = { source: rows, index: result };
  return result;
}

/** The customer's GBL Client ID, or null when Clarizen has none or two that conflict. */
export function getGblClientForCustomerNumber(customerNumber: unknown): GblClient | null {
  const n = normNumber(customerNumber);
  return n ? (index().get(n)?.gbl ?? null) : null;
}

/** The customer's Global Buying Group, on the same rules as the GBL Client ID. */
export function getBuyingGroupForCustomerNumber(customerNumber: unknown): GblClient | null {
  const n = normNumber(customerNumber);
  return n ? (index().get(n)?.buyingGroup ?? null) : null;
}
