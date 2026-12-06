/**
 * Environments a product can be tagged with on the Product Overview boxes.
 * Order here is the display order; `tagType` is the Carbon Tag colour.
 */
export const PRODUCT_ENVIRONMENTS = [
  { id: "DEV", tagType: "blue" },
  { id: "QA", tagType: "purple" },
  { id: "UAT", tagType: "teal" },
  { id: "PROD", tagType: "green" },
  { id: "DR", tagType: "red" },
  { id: "Test", tagType: "magenta" },
] as const;

export type ProductEnvironment = (typeof PRODUCT_ENVIRONMENTS)[number]["id"];

const ORDER = PRODUCT_ENVIRONMENTS.map((e) => e.id) as readonly string[];

/** Keeps only known environments, de-duplicated, in display order. */
export function normaliseEnvironments(values: unknown): ProductEnvironment[] {
  if (!Array.isArray(values)) return [];
  const wanted = new Set(values.map((v) => String(v)));
  return ORDER.filter((id) => wanted.has(id)) as ProductEnvironment[];
}
