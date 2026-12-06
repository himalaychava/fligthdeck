/**
 * Consolidated Insights report body — a visual, management-facing summary of
 * one customer across all of its customer IDs.
 *
 * Rendered off-screen only, never shown in the app: consolidatedPdfExport
 * mounts it, lays its top-level blocks onto A4 pages, captures each page into
 * the PDF and removes it. Every direct child of `.ci-flow` is one block; a
 * block holding `table[data-split]` may be split across pages by row (rows
 * marked data-head="row" repeat as a heading on the next page).
 *
 * Wording is for readers, not for the people who build the data: no system
 * names, no data-pipeline caveats. Chart text carries its styling as SVG
 * attributes, because the capture does not apply CSS classes to SVG text.
 */
import { useEffect, type ReactNode } from "react";
import type {
  CiContract,
  CiCustomerId,
  ConsolidatedInsightsReport as Report,
} from "@/lib/consolidatedInsightsTypes";
import { matchesEcProduct } from "@/lib/ecProductMatch";
import "./consolidatedReport.css";

// ── Palette (every set validated for colour-blind and normal-vision separation) ──
const SEVS = [1, 2, 3, 4] as const;
type Sev = (typeof SEVS)[number];
const SEV_COL: Record<Sev, string> = { 1: "#da1e28", 2: "#ff832b", 3: "#1192e8", 4: "#8a3ffc" };
/** First three customer IDs (by cases) get a hue; the rest share a neutral as "Other IDs". */
const ID_COL = ["#009d9a", "#9f1853", "#8a5a00"];
const OTHER_ID_COL = "#8d8d8d";
/** Coverage: EC on this ID / covered by an EC contract on another ID / not covered. */
const COV_EC = "#0043ce";
const COV_OTHER = "#4589ff";
const COV_NONE = "#a8a8a8";
const EM_COL = "#6929c4";
const REST_COL = "#c6c6c6";
const BAR_COL = "#0f62fe";
/** Contract status: expired in the window / ending soon / active beyond that. Grey is the neutral "past". */
const CT_EXPIRED = "#a8a8a8";
const CT_SOON = "#b28600";
const CT_LATER = "#0043ce";
const FONT = '"CI Plex", "IBM Plex Sans", Helvetica, Arial, sans-serif';
const TEXT = "#161616";
const TEXT_2 = "#525252";

const TOP_PRODUCTS = 10;
const EOS_ROWS = 12;
const LONG_RUNNING_PRODUCTS = 10;
/** A contract "expiring" ends within this many months of the report date. */
const EXPIRING_MONTHS = 6;
/**
 * A contract "expired" ended within this many months before the report date.
 * Bounded on purpose: the contract data keeps recently ended work orders, not
 * a full history, so an all-time count would quietly undercount.
 */
