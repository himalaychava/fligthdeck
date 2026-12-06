/**
 * Product registry + name matcher (single source of truth)
 *
 * The Product Portfolio (hand-edited / auto-detected) and the Health Check Tool
 * (its own product catalogue) name the same product differently, e.g.
 * "DB2", "IBM DB2", "Db2 Linux Unix and Windows", "Database".
 *
 * Every product gets a corporate SWS L30 code from the OCC report as its unique id.
 * Any known spelling resolves to that id, and two names are the same product iff they resolve to the same key.
 * Unknown products fall back to their normalised text, so they still match
 * across case / punctuation / "IBM" differences without a code change.
 *
 * Pure TypeScript (no Node / browser APIs): safe for server and UI.
 */

export interface ProductDef {
  /** Unique SWS L30 Code from OCC Report (e.g., "30A15", "30A0V") */
  id: string;
  /** Display name. */
  name: string;
  /** Every other spelling known for this product. */
  aliases: string[];
}

/**
 * To support a new product or spelling, add it here; nothing else changes.
 * SWS L30 Codes are aligned with the IBM OCC Report.
 */
export const PRODUCT_REGISTRY: ProductDef[] = [
  {
    id: "30A15",
    name: "WebSphere Application Server",
    aliases: [
      "WebSphere App Server",
      "WAS",
      "WAS ND",
      "Traditional WAS",
      "WebSphere Application Server Network Deployment",
    ],
  },
  {
    id: "30A1D",
    name: "IBM MQ",
    aliases: ["MQ", "WebSphere MQ", "MQSeries", "MQ Series", "Message Queue Manager"],
  },
  {
    id: "30AG3",
    name: "IBM Db2",
    aliases: [
      "Db2",
      "DB2",
      "Db2 LUW",
      "Db2 Linux Unix and Windows",
      "Db2 for Linux, UNIX and Windows",
      "Db2 Database",
      "Database",
      "Database Server",
    ],
  },
  {
    id: "30A0V",
    name: "DataPower Gateway",
    aliases: ["DataPower", "IBM DataPower", "DataPower Appliances", "DataPower Software"],
  },
  {
    id: "30BH6",
    name: "IBM MAS / Maximo",
    aliases: ["Maximo", "MAS", "Maximo Application Suite", "Maximo Asset Management"],
  },
  { id: "30A15", name: "WebSphere Liberty", aliases: ["Liberty", "Open Liberty", "WAS Liberty"] },
  { id: "30A15", name: "IBM HTTP Server", aliases: ["HTTP Server", "IHS"] },
  {
    id: "30ABX",
    name: "App Connect Enterprise",
    aliases: ["App Connect", "ACE", "Integration Bus"],
  },
  {
    id: "30AMZ",
    name: "IBM MDM",
    aliases: ["MDM", "Master Data Management", "InfoSphere MDM"],
  },
  {
    id: "30A5C",
    name: "IBM BAW",
    aliases: [
      "BAW",
      "Business Automation Workflow",
      "Cloud Pak for Business Automation",
      "CP4BA",
      "Process Automation",
    ],
  },
  { id: "30AHU", name: "Cloud Pak for Data", aliases: ["CP4D", "CP for Data"] },
  { id: "30ACE", name: "IBM FileNet", aliases: ["FileNet", "FileNet Content Manager"] },
];

/**
 * Lowercase, every non-alphanumeric run → space, drop "for/and/the/of/ibm",
 * collapse spaces.  "IBM Db2 for Linux, UNIX and Windows" → "db2 linux unix windows"
 */
export function normaliseProductName(name: string | undefined | null): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(for|and|the|of|ibm)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** normalised spelling → product id (built once). */
const NAME_TO_ID: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const product of PRODUCT_REGISTRY) {
    for (const spelling of [product.name, ...product.aliases]) {
      const key = normaliseProductName(spelling);
      if (key) map.set(key, product.id);
    }
  }
  return map;
})();

/** Registry id for any known spelling, or null when the product is not registered. */
export function resolveProductId(name: string | undefined | null): string | null {
  return NAME_TO_ID.get(normaliseProductName(name)) ?? null;
}

/**
 * Comparison key: SWS L30 code for registered products, the normalised text otherwise.
 * Empty string for empty input.
 */
export function productKey(name: string | undefined | null): string {
  const id = resolveProductId(name);
  if (id !== null) return id;
  return normaliseProductName(name);
}

/** True when both names refer to the same product. */
export function productNamesMatch(
  a: string | undefined | null,
  b: string | undefined | null,
): boolean {
  const ka = productKey(a);
  return ka !== "" && ka === productKey(b);
}
