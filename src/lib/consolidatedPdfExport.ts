/**
 * Consolidated Insights → PDF, as a direct download. Nothing is shown on screen.
 *
 *  1. Mount the report off-screen at A4 width (794 CSS px).
 *  2. Lay its blocks onto fixed-height A4 pages, splitting long tables by row
 *     (the header row repeats; a section never breaks mid-row).
 *  3. Capture each page separately and add it to the PDF as one A4 image,
 *     losslessly compressed.
 *  4. Remove everything.
 *
 * Page-by-page capture at a fixed width is what keeps the PDF identical to the
 * design: no slicing of one tall image, and no dependence on the window size.
 *
 * The report uses its own "CI Plex" font face built from the bundled IBM Plex
 * Sans files, so the capture never depends on Carbon's CDN fonts.
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { toCanvas } from "html-to-image";
import { jsPDF } from "jspdf";
import plexLight from "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Light.woff2?url";
import plexRegular from "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Regular.woff2?url";
import plexMedium from "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Medium.woff2?url";
import plexSemiBold from "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-SemiBold.woff2?url";
import plexItalic from "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Italic.woff2?url";
import { ConsolidatedInsightsReport } from "@/components/insights/consolidated/ConsolidatedInsightsReport";
import type { ConsolidatedInsightsReport as Report } from "@/lib/consolidatedInsightsTypes";

const PAGE_W_PX = 794;
const PAGE_H_PX = 1123;
const PIXEL_RATIO = 2;
/** A split table keeps at least this many rows on each side of the break. */
const MIN_ROWS = 3;
const FONT_FAMILY = "CI Plex";
const FONT_STYLE_ID = "ci-report-fonts";

const FONT_FACES: { url: string; weight: number; style: "normal" | "italic" }[] = [
  { url: plexLight, weight: 300, style: "normal" },
  { url: plexRegular, weight: 400, style: "normal" },
  { url: plexItalic, weight: 400, style: "italic" },
  { url: plexMedium, weight: 500, style: "normal" },
  { url: plexSemiBold, weight: 600, style: "normal" },
];

// ── Fonts ────────────────────────────────────────────────────────────────────

let fontCssPromise: Promise<string> | null = null;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read font"));
    reader.readAsDataURL(blob);
  });
}

/**
 * @font-face rules with the fonts inlined as data URLs. Used twice: on the page
 * for layout, and handed to the capture so it embeds exactly these five files
 * instead of scanning every stylesheet for fonts.
 */
function reportFontCss(): Promise<string> {
  fontCssPromise ??= Promise.all(
    FONT_FACES.map(async (f) => {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(`Could not load report font (${res.status})`);
      const data = await blobToDataUrl(await res.blob());
      return `@font-face{font-family:"${FONT_FAMILY}";font-style:${f.style};font-weight:${f.weight};font-display:block;src:url("${data}") format("woff2");}`;
    }),
  )
    .then((rules) => rules.join("\n"))
    .catch((e) => {
      fontCssPromise = null; // let the next click retry
      throw e;
    });
  return fontCssPromise;
}

async function ensureFontsLoaded(css: string): Promise<void> {
  if (!document.getElementById(FONT_STYLE_ID)) {
    const style = document.createElement("style");
    style.id = FONT_STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }
  await Promise.all(
    FONT_FACES.map((f) => document.fonts.load(`${f.style} ${f.weight} 12px "${FONT_FAMILY}"`)),
  );
}

// ── Pagination ───────────────────────────────────────────────────────────────

/**
 * Move trailing rows of `table` out of `block` until the page no longer
 * overflows, and return a continuation block holding them. Null when even
 * `minRows` rows do not fit; the block is then left untouched.
 */
function splitToFit(
  block: HTMLElement,
  table: HTMLTableElement,
  overflows: () => boolean,
  minRows: number,
): HTMLElement | null {
  const tbody = table.tBodies[0];
  if (!tbody) return null;
  const rows = Array.from(tbody.rows);
  if (rows.length <= minRows) return null;

  // Anything after the table (footnotes) travels with the last part.
  const tail: Element[] = [];
  for (let el = table.nextElementSibling; el; el = el.nextElementSibling) tail.push(el);
  tail.forEach((el) => el.remove());

  const moved: HTMLTableRowElement[] = [];
  do {
    const row = rows[rows.length - 1 - moved.length];
    row.remove();
    moved.unshift(row);
  } while (overflows() && rows.length - moved.length > minRows);

  // A group heading row never ends a page on its own: it moves with its rows.
  while (rows.length - moved.length > minRows) {
    const last = rows[rows.length - 1 - moved.length];
    if (last.dataset.head !== "row") break;
    last.remove();
    moved.unshift(last);
  }

  if (overflows()) {
    moved.forEach((r) => tbody.appendChild(r));
    tail.forEach((el) => block.appendChild(el));
    return null;
  }

  const cont = block.cloneNode(true) as HTMLElement;
  // The continuation keeps the heading and the table, not the intro lines.
  for (const el of Array.from(cont.children)) {
    if (el.tagName !== "H2" && el.tagName !== "TABLE") el.remove();
  }
  const h2 = cont.querySelector(":scope > h2");
  if (h2) {
    // Join an existing subtitle ("… · continued") rather than float a second one.
    const existing = h2.querySelector(":scope > .h-sub");
    if (existing) {
      existing.textContent = `${existing.textContent} · continued`;
    } else {
      const sub = document.createElement("span");
      sub.className = "h-sub";
      sub.textContent = "continued";
      h2.appendChild(sub);
    }
  }
  const contBody = cont.querySelector<HTMLTableElement>(":scope > table")?.tBodies[0];
  if (!contBody) return null;
  contBody.replaceChildren(...moved);

  // A row group cut in two repeats its label on the next page: a heading row
  // (data-head="row") is repeated whole, otherwise the first cell is copied.
  const first = moved[0];
  const group = first.dataset.g;
  if (group && !first.dataset.first) {
    const head = rows.find((r) => r.dataset.g === group && r.dataset.first);
    if (head?.dataset.head === "row") {
      const again = head.cloneNode(true) as HTMLTableRowElement;
      const label = again.cells[0];
      if (label) {
        const note = document.createElement("span");
        note.className = "muted";
        note.textContent = " · continued";
        label.appendChild(note);
      }
      contBody.prepend(again);
    } else if (head && first.cells[0] && head.cells[0]) {
      first.cells[0].innerHTML = head.cells[0].innerHTML;
    }
  }

  tail.forEach((el) => cont.appendChild(el));
  return cont;
}

