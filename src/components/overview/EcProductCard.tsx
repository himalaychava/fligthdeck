/**
 * Active Product Integration card for a Clarizen-sourced (EC) product.
 * Presentation only — every value and handler comes from ProductPortfolioHealth.
 */
import type { ReactNode } from "react";
import { ClickableTile, Tag } from "@carbon/react";
import {
  ProductVerificationPill,
  ProductBoxActions,
  ProductEnvironmentTags,
  formatVerifiedAt,
  type EcProductBox,
} from "./ProductVerificationPill";

/** Monogram colours: Carbon 60 / 10 pairs, picked deterministically per product. */
const MONOGRAM_PALETTE = [
  { fg: "#0f62fe", bg: "#edf5ff" },
  { fg: "#8a3ffc", bg: "#f6f2ff" },
  { fg: "#007d79", bg: "#d9fbfb" },
  { fg: "#0072c3", bg: "#e5f6ff" },
  { fg: "#d02670", bg: "#fff0f7" },
  { fg: "#198038", bg: "#defbe6" },
];

function monogram(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !/^(for|of|and|the|on|ibm)$/i.test(w));
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function paletteFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return MONOGRAM_PALETTE[h % MONOGRAM_PALETTE.length];
}

/** Circular health gauge; dashed and empty when there is no data. */
function HealthRing({ percent, color }: { percent: number | null; color: string }) {
  const size = 56;
  const stroke = 5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const filled = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={percent === null ? "No health data" : `Health ${filled}%`}>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--cds-border-subtle-01, #e0e0e0)"
        strokeWidth={stroke}
        strokeDasharray={percent === null ? "4 4" : undefined}
      />
      {percent !== null && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(filled / 100) * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        style={{ fontSize: percent === null ? "0.875rem" : "0.8125rem", fontWeight: 600, fill: percent === null ? "var(--cds-text-helper, #8d8d8d)" : "var(--cds-text-primary, #161616)" }}
      >
        {percent === null ? "—" : `${Math.round(filled)}%`}
      </text>
    </svg>
  );
}

export function EcProductCard({
  box,
  productName,
  accentColor,
  healthPercent,
  statusTag,
  checksLabel,
  busy,
  onOpen,
  onEdit,
  onEditEnvironments,
  onRemove,
  onUnverify,
}: {
  box: EcProductBox;
  productName: string;
  /** Health colour; used for the accent bar and the ring. */
  accentColor: string;
  /** null = no health check data yet. */
  healthPercent: number | null;
  statusTag: ReactNode;
  checksLabel: string;
  busy: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onEditEnvironments: () => void;
  onRemove: () => void;
  onUnverify: () => void;
}) {
  const pal = paletteFor(box.sourceName || productName);
  const hasHealth = healthPercent !== null;
  return (
    <ClickableTile
      className="cp-ec-card"
      onClick={onOpen}
      title={`Click to view details for ${productName}`}
      style={{
        minHeight: 140,
        display: "flex",
        flexDirection: "column",
        gap: "0.875rem",
        borderTop: `3px solid ${hasHealth ? accentColor : "var(--cds-border-subtle-01, #c6c6c6)"}`,
      }}
    >
      {/* Identity: monogram, name, vendor; badge top right.
          Product version is not shown yet — how and where to source it is still open. */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem" }}>
        <div
          aria-hidden
          style={{
            flexShrink: 0,
            width: 40,
            height: 40,
            borderRadius: 10,
            background: pal.bg,
            color: pal.fg,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            fontSize: "0.875rem",
            letterSpacing: "0.02em",
            boxShadow: `inset 0 0 0 1px ${pal.fg}22`,
          }}
        >
          {monogram(productName)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "0.5rem" }}>
            <div
              title={productName}
              style={{
                fontSize: "0.9375rem",
                fontWeight: 600,
                lineHeight: 1.3,
                color: "var(--cds-text-primary, #161616)",
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {productName}
            </div>
            <div style={{ flexShrink: 0 }}>
              <ProductVerificationPill status={box.status} />
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginTop: "0.375rem", flexWrap: "wrap" }}>
            <Tag type="cool-gray" size="sm" style={{ margin: 0 }}>IBM</Tag>
          </div>
        </div>
      </div>

      {/* Health: ring gauge + status */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.875rem",
          padding: "0.625rem 0.75rem",
          borderRadius: 8,
          background: "var(--cds-layer-02, #ffffff)",
        }}
      >
        <HealthRing percent={healthPercent} color={accentColor} />
        <div style={{ minWidth: 0 }}>
          <div className="cp-kpi-category">Health</div>
          {hasHealth ? (
            <>
              <div style={{ marginTop: "0.25rem" }}>{statusTag}</div>
              <div style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary, #525252)", marginTop: "0.25rem" }}>
                {checksLabel}
              </div>
            </>
          ) : (
            <div style={{ fontSize: "0.75rem", color: "var(--cds-text-helper, #6f6f6f)", marginTop: "0.25rem" }}>
              No health check yet
            </div>
          )}
        </div>
      </div>

      {/* Environments */}
      <div>
        <div className="cp-kpi-category" style={{ marginBottom: "0.375rem" }}>Environments</div>
        <ProductEnvironmentTags box={box} busy={busy} onEdit={onEditEnvironments} />
      </div>

      <div style={{ flex: 1 }} />

      {(box.canVerify || (box.status === "verified" && box.verifiedByName)) && (
        <div style={{ borderTop: "1px solid var(--cds-border-subtle-01, #e0e0e0)", paddingTop: "0.5rem", marginTop: "-0.25rem" }}>
          {box.status === "verified" && box.verifiedByName && (
            <div style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary, #525252)" }}>
              Verified by {box.verifiedByName}
              {formatVerifiedAt(box.verifiedAt) && ` · ${formatVerifiedAt(box.verifiedAt)}`}
            </div>
          )}
          <ProductBoxActions box={box} busy={busy} onEdit={onEdit} onRemove={onRemove} onUnverify={onUnverify} />
        </div>
      )}
    </ClickableTile>
  );
}
