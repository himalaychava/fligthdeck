/**
 * Note + "Download Consolidated Insights" button on the Insights page.
 *
 * Shown only when this customer has 2+ customer IDs under the same GBL Client
 * ID and name, and the user can open at least two of them — the server decides
 * both. Clicking downloads the PDF directly; there is no preview. Hidden from
 * the per-ID page download (data-hide-in-report).
 */
import { useEffect, useState } from "react";
import { Button } from "@carbon/react";
import { Download, InformationFilled } from "@carbon/icons-react";
import type { Client } from "@/data/clients";
import { apiFetch } from "@/lib/apiFetch";
import { defaultReportFilename } from "@/lib/pdfExport";
import type {
  ConsolidatedInsightsReport,
  ConsolidatedSummary,
} from "@/lib/consolidatedInsightsTypes";

export function ConsolidatedInsightsNote({ client }: { client: Client }) {
  const [summary, setSummary] = useState<ConsolidatedSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setSummary(null);
    setError(null);
    apiFetch(`/api/demo/insights/${encodeURIComponent(client.clientId)}/consolidated/summary`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? (res.json() as Promise<ConsolidatedSummary>) : null))
      .then((s) => {
        if (alive) setSummary(s);
      })
      .catch(() => {
        // No note is the safe outcome when the check itself fails.
      });
    return () => {
      alive = false;
    };
  }, [client.clientId]);

  if (!summary?.eligible) return null;

  const partial = summary.accessibleIds < summary.totalIds;
  const text = partial
    ? `This customer has ${summary.totalIds} customer IDs under the same name. Download Consolidated Insights for a combined view across the ${summary.accessibleIds} you have access to.`
    : `This customer has ${summary.totalIds} customer IDs under the same name. Download Consolidated Insights for a combined view across all of them.`;

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/demo/insights/${encodeURIComponent(client.clientId)}/consolidated`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      const report = (await res.json()) as ConsolidatedInsightsReport;
      // Loaded on demand: the renderer, fonts and PDF libraries are only
      // needed once someone actually downloads.
      const { downloadConsolidatedInsightsPdf } = await import("@/lib/consolidatedPdfExport");
      await downloadConsolidatedInsightsPdf(
        report,
        // The GBL Client ID keeps two groups with the same customer name apart.
        defaultReportFilename(client.clientName, "Consolidated Insights", report.gbl.id),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Download failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-hide-in-report style={{ marginBottom: "1rem" }}>
      <div
        role="status"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          flexWrap: "wrap",
          background: "#edf5ff",
          border: "1px solid #d0e2ff",
          borderLeft: "4px solid #0043ce",
          padding: "0.5rem 0.5rem 0.5rem 0.875rem",
          fontSize: "0.8125rem",
          color: "#161616",
        }}
      >
        <InformationFilled
          size={16}
          style={{ color: "#0043ce", flex: "none" }}
          aria-hidden="true"
        />
        <span style={{ flex: "1 1 20rem" }}>{text}</span>
        <Button
          kind="primary"
          size="sm"
          renderIcon={busy ? undefined : Download}
          onClick={download}
          disabled={busy}
        >
          {busy ? "Preparing…" : "Download Consolidated Insights"}
        </Button>
      </div>
      {error && (
        <div role="alert" style={{ marginTop: "0.375rem", fontSize: "0.75rem", color: "#da1e28" }}>
          Couldn't create Consolidated Insights: {error}
        </div>
      )}
    </div>
  );
}