/** Lay the flow's blocks onto A4 pages inside `into`. Returns the page elements. */
function paginate(flow: HTMLElement, into: HTMLElement, footerLeft: string): HTMLElement[] {
  const pages: HTMLElement[] = [];
  let body!: HTMLElement;

  const newPage = () => {
    const page = document.createElement("div");
    page.className = "ci-page";
    body = document.createElement("div");
    body.className = "ci-page-body";
    const foot = document.createElement("footer");
    foot.className = "ci-pf";
    const left = document.createElement("span");
    left.textContent = footerLeft;
    const right = document.createElement("span");
    right.className = "ci-pf-num";
    foot.append(left, right);
    page.append(body, foot);
    into.appendChild(page);
    pages.push(page);
  };
  const overflows = () => body.scrollHeight > body.clientHeight + 1;

  newPage();
  for (const source of Array.from(flow.children) as HTMLElement[]) {
    let pending: HTMLElement | null = source.cloneNode(true) as HTMLElement;
    for (let guard = 0; pending && guard < 100; guard++) {
      body.appendChild(pending);
      if (!overflows()) break;

      const alone = body.children.length === 1;
      const table: HTMLTableElement | null = pending.querySelector<HTMLTableElement>(
        ":scope > table[data-split]",
      );
      const rest: HTMLElement | null = table
        ? splitToFit(pending, table, overflows, alone ? 1 : MIN_ROWS)
        : null;
      if (rest) {
        newPage();
        pending = rest;
        continue;
      }
      if (alone) {
        // Taller than a whole page and cannot split: keep it (clipped) rather than loop.
        newPage();
        break;
      }
      body.removeChild(pending);
      newPage();
    }
  }

  const last = pages[pages.length - 1];
  if (pages.length > 1 && last.querySelector(".ci-page-body")?.children.length === 0) {
    last.remove();
    pages.pop();
  }
  pages.forEach((p, k) => {
    const num = p.querySelector(".ci-pf-num");
    if (num) num.textContent = `Page ${k + 1} of ${pages.length}`;
  });
  return pages;
}

// ── Download ─────────────────────────────────────────────────────────────────

function formatGenerated(iso: string): string {
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d} ${months[m - 1]} ${y}` : iso;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

/** Build the Consolidated Insights PDF from the server payload and download it. */
export async function downloadConsolidatedInsightsPdf(
  report: Report,
  filename: string,
): Promise<void> {
  const fontCss = await reportFontCss();
  await ensureFontsLoaded(fontCss);

  const host = document.createElement("div");
  host.className = "ci-root";
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    width: `${PAGE_W_PX}px`,
    pointerEvents: "none",
  });
  const flowMount = document.createElement("div");
  const pagesMount = document.createElement("div");
  host.append(flowMount, pagesMount);
  document.body.appendChild(host);
  const root = createRoot(flowMount);

  try {
    await new Promise<void>((resolve) => {
      root.render(createElement(ConsolidatedInsightsReport, { report, onReady: resolve }));
    });
    await nextFrame();

    const flow = flowMount.querySelector<HTMLElement>(".ci-flow");
    if (!flow) throw new Error("The report did not render.");
    const footerLeft = `${report.customerName} · Consolidated Insights · Generated ${formatGenerated(report.generatedOn)}`;
    const pages = paginate(flow, pagesMount, footerLeft);
    await nextFrame();

    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    pdf.setProperties({
      title: `${report.customerName} — Consolidated Insights`,
      subject: "Consolidated Insights",
      creator: "FlightDeck",
    });
    for (let k = 0; k < pages.length; k++) {
      const canvas = await toCanvas(pages[k], {
        width: PAGE_W_PX,
        height: PAGE_H_PX,
        pixelRatio: PIXEL_RATIO,
        backgroundColor: "#ffffff",
        fontEmbedCSS: fontCss,
      });
      if (k > 0) pdf.addPage();
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, 210, 297, undefined, "FAST");
    }
    pdf.save(filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
  } finally {
    root.unmount();
    host.remove();
  }
}
