import { Brain, GitCommitHorizontal, Wrench } from "lucide-react";
import type { RepoAnalysis } from "@repo-doctor/shared";
import { ScoreBreakdown } from "./ScoreBreakdown";

export function EvidenceSection({ analysis, onFileClick }: { analysis: RepoAnalysis; onFileClick: (path: string) => void }) {
  return (
    <>
      <section className="section-band" id="evidence">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Deterministic risk</span>
            <h2>Fragile modules</h2>
          </div>
          <span className={`debt-pill debt-${analysis.debtBand}`}>{analysis.debtBand}</span>
        </div>
        <div className="risk-table">
          {analysis.fragileModules.length === 0 && <p>No fragile modules were detected.</p>}
          {analysis.fragileModules.map((module) => (
            <article key={module.path} className="risk-card">
              <button type="button" className="risk-header clickable" onClick={() => onFileClick(module.path)} title="Open impact analysis">
                <strong>{module.path}</strong>
                <span>{module.risk}/100</span>
              </button>
              {module.reasons.length > 0 && <p className="risk-reasons">{module.reasons.join(" · ")}</p>}
              <p>{module.recommendedAction}</p>
              {module.breakdown && <ScoreBreakdown factors={module.breakdown} total={module.risk} />}
            </article>
          ))}
        </div>
      </section>

      <section className="section-band split-flow">
        <div>
          <span className="eyebrow">Stack detection</span>
          <h2>Detected technologies</h2>
          <div className="tag-grid">
            {[...analysis.stack.languages, ...analysis.stack.frameworks, ...analysis.stack.databases].map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
        </div>
        <div>
          <span className="eyebrow">Entry points</span>
          <h2>Start tracing here</h2>
          <div className="edge-list">
            {analysis.entryPoints.map((entry) => (
              <button key={entry} type="button" className="clickable" onClick={() => onFileClick(entry)}>
                <GitCommitHorizontal aria-hidden="true" />
                <strong>{entry}</strong>
                <Brain aria-hidden="true" />
                <span>boot path</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="section-band implementation-note">
        <Wrench aria-hidden="true" />
        <p>
          Structure, dependency, entry-point, reading-order, and risk calculations are deterministic. AI is used only to summarize and explain the
          computed findings.
        </p>
      </section>
    </>
  );
}
