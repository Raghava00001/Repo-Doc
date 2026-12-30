import { Activity, Code2, ShieldAlert } from "lucide-react";
import type { DebtBand, RepoAnalysis } from "@repo-doctor/shared";
import { ActionList } from "./ActionList";
import { Markdown } from "./Markdown";
import { Metric } from "./Metric";

const BAND_TONES: Record<DebtBand, "good" | "warn" | "danger"> = { healthy: "good", watch: "warn", risky: "warn", critical: "danger" };

export function ActionsTab({ analysis, onFileClick }: { analysis: RepoAnalysis; onFileClick: (path: string) => void }) {
  return (
    <>
      <section className="section-band action-hero" id="actions">
        <div>
          <span className="eyebrow">Read first</span>
          <h2>{analysis.readFirst[0]?.target ?? "README.md"}</h2>
          <p>{analysis.readFirst[0]?.reason ?? "Start with the repository overview and setup path."}</p>
        </div>
        <div className="metrics-row">
          <Metric icon={<Activity />} label="Debt score" value={`${analysis.debtScore}/100`} tone={BAND_TONES[analysis.debtBand]} />
          <Metric icon={<ShieldAlert />} label="Fragile modules" value={String(analysis.fragileModules.length)} tone={analysis.fragileModules.length ? "danger" : "good"} />
          <Metric icon={<Code2 />} label="Stack confidence" value={`${analysis.stack.confidence}%`} />
        </div>
      </section>

      <section className="section-band two-column">
        <div>
          <span className="eyebrow">What to read first</span>
          <ActionList items={analysis.readFirst} onFileClick={onFileClick} />
        </div>
        <div>
          <span className="eyebrow">What to fix first</span>
          <ActionList items={analysis.fixFirst} onFileClick={onFileClick} />
        </div>
      </section>

      <section className="section-band two-column">
        <div className="section-copy">
          <span className="eyebrow">Plain-English summary</span>
          <h2>Repository model</h2>
          <p>{analysis.projectSummary}</p>
          <h3>Explanation</h3>
          <p className="flow-step-evidence">
            Rephrases the findings on this page. AI-written text is kept only if every file and score it cites exists in the analysis; otherwise a
            template summary is shown.
          </p>
          <Markdown text={analysis.aiExplanation} />
        </div>
        <div className="reading-list">
          {analysis.readingOrder.map((step) => (
            <button key={step.path} type="button" className="reading-item clickable" onClick={() => onFileClick(step.path)}>
              <span>{step.order}</span>
              <div>
                <strong>{step.path}</strong>
                <p>{step.why}</p>
              </div>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}