const EXPIRED_MONTHS = 12;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dt(iso: string | null | undefined, short = false): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS[m - 1]}${short ? "" : ` ${y}`}`;
}

function rng(r: { earliest: string; latest: string } | null): string {
  if (!r || !r.earliest || !r.latest) return "";
  const { earliest: a, latest: b } = r;
  if (a.slice(0, 7) === b.slice(0, 7)) return `${Number(a.slice(8, 10))} – ${dt(b)}`;
  if (a.slice(0, 4) === b.slice(0, 4)) return `${dt(a, true)} – ${dt(b)}`;
  return `${dt(a)} – ${dt(b)}`;
}

const n = (x: number) => x.toLocaleString("en-US");
const plural = (k: number, one: string, many = `${one}s`) => (k === 1 ? one : many);
const pct = (part: number, whole: number) => (whole ? Math.round((100 * part) / whole) : 0);
const isoDays = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000;

/** An ISO date moved by whole months, clamped to the month's end: 2026-08-31 + 6 → 2027-02-28. */
function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// ── View model ───────────────────────────────────────────────────────────────

/**
 * Where a contract stands on the report date. Decided by end date alone, as on
 * the Contracts page: "soon" and "later" are both active today.
 */
type ContractStatus = "expired" | "soon" | "later";

/** The report date and the two windows around it, all YYYY-MM-DD. */
interface Windows {
  today: string;
  /** Last day counted as "expiring": today + EXPIRING_MONTHS. */
  horizon: string;
  /** First day counted as "expired": today − EXPIRED_MONTHS. */
  since: string;
}

/** One contract (work order), whatever products sit under it. */
interface ContractView {
  key: string;
  projectName: string;
  workOrder: string;
  endDate: string;
  status: ContractStatus;
}

/** Contract rows arrive one per product; a work order (or, lacking one, its project) is one contract. */
const contractKey = (c: CiContract) => c.workOrder || `project:${c.projectName}`;

function statusOf(c: CiContract, w: Windows): ContractStatus | null {
  if (!c.endDate) return null;
  if (c.endDate < w.today) return c.endDate >= w.since ? "expired" : null;
  return c.endDate <= w.horizon ? "soon" : "later";
}

/**
 * The ID's contracts that are active today or expired within the window,
 * one per work order, earliest end date first. Older and undated ones drop out.
 */
function contractsOf(contracts: CiContract[], w: Windows): ContractView[] {
  const byKey = new Map<string, ContractView>();
  for (const c of contracts) {
    const key = contractKey(c);
    const status = statusOf(c, w);
    if (!status || byKey.has(key)) continue;
    byKey.set(key, {
      key,
      projectName: c.projectName,
      workOrder: c.workOrder,
      endDate: c.endDate,
      status,
    });
  }
  return [...byKey.values()].sort(
    (a, b) =>
      a.endDate.localeCompare(b.endDate) ||
      a.projectName.localeCompare(b.projectName) ||
      a.workOrder.localeCompare(b.workOrder),
  );
}

interface IdView {
  src: CiCustomerId;
  cmr: string;
  color: string;
  hasCases: boolean;
  /** Contracts active today (status "soon" or "later"). */
  active: ContractView[];
  activeWos: number;
  expired: number;
  expiring: number;
  /** Active, ending after the expiring window. */
  beyond: number;
  emWos: number;
  /** All cases by severity, Essential Management included, so they add up to totalCases. */
  sev: Record<Sev, number>;
  longCount: number;
}

interface ProductAgg {
  name: string;
  total: number;
  sev1: number;
  byId: Map<string, number>;
  covered: boolean;
}

interface View {
  report: Report;
  windows: Windows;
  ids: IdView[];
  totalCases: number;
  totalEm: number;
  emSev: Record<Sev, number>;
  /** Distinct contracts across the customer — one held under two IDs counts once. */
  activeWos: number;
  expiringWos: number;
  expiredWos: number;
  /** Counted contracts (active or recently expired) that appear under more than one ID. */
  sharedContracts: { label: string; cmrs: string[] }[];
  products: ProductAgg[];
}

function buildView(report: Report): View {
  const sorted = [...report.ids].sort(
    (a, b) =>
      b.totalCases - a.totalCases ||
      a.customerNumber.localeCompare(b.customerNumber, undefined, { numeric: true }),
  );
  const today = report.generatedOn;
  const windows: Windows = {
    today,
    horizon: addMonths(today, EXPIRING_MONTHS),
    since: addMonths(today, -EXPIRED_MONTHS),
  };
  const contractsById = new Map<string, ContractView[]>();

  const ids: IdView[] = sorted.map((src, k) => {
    const contracts = contractsOf(src.contracts, windows);
    contractsById.set(src.customerNumber, contracts);
    const active = contracts.filter((c) => c.status !== "expired");
    const count = (s: ContractStatus) => contracts.filter((c) => c.status === s).length;
    const em = src.contracts.filter(
      (c) => c.active && c.deliveryType.includes("Essential Management"),
    );
    const sev: Record<Sev, number> = {
      1: src.em.sev1Cases,
      2: src.em.sev2Cases,
      3: src.em.sev3Cases,
      4: src.em.sev4Cases,
    };
    for (const p of src.productStats) {
      sev[1] += p.sev1Cases;
      sev[2] += p.sev2Cases;
      sev[3] += p.sev3Cases;
      sev[4] += p.sev4Cases;
    }
    return {
      src,
      cmr: src.customerNumber,
      color: ID_COL[k] ?? OTHER_ID_COL,
      hasCases: src.insights === "saved" && src.totalCases > 0,
      active,
      activeWos: active.length,
      expired: count("expired"),
      expiring: count("soon"),
      beyond: count("later"),
      emWos: new Set(em.map(contractKey)).size,
      sev,
      longCount: src.longRunning.reduce((s, g) => s + g.caseCount, 0),
    };
  });

  const productMap = new Map<string, ProductAgg>();
  for (const i of ids) {
    for (const p of i.src.productStats) {
      const a = productMap.get(p.productName) ?? {
        name: p.productName,
        total: 0,
        sev1: 0,
        byId: new Map<string, number>(),
        covered: matchesEcProduct(p.productName, report.ecProducts),
      };
      a.total += p.totalCases;
      a.sev1 += p.sev1Cases;
      a.byId.set(i.cmr, (a.byId.get(i.cmr) ?? 0) + p.totalCases);
      productMap.set(p.productName, a);
    }
  }

  // One entry per contract across the customer, with every ID that lists it.
  const holdersOf = new Map<string, { label: string; status: ContractStatus; cmrs: string[] }>();
  for (const i of ids) {
    for (const c of contractsById.get(i.cmr) ?? []) {
      const h = holdersOf.get(c.key) ?? {
        label: c.workOrder || c.projectName,
        status: c.status,
        cmrs: [],
      };
      h.cmrs.push(i.cmr);
      holdersOf.set(c.key, h);
    }
  }
  const held = [...holdersOf.values()];
  const distinct = (s: ContractStatus) => held.filter((h) => h.status === s).length;

  const sum = (f: (i: IdView) => number) => ids.reduce((s, i) => s + f(i), 0);
  return {
    report,
    windows,
    ids,
    totalCases: sum((i) => i.src.totalCases),
    totalEm: sum((i) => i.src.em.totalCases),
    emSev: {
      1: sum((i) => i.src.em.sev1Cases),
      2: sum((i) => i.src.em.sev2Cases),
      3: sum((i) => i.src.em.sev3Cases),
      4: sum((i) => i.src.em.sev4Cases),
    },
    activeWos: distinct("soon") + distinct("later"),
    expiringWos: distinct("soon"),
    expiredWos: distinct("expired"),
    sharedContracts: held
      .filter((h) => h.cmrs.length > 1)
      .map(({ label, cmrs }) => ({ label, cmrs })),
    products: [...productMap.values()].sort(
      (a, b) => b.total - a.total || a.name.localeCompare(b.name),
    ),
  };
}

// ── Building blocks ──────────────────────────────────────────────────────────

function IdChip({ id }: { id: IdView }) {
  return (
    <span className="idchip">
      <span className="sw" style={{ background: id.color }} />
      {id.cmr}
    </span>
  );
}

function Pill({
  kind,
  children,
}: {
  kind: "amber" | "green" | "grey" | "blue" | "red";
  children: ReactNode;
}) {
  return <span className={`pill pill-${kind}`}>{children}</span>;
}

function SectionTitle({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <h2>
      <span className="h-bar" />
      {children}
      {sub && <span className="h-sub">{sub}</span>}
    </h2>
  );
}

interface Seg {
  value: number;
  color: string;
  label?: string;
}

/** Horizontal stacked bar: 2px surface gaps, rounded data end, optional in-bar labels. */
function Bar({
  segs,
  width,
  height,
  total,
  labelInside = true,
}: {
  segs: Seg[];
  width: number;
  height: number;
  total?: number;
  labelInside?: boolean;
}) {
  const w = Math.max(width, 2);
  const scale = total || segs.reduce((s, x) => s + x.value, 0) || 1;
  const live = segs.filter((s) => s.value > 0);
  const out: ReactNode[] = [];
  let x = 0;
  live.forEach((s, k) => {
    const sw = (width * s.value) / scale;
    const last = k === live.length - 1;
    const d = Math.max(sw - (last ? 0 : 2), 1.5);
    if (last) {
      const r = Math.min(3, d / 2, height / 2);
      out.push(
        <path
          key={`s${k}`}
          d={`M${x.toFixed(1)},0 h${(d - r).toFixed(1)} a${r},${r} 0 0 1 ${r},${r} v${height - 2 * r} a${r},${r} 0 0 1 -${r},${r} h-${(d - r).toFixed(1)} z`}
          fill={s.color}
        />,
      );
    } else {
      out.push(
        <rect
          key={`s${k}`}
          x={x.toFixed(1)}
          y={0}
          width={d.toFixed(1)}
          height={height}
          fill={s.color}
        />,
      );
    }
    if (labelInside && s.label && d >= s.label.length * 6 + 10) {
      out.push(
        <text
          key={`t${k}`}
          x={(x + d / 2).toFixed(1)}
          y={(height / 2 + 3.4).toFixed(1)}
          textAnchor="middle"
          fontFamily={FONT}
          fontSize={9.5}
          fontWeight={600}
          fill="#ffffff"
        >
          {s.label}
        </text>,
      );
    }
    x += sw;
  });
  return (
    <svg
      className="bar"
      width={w.toFixed(0)}
      height={height}
      viewBox={`0 0 ${w.toFixed(0)} ${height}`}
    >
      {out}
    </svg>
  );
}

function Donut({
  segs,
  size,
  thick,
  big,
  small,
}: {
  segs: Seg[];
  size: number;
  thick: number;
  big: string;
  small: string;
}) {
  const total = segs.reduce((s, x) => s + x.value, 0) || 1;
  const c = size / 2;
  const r = (size - thick) / 2;
  const live = segs.filter((s) => s.value > 0);
  const gap = live.length > 1 ? 0.03 : 0;
  let a0 = -Math.PI / 2;
  const arcs: ReactNode[] = [];
  live.forEach((s, k) => {
    const a1 = a0 + (2 * Math.PI * s.value) / total;
    const sA = a0 + gap / 2;
    // A full ring cannot be one arc; stop just short of 360°.
    const tA = Math.min(a1 - gap / 2, sA + 2 * Math.PI - 0.0001);
    arcs.push(
      <path
        key={k}
        d={`M${(c + r * Math.cos(sA)).toFixed(2)},${(c + r * Math.sin(sA)).toFixed(2)} A${r},${r} 0 ${tA - sA > Math.PI ? 1 : 0} 1 ${(c + r * Math.cos(tA)).toFixed(2)},${(c + r * Math.sin(tA)).toFixed(2)}`}
        stroke={s.color}
        strokeWidth={thick}
        fill="none"
      />,
    );
    a0 = a1;
  });
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flex: "none" }}>
      {live.length === 0 && (
        <circle cx={c} cy={c} r={r} stroke="#e0e0e0" strokeWidth={thick} fill="none" />
      )}
      {arcs}
      <text
        x={c}
        y={c + 3}
        textAnchor="middle"
        fontFamily={FONT}
        fontSize={size > 120 ? 24 : 18}
        fontWeight={300}
        fill={TEXT}
      >
        {big}
      </text>
      <text x={c} y={c + 19} textAnchor="middle" fontFamily={FONT} fontSize={9} fill={TEXT_2}>
        {small}
      </text>
    </svg>
  );
}

interface LegendRow {
  color: string;
  label: ReactNode;
  value?: number;
  of?: number;
  note?: string;
}

function DonutLegend({ rows }: { rows: LegendRow[] }) {
  return (
    <div className="dl">
      {rows.map((r, k) => (
        <div className="dl-row" key={k}>
          <span className="sw" style={{ background: r.color }} />
          <span className="dl-label">{r.label}</span>
          {r.value !== undefined && <span className="dl-val">{n(r.value)}</span>}
          {r.of !== undefined && r.value !== undefined && (
            <span className="dl-pct">
              {r.value > 0 && pct(r.value, r.of) === 0 ? "<1" : pct(r.value, r.of)}%
            </span>
          )}
          {r.note && <span className="dl-note">{r.note}</span>}
        </div>
      ))}
    </div>
  );
}

function Legend({
  items,
}: {
  items: { color: string; label: string; shape?: "ring" | "dot" | "line" }[];
}) {
  return (
    <div className="legend">
      {items.map((it) => (
        <span className="lg" key={it.label}>
          {it.shape === "ring" ? (
            <span className="sw-ring" style={{ borderColor: it.color }} />
          ) : it.shape === "dot" ? (
            <span className="sw-dot" style={{ background: it.color }} />
          ) : it.shape === "line" ? (
            <span className="sw-line" style={{ borderColor: it.color }} />
          ) : (
            <span className="sw" style={{ background: it.color }} />
          )}
          {it.label}
        </span>
      ))}
    </div>
  );
}

// ── Sections ─────────────────────────────────────────────────────────────────

function Hero({ v }: { v: View }) {
  const { report, ids } = v;
  const hidden = report.totalIds - ids.length;
  const bg = report.buyingGroups;
  return (
    <header className="hero">
      <div className="hero-kicker">Consolidated Insights</div>
      <h1>{report.customerName}</h1>
      <div className="hero-sub">
        Combined view across {ids.length} customer IDs · As of {dt(report.generatedOn)}
      </div>
      <div className="hero-meta">
        <div>
          <div className="hm-l">GBL Client ID</div>
          <div className="hm-v">{report.gbl.id}</div>
          {report.gbl.name && <div className="hm-n">{report.gbl.name}</div>}
        </div>
        <div>
          <div className="hm-l">Global Buying Group</div>
          <div className="hm-v">{bg[0]?.id ?? "—"}</div>
          {bg[0]?.name && (
            <div className="hm-n">
              {bg[0].name}
              {bg.length > 1 && ` +${bg.length - 1} more`}
            </div>
          )}
        </div>
        <div>
          <div className="hm-l">Customer IDs</div>
          <div className="hero-ids">
            {ids.map((i) => (
              <span className="hero-chip" key={i.cmr}>
                <span className="sw" style={{ background: i.color }} />
                {i.cmr}
              </span>
            ))}
          </div>
        </div>
      </div>
      {hidden > 0 && (
        <div className="hero-note">
          {hidden} more customer {plural(hidden, "ID")} under this customer{" "}
          {plural(hidden, "is", "are")} outside your access and not included.
        </div>
      )}
    </header>
  );
}

function Kpis({ v }: { v: View }) {
  const holders = v.ids.filter((i) => i.activeWos > 0).map((i) => i.cmr);
  const tiles: { label: string; value: string; sub: string; tone?: "amber" | "grey" }[] = [
    {
      label: "EC products",
      value: n(v.report.ecProducts.length),
      sub: "contracted across the customer",
    },
    {
      label: "Non-EC products",
      value: n(v.report.nonEcProducts.length),
      sub: "raising cases without EC cover",
    },
    {
      label: "Active contracts",
      value: n(v.activeWos),
      sub:
        holders.length === 0
          ? "none active today"
          : holders.length === 1
            ? `all on ${holders[0]}`
            : `on ${holders.length} customer IDs`,
    },
    {
      label: `Expiring in next ${EXPIRING_MONTHS} months`,
      value: n(v.expiringWos),
      sub: `of the ${n(v.activeWos)} active, by ${dt(v.windows.horizon)}`,
      tone: "amber",
    },
    {
      label: `Expired in last ${EXPIRED_MONTHS} months`,
      value: n(v.expiredWos),
      sub: `ended since ${dt(v.windows.since)}`,
      tone: "grey",
    },
  ];
  return (
    <section className="kpis">
      {tiles.map((t) => (
        <div className={`kpi${t.tone ? ` kpi-${t.tone}` : ""}`} key={t.label}>
          <div className="k-l">{t.label}</div>
          <div className="k-v">{t.value}</div>
          <div className="k-s">{t.sub}</div>
        </div>
      ))}
    </section>
  );
}

/**
 * Expired / expiring / later contracts per customer ID: a bar for the shape,
 * the three counts in columns beside it so no number depends on colour alone.
 */
function ContractStatusById({ v }: { v: View }) {
  const totalOf = (i: IdView) => i.expired + i.expiring + i.beyond;
  const mx = Math.max(1, ...v.ids.map(totalOf));
  const W = 300;
  const shared = v.sharedContracts;
  return (
    <section>
      <SectionTitle sub={`as of ${dt(v.report.generatedOn)}`}>
        Contract status by customer ID
      </SectionTitle>
      {v.ids.every((i) => totalOf(i) === 0) ? (
        <p className="empty">
          No contracts are active today or ended in the last {EXPIRED_MONTHS} months for these
          customer IDs.
        </p>
      ) : (
        <div className="card">
          <Legend
            items={[
              { color: CT_EXPIRED, label: `Expired in last ${EXPIRED_MONTHS} months` },
              { color: CT_SOON, label: `Expiring in next ${EXPIRING_MONTHS} months` },
              { color: CT_LATER, label: `Active beyond ${EXPIRING_MONTHS} months` },
            ]}
          />
          <div className="cs-row cs-head">
            <span>Customer ID</span>
            <span />
            <span>Expired</span>
            <span>Expiring</span>
            <span>Beyond {EXPIRING_MONTHS} months</span>
          </div>
          {v.ids.map((i) => {
            const t = totalOf(i);
            return (
              <div className="cs-row" key={i.cmr}>
                <IdChip id={i} />
                <div>
                  {t > 0 ? (
                    <Bar
                      segs={[
                        { value: i.expired, color: CT_EXPIRED },
                        { value: i.expiring, color: CT_SOON },
                        { value: i.beyond, color: CT_LATER },
                      ]}
                      width={(W * t) / mx}
                      height={12}
                      labelInside={false}
                    />
                  ) : (
                    <span className="muted">No current or recent contracts</span>
                  )}
                </div>
                <span className={i.expired ? "cs-n" : "cs-n cs-zero"}>{n(i.expired)}</span>
                <span className={i.expiring ? "cs-n" : "cs-n cs-zero"}>{n(i.expiring)}</span>
                <span className={i.beyond ? "cs-n" : "cs-n cs-zero"}>{n(i.beyond)}</span>
              </div>
            );
          })}
        </div>
      )}
      {shared.length === 1 && (
        <p className="cap">
          Work order {shared[0].label} appears under {joinList(shared[0].cmrs)} and is counted
          once in the totals above.
        </p>
      )}
      {shared.length > 1 && (
        <p className="cap">
          {shared.length} work orders appear under more than one customer ID and are each counted
          once in the totals above.
        </p>
      )}
    </section>
  );
}

/**
 * Every contract running today, listed under the customer ID that holds it.
 * A long list splits across pages by row; the ID is repeated at the top of
 * the next page when one ID's contracts are cut in two.
 */
function ActiveContracts({ v }: { v: View }) {
  const holders = v.ids.filter((i) => i.active.length > 0);
  const without = v.ids.filter((i) => i.active.length === 0);
  return (
    <section>
      <SectionTitle sub={`by customer ID · as of ${dt(v.report.generatedOn)}`}>
        Active contracts
      </SectionTitle>
      {holders.length === 0 ? (
        <p className="empty">No contracts are active today for these customer IDs.</p>
      ) : (
        <>
        {v.expiringWos > 0 && (
          <div className="ac-key">
            <Pill kind="amber">End date</Pill> ends in the next {EXPIRING_MONTHS} months
          </div>
        )}
        <table className="ac" data-split="">
          <thead>
            <tr>
              <th className="ac-id">Customer ID</th>
              <th>Project name</th>
              <th className="ac-wo">Work order number</th>
              <th className="ac-end">End date</th>
            </tr>
          </thead>
          <tbody>
            {holders.flatMap((i, k) =>
              i.active.map((c, r) => (
                <tr
                  key={`${i.cmr}-${c.workOrder}-${c.projectName}`}
                  className={r === 0 && k > 0 ? "ac-first" : undefined}
                  data-g={`ac${k}`}
                  data-first={r === 0 ? "1" : undefined}
                >
                  <td className="ac-id">{r === 0 && <IdChip id={i} />}</td>
                  <td>{c.projectName || <span className="muted">—</span>}</td>
                  <td className="ac-wo">{c.workOrder || <span className="muted">—</span>}</td>
                  <td className="ac-end">
                    {c.status === "soon" ? <Pill kind="amber">{dt(c.endDate)}</Pill> : dt(c.endDate)}
                  </td>
                </tr>
              )),
            )}
            {without.map((i) => (
              <tr key={`${i.cmr}-none`} className="ac-first">
                <td className="ac-id">
                  <IdChip id={i} />
                </td>
                <td colSpan={3} className="muted">
                  No active contracts
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </>
      )}
    </section>
  );
}

function CasesAtAGlance({ v }: { v: View }) {
  const colored = v.ids.filter((i) => i.color !== OTHER_ID_COL && i.src.totalCases > 0);
  const otherIds = v.ids.filter((i) => i.color === OTHER_ID_COL && i.src.totalCases > 0);
  const otherCases = otherIds.reduce((s, i) => s + i.src.totalCases, 0);
  const idSegs: (Seg & { row: ReactNode })[] = colored.map((i) => ({
    value: i.src.totalCases,
    color: i.color,
    // The legend row already carries the colour; the ID alone avoids a second swatch.
    row: <span className="strong">{i.cmr}</span>,
  }));
  if (otherCases > 0) {
    idSegs.push({ value: otherCases, color: OTHER_ID_COL, row: `Other IDs (${otherIds.length})` });
  }

  return (
    <section>
      <SectionTitle>Support cases at a glance</SectionTitle>
      {v.totalCases === 0 ? (
        <p className="empty">No support cases have been recorded for these customer IDs.</p>
      ) : (
        <div className="card">
          <div className="card-t">Cases by customer ID</div>
          <div className="donut-row donut-row-wide">
            <Donut segs={idSegs} size={136} thick={22} big={n(v.totalCases)} small="all cases" />
            <DonutLegend
              rows={idSegs.map((s) => ({
                color: s.color,
                label: s.row,
                value: s.value,
                of: v.totalCases,
              }))}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function IdCards({ v }: { v: View }) {
  return (
    <section>
      <SectionTitle>Customer IDs</SectionTitle>
      <div className="idcards">
        {v.ids.map((i) => {
          return (
            <div className="idcard" key={i.cmr} style={{ borderTopColor: i.color }}>
              <div className="idc-head">
                <IdChip id={i} />
                <span className="idc-period">{i.hasCases ? rng(i.src.dataRange) : ""}</span>
              </div>
              {i.hasCases ? (
                <>
                  <div className="idc-big">
                    {n(i.src.totalCases)} <span>{plural(i.src.totalCases, "case")}</span>
                  </div>
                  <div className="idc-sev">
                    {SEVS.map((s) => (
                      <div key={s}>
                        <div className="idc-sev-l">
                          <span className="sw-dot" style={{ background: SEV_COL[s] }} />
                          Sev{s}
                        </div>
                        <div className="idc-sev-v">{n(i.sev[s])}</div>
                      </div>
                    ))}
                  </div>
                  <div className="idc-sub">
                    {n(i.src.openCases)} open · {n(i.longCount)} long-running
                  </div>
                </>
              ) : (
                <div className="idc-none">No support cases recorded</div>
              )}
              <div className="idc-foot">
                <span>
                  <b>{i.src.ecProducts.length}</b> EC
                </span>
                <span>
                  <b>{i.src.nonEcProducts.length}</b> Non-EC
                </span>
                <span>
                  <b>{i.activeWos}</b> active {plural(i.activeWos, "contract")}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function EcCoverage({ v }: { v: View }) {
  const mx = Math.max(1, ...v.ids.map((i) => i.src.ecProducts.length + i.src.nonEcProducts.length));
  // Full-width card: 70px for the ID, room after the bar for "1 EC · 22 Non-EC".
  const W = 420;
  const anyElsewhere = v.ids.some((i) => i.src.coveredByOtherId.length > 0);

  return (
    <section>
      <SectionTitle>EC coverage</SectionTitle>
      <div className="card">
          <div className="card-t">EC and Non-EC products by customer ID</div>
          {v.ids.map((i) => {
            const ec = i.src.ecProducts.length;
            const other = i.src.coveredByOtherId.length;
            const none = i.src.nonEcProducts.length - other;
            return (
              <div className="cov-row" key={i.cmr}>
                <IdChip id={i} />
                <div className="cov-bar">
                  {ec + other + none > 0 ? (
                    <Bar
                      segs={[
                        { value: ec, color: COV_EC, label: String(ec) },
                        { value: other, color: COV_OTHER, label: String(other) },
                        { value: none, color: COV_NONE, label: String(none) },
                      ]}
                      width={(W * (ec + other + none)) / mx}
                      height={14}
                    />
                  ) : null}
                  <span className="cov-end">
                    {ec} EC · {i.src.nonEcProducts.length} Non-EC
                  </span>
                </div>
              </div>
            );
          })}
          <Legend
            items={[
              { color: COV_EC, label: "EC" },
              ...(anyElsewhere
                ? [{ color: COV_OTHER, label: "Non-EC, covered on another ID" }]
                : []),
              { color: COV_NONE, label: "Non-EC" },
            ]}
          />
      </div>
      {anyElsewhere && (
        <p className="cap">
          Some products are Non-EC on one customer ID but covered by an EC contract held under
          another ID of the same customer.
        </p>
      )}
    </section>
  );
}

/** Products counted once across every customer ID — the customer's global view. */
function TopProducts({ v }: { v: View }) {
  const top = v.products.slice(0, TOP_PRODUCTS);
  const mx = top[0]?.total || 1;
  const W = 300;
  const { gbl } = v.report;
  return (
    <section>
      <SectionTitle>
        Top {top.length > 0 && top.length < TOP_PRODUCTS ? top.length : TOP_PRODUCTS} distinct
        global products for {gbl.id}
        {gbl.name ? ` (${gbl.name})` : ""}
      </SectionTitle>
      {top.length === 0 ? (
        <p className="empty">No products have raised support cases.</p>
      ) : (
        <>
          <Legend
            items={[
              { color: COV_EC, label: "Covered by EC" },
              { color: COV_NONE, label: "Not covered" },
              { color: SEV_COL[1], label: "Sev1 cases", shape: "dot" },
            ]}
          />
          {top.map((p) => (
            <div className="hb" key={p.name}>
              <div className="hb-name">{p.name}</div>
              <div className="hb-body">
                <Bar
                  segs={[{ value: p.total, color: p.covered ? COV_EC : COV_NONE }]}
                  width={(W * p.total) / mx}
                  height={12}
                  labelInside={false}
                />
                <span className="hb-val">{n(p.total)}</span>
                {p.sev1 > 0 && (
                  <span className="hb-sev1">
                    <span className="sw-dot" style={{ background: SEV_COL[1] }} />
                    {n(p.sev1)} Sev1
                  </span>
                )}
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function EssentialManagement({ v }: { v: View }) {
  const casesNoContract = v.ids
    .filter((i) => i.src.em.totalCases > 0 && i.emWos === 0)
    .map((i) => i.cmr);
  const contractNoCases = v.ids
    .filter((i) => i.emWos > 0 && i.src.em.totalCases === 0)
    .map((i) => i.cmr);
  const any = v.totalEm > 0 || v.ids.some((i) => i.emWos > 0);
  const emSevTotal = SEVS.reduce((s, k) => s + v.emSev[k], 0);

  return (
    <section>
      <SectionTitle>Essential Management</SectionTitle>
      {!any ? (
        <p className="empty">No Essential Management cases or contracts for these customer IDs.</p>
      ) : (
        <>
          <div className="two">
            <div className="card">
              <div className="card-t">Share of all support cases</div>
              <div className="donut-row">
                <Donut
                  segs={[
                    { value: v.totalEm, color: EM_COL },
                    { value: v.totalCases - v.totalEm, color: REST_COL },
                  ]}
                  size={136}
                  thick={22}
                  big={`${pct(v.totalEm, v.totalCases)}%`}
                  small="Essential Mgmt"
                />
                <DonutLegend
                  rows={[
                    {
                      color: EM_COL,
                      label: "Essential Management",
                      value: v.totalEm,
                      of: v.totalCases,
                    },
                    {
                      color: REST_COL,
                      label: "Product support",
                      value: v.totalCases - v.totalEm,
                      of: v.totalCases,
                    },
                  ]}
                />
              </div>
            </div>
            <div className="card">
              <div className="card-t">By customer ID</div>
              {v.ids.map((i) => (
                <div className="em-row" key={i.cmr}>
                  <IdChip id={i} />
                  <span className="em-cases">
                    {i.src.em.totalCases > 0 ? (
                      <>
                        <b>{n(i.src.em.totalCases)}</b> cases · {n(i.src.em.sev1Cases)} Sev1
                      </>
                    ) : (
                      <span className="muted">No cases</span>
                    )}
                  </span>
                  {i.emWos > 0 ? (
                    <Pill kind="blue">
                      {i.emWos} active {plural(i.emWos, "contract")}
                    </Pill>
                  ) : (
                    <Pill kind="grey">No contract</Pill>
                  )}
                </div>
              ))}
              {emSevTotal >= 10 && (
                <div className="em-sev">
                  <div className="card-t">Severity of Essential Management cases</div>
                  <Bar
                    segs={SEVS.map((s) => ({
                      value: v.emSev[s],
                      color: SEV_COL[s],
                      label: `${pct(v.emSev[s], emSevTotal)}%`,
                    }))}
                    width={290}
                    height={16}
                  />
                  <Legend items={SEVS.map((s) => ({ color: SEV_COL[s], label: `Sev${s}` }))} />
                </div>
              )}
            </div>
          </div>
          {casesNoContract.length > 0 && contractNoCases.length > 0 && (
            <div className="callout">
              Essential Management cases are raised under {joinList(casesNoContract)}, while the
              active Essential Management contracts are held on {joinList(contractNoCases)}.
            </div>
          )}
        </>
      )}
    </section>
  );
}

function EndOfSupport({ v }: { v: View }) {
  const agg = new Map<
    string,
    { name: string; version: string; status: string; eos: string; ids: IdView[] }
  >();
  for (const i of v.ids) {
    for (const u of i.src.upgrades) {
      if (!u.endOfSupport) continue;
      const k = `${u.productName}\u0000${u.productVersion}`;
      const a = agg.get(k) ?? {
        name: u.productName,
        version: u.productVersion,
        status: u.lifecycleStatus,
        eos: u.endOfSupport,
        ids: [],
      };
      if (!a.ids.includes(i)) a.ids.push(i);
      agg.set(k, a);
    }
  }
  const items = [...agg.values()].sort(
    (a, b) => a.eos.localeCompare(b.eos) || a.name.localeCompare(b.name),
  );
  const shown = items.slice(0, EOS_ROWS);
  const rest = items.slice(EOS_ROWS);
  const today = v.report.generatedOn;

  const W = 300;
  const days = shown.map((u) => isoDays(u.eos));
  const t0 = isoDays(today);
  const lo = Math.min(t0, ...days) - 75;
  const hi = Math.max(t0, ...days) + 75;
  const x = (d: number) => ((d - lo) / (hi - lo)) * W;
  const yLo = new Date(lo * 86_400_000).getUTCFullYear();
  const yHi = new Date(hi * 86_400_000).getUTCFullYear();
  const ticks: { d: number; label: string }[] = [];
  for (let y = yLo; y <= yHi + 1; y++) {
    for (const m of yHi - yLo < 2 ? [1, 7] : [1]) {
      const d = isoDays(`${y}-${String(m).padStart(2, "0")}-01`);
      if (d > lo && d < hi) ticks.push({ d, label: m === 1 ? String(y) : `Jul ${y}` });
    }
  }
  const expired = items.filter((u) => u.status === "Expired").length;

  return (
    <section>
      <SectionTitle
        sub={
          items.length
            ? `${expired} out of support · ${items.length - expired} ending soon`
            : undefined
        }
      >
        Product versions reaching end of support
      </SectionTitle>
      {items.length === 0 ? (
        <p className="empty">No product versions in use are out of support or ending soon.</p>
      ) : (
        <>
          <Legend
            items={[
              { color: SEV_COL[1], label: "Out of support", shape: "dot" },
              { color: SEV_COL[2], label: "Support ending soon", shape: "dot" },
              { color: TEXT, label: "Today", shape: "line" },
            ]}
          />
          <table className="eos" data-split="">
            <thead>
              <tr>
                <th className="eos-p">Product and version</th>
                <th className="eos-t">
                  <svg width={W} height={16} viewBox={`0 0 ${W} 16`}>
                    {ticks.map((t) => (
                      <text
                        key={t.d}
                        x={x(t.d)}
                        y={11}
                        textAnchor="middle"
                        fontFamily={FONT}
                        fontSize={8.5}
                        fill={TEXT_2}
                      >
                        {t.label}
                      </text>
                    ))}
                  </svg>
                </th>
                <th className="eos-i">Customer IDs</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => {
                const px = x(isoDays(u.eos));
                const col = u.status === "Expired" ? SEV_COL[1] : SEV_COL[2];
                // Label beside the dot, on whichever side keeps it clear of the
                // Today line and inside the chart; a white backing covers any overlap.
                const label = dt(u.eos);
                const lw = label.length * 5.1 + 4;
                const todayX = x(t0);
                const fits = (r: boolean) => (r ? px + 9 + lw <= W : px - 9 - lw >= 0);
                const clear = (r: boolean) =>
                  r
                    ? todayX < px + 7 || todayX > px + 11 + lw
                    : todayX > px - 7 || todayX < px - 11 - lw;
                const right =
                  fits(true) && clear(true)
                    ? true
                    : fits(false) && clear(false)
                      ? false
                      : fits(true);
                const lx = right ? px + 7 : px - 9 - lw;
                return (
                  <tr key={`${u.name}-${u.version}`}>
                    <td className="eos-p">
                      <span className="strong">{u.name}</span>{" "}
                      <span className="muted">{u.version}</span>
                    </td>
                    <td className="eos-t">
                      <svg width={W} height={20} viewBox={`0 0 ${W} 20`}>
                        <line x1={0} x2={W} y1={10} y2={10} stroke="#e0e0e0" strokeWidth={1} />
                        {ticks.map((t) => (
                          <line
                            key={t.d}
                            x1={x(t.d)}
                            x2={x(t.d)}
                            y1={6}
                            y2={14}
                            stroke="#e0e0e0"
                            strokeWidth={1}
                          />
                        ))}
                        <line
                          x1={x(t0)}
                          x2={x(t0)}
                          y1={0}
                          y2={20}
                          stroke={TEXT}
                          strokeWidth={1.2}
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={px}
                          cy={10}
                          r={5}
                          fill={col}
                          stroke="#ffffff"
                          strokeWidth={1.5}
                        />
                        <rect x={lx} y={3} width={lw + 2} height={14} fill="#ffffff" />
                        <text
                          x={right ? px + 9 : px - 9}
                          y={13.2}
                          textAnchor={right ? "start" : "end"}
                          fontFamily={FONT}
                          fontSize={9}
                          fill={TEXT}
                        >
                          {dt(u.eos)}
                        </text>
                      </svg>
                    </td>
                    <td className="eos-i">
                      {u.ids.map((i) => (
                        <IdChip id={i} key={i.cmr} />
                      ))}
                    </td>
                  </tr>
                );
              })}
              {rest.length > 0 && (
                <tr className="eos-more">
                  <td colSpan={3}>
                    +{rest.length} more product {plural(rest.length, "version")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

/** Cases that took more than 30 days to resolve, counted per product across every ID. */
function LongRunning({ v }: { v: View }) {
  const byProduct = new Map<string, number>();
  for (const i of v.ids) {
    for (const g of i.src.longRunning) {
      byProduct.set(g.productName, (byProduct.get(g.productName) ?? 0) + g.caseCount);
    }
  }
  const ranked = [...byProduct.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const chart = ranked.slice(0, LONG_RUNNING_PRODUCTS);
  const mx = chart[0]?.[1] || 1;
  const W = 300;

  return (
    <section>
      <SectionTitle sub="took more than 30 days to resolve">Long-running cases by product</SectionTitle>
      {ranked.length === 0 ? (
        <p className="empty">No cases took more than 30 days to resolve.</p>
      ) : (
        <>
          {chart.map(([name, total]) => (
            <div className="hb" key={name}>
              <div className="hb-name">{name}</div>
              <div className="hb-body">
                <Bar
                  segs={[{ value: total, color: BAR_COL }]}
                  width={(W * total) / mx}
                  height={12}
                  labelInside={false}
                />
                <span className="hb-val">{n(total)}</span>
              </div>
            </div>
          ))}
          {ranked.length > chart.length && (
            <div className="hb-more">
              +{ranked.length - chart.length} more{" "}
              {plural(ranked.length - chart.length, "product")}
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ── Report ───────────────────────────────────────────────────────────────────

export function ConsolidatedInsightsReport({
  report,
  onReady,
}: {
  report: Report;
  onReady?: () => void;
}) {
  const v = buildView(report);
  useEffect(() => {
    onReady?.();
  }, [onReady]);

  return (
    <div className="ci-flow">
      <Hero v={v} />
      <Kpis v={v} />
      <ContractStatusById v={v} />
      <ActiveContracts v={v} />
      <CasesAtAGlance v={v} />
      <IdCards v={v} />
      <EcCoverage v={v} />
      <TopProducts v={v} />
      <EssentialManagement v={v} />
      <EndOfSupport v={v} />
      <LongRunning v={v} />
    </div>
  );
}
