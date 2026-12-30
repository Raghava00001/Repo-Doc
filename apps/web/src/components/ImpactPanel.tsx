import { useEffect } from "react";
import { AlertTriangle, ArrowRight, FileCode2, GitBranch, TestTube, X, Zap } from "lucide-react";
import type { ImpactReport } from "@repo-doctor/shared";
import { Markdown } from "./Markdown";
import { ScoreBreakdown } from "./ScoreBreakdown";

interface ImpactPanelProps {
  impact: ImpactReport;
  onClose: () => void;
}

const RELATIONSHIP_LABELS: Record<string, { label: string; color: string }> = {
  "imported-by": { label: "Imported by", color: "var(--accent)" },
  "imports": { label: "Imports", color: "var(--text-muted)" },
  "tested-by": { label: "Tested by", color: "var(--color-primary)" },
  "co-changed": { label: "Co-changed", color: "#f59e0b" },
  "same-domain": { label: "Same domain", color: "#8b5cf6" }
};

export function ImpactPanel({ impact, onClose }: ImpactPanelProps) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const fileName = impact.targetFile.split("/").pop() ?? impact.targetFile;
  const riskTone = impact.breakageRisk >= 70 ? "danger" : impact.breakageRisk >= 40 ? "warn" : "ok";

  return (
    <div className="impact-panel-overlay" onClick={onClose}>
      <aside className="impact-panel" onClick={(e) => e.stopPropagation()} aria-label="Impact analysis">
        <header className="impact-header">
          <div>
            <span className="eyebrow">Impact analysis</span>
            <h2>
              <FileCode2 aria-hidden="true" />
              {fileName}
            </h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close panel">
            <X />
          </button>
        </header>

        <div className="impact-metrics-row">
          <div className={`impact-metric ${riskTone}`}>
            <Zap aria-hidden="true" />
            <div>
              <span className="metric-value">{impact.breakageRisk}/100</span>
              <span className="metric-label">Breakage risk</span>
            </div>
          </div>
          <div className="impact-metric">
            <GitBranch aria-hidden="true" />
            <div>
              <span className="metric-value">{impact.impactRadius}</span>
              <span className="metric-label" title="Non-test files that import this file, directly or through a chain of imports">
                Impact radius
              </span>
            </div>
          </div>
          <div className="impact-metric">
            <TestTube aria-hidden="true" />
            <div>
              <span className="metric-value">{impact.nearbyTests.length}</span>
              <span className="metric-label">Nearby tests</span>
            </div>
          </div>
        </div>

        {impact.graphSource === "heuristic" && (
          <p className="graph-source-warning" role="note">
            The source code could not be parsed, so these relationships are guessed from file names. Treat them as leads, not facts.
          </p>
        )}

        {impact.riskBreakdown && <ScoreBreakdown factors={impact.riskBreakdown} total={impact.breakageRisk} title="How breakage risk is calculated" />}

        <div className="impact-explanation">
          <Markdown text={impact.explanation} />
        </div>

        {impact.directDependents.length > 0 && (
          <section className="impact-section">
            <h3>Direct dependents</h3>
            <div className="impact-edge-list">
              {impact.directDependents.map((dep) => {
                const rel = RELATIONSHIP_LABELS[dep.relationship] ?? { label: dep.relationship, color: "var(--text-muted)" };
                return (
                  <div key={dep.path} className="impact-edge">
                    <ArrowRight style={{ color: rel.color }} aria-hidden="true" />
                    <div className="impact-edge-info">
                      <strong>{dep.path.split("/").pop()}</strong>
                      <span className="impact-edge-path">{dep.path}</span>
                    </div>
                    <span className="impact-edge-badge" style={{ borderColor: rel.color, color: rel.color }}>{rel.label}</span>
                    <span className="impact-strength">{dep.strength}%</span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {impact.likelyUpdates.length > 0 && (
          <section className="impact-section">
            <h3>
              <AlertTriangle aria-hidden="true" />
              Likely needs updates
            </h3>
            <ul className="impact-file-list">
              {impact.likelyUpdates.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          </section>
        )}

        {impact.nearbyTests.length > 0 && (
          <section className="impact-section">
            <h3>
              <TestTube aria-hidden="true" />
              Test coverage
            </h3>
            <ul className="impact-file-list">
              {impact.nearbyTests.map((test) => (
                <li key={test}>{test}</li>
              ))}
            </ul>
          </section>
        )}

        {impact.transitiveFiles.length > 0 && (
          <section className="impact-section">
            <h3>Transitive impact</h3>
            <ul className="impact-file-list dimmed">
              {impact.transitiveFiles.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
