const STEPS = [
  { stage: "queued", label: "Queuing Job", desc: "Waiting for an indexing worker" },
  { stage: "fetching", label: "Fetching Codebase", desc: "Downloading the file tree, sources, manifests and recent commits" },
  { stage: "modeling", label: "Modeling Dependencies", desc: "Parsing imports into an internal dependency graph" },
  { stage: "scoring", label: "Calculating Technical Debt", desc: "Scoring churn, fan-in, size and test coverage per module" },
  { stage: "summarizing", label: "Synthesizing Summary", desc: "Writing the senior-engineer architecture narrative" }
];

const ORDER = ["queued", "fetching", "modeling", "scoring", "summarizing", "ready", "failed"];

export function PipelineProgress({ status, repoUrl }: { status: string; repoUrl: string }) {
  const currentIdx = ORDER.indexOf(status);

  return (
    <section className="analysis-loading-state" aria-label="Analyzing repository" aria-live="polite">
      <div className="loader-header">
        <div className="loader-spinner" />
        <h2>Ingesting and Analyzing Repository...</h2>
        <p>Please wait while Repo Doctor processes the repository at:</p>
        <code className="repo-url-display">{repoUrl}</code>
      </div>

      <div className="progress-stepper">
        {STEPS.map((step, idx) => {
          const stepIdx = ORDER.indexOf(step.stage);
          const done = currentIdx > stepIdx;
          const active = currentIdx === stepIdx;
          return (
            <div key={step.stage} className={`progress-step ${done ? "step-completed" : active ? "step-active" : "step-pending"}`}>
              <div className="step-marker">{done ? "✓" : idx + 1}</div>
              <div className="step-content">
                <strong className="step-title">{step.label}</strong>
                <span className="step-desc">{step.desc}</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Which header pipeline pill to highlight for a job status. */
export function pipelineStage(status: string | undefined) {
  if (!status || status === "ready" || status === "summarizing") return "explain";
  if (status === "queued" || status === "fetching") return "ingest";
  if (status === "modeling" || status === "scoring") return "analyze";
  return "";
}
