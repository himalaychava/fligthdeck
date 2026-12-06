/**
 * Whether a product raising cases counts as covered by an EC product.
 *
 * The same rule the Insights page uses to split EC from Non-EC products
 * (aiInsightsService.analyseCases): case-insensitive, either name containing
 * the other. Kept here, outside src/server, so Consolidated Insights can apply
 * it in both the server and the report without a second spelling of it.
 */
export function matchesEcProduct(productName: string, ecProducts: readonly string[]): boolean {
  const name = productName.toLowerCase().trim();
  if (!name) return false;
  return ecProducts.some((ec) => {
    const e = ec.toLowerCase().trim();
    return e !== "" && (name.includes(e) || e.includes(name));
  });
}
