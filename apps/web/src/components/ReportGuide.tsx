const STEPS = [
  {
    title: "Scan the Metrics",
    body: (
      <>
        Check the <strong>Debt Score</strong> (low is healthy, high is fragile), the number of <strong>Fragile Modules</strong>, and{" "}
        <strong>Stack Confidence</strong>.
      </>
    )
  },
  {
    title: "Trace the Trees",
    body: <>Browse directories, domains, and import couplings in the visualizer trees below to understand folder hierarchies and entry files.</>
  },
  {
    title: "Audit File Changes",
    body: (
      <>
        Click any file inside the lists or visual trees to open the <strong>Impact Analysis</strong> panel and see breakage risk before modifying code.
      </>
    )
  },
  {
    title: "Explore Architecture",
    body: (
      <>
        Switch to the <strong>Architecture</strong> tab to inspect domain boundaries, skip folders, and walk through structured request data flows.
      </>
    )
  }
];

export function ReportGuide({ visible, onShow, onHide }: { visible: boolean; onShow: () => void; onHide: () => void }) {
  if (!visible) {
    return (
      <div className="show-guide-bar">
        <button onClick={onShow} className="show-guide-btn">
          💡 Show Report Onboarding Guide
        </button>
      </div>
    );
  }

  return (
    <section className="onboarding-guide-panel" aria-label="Report Guide">
      <div className="guide-card">
        <div className="guide-header">
          <div className="guide-title-box">
            <span className="guide-icon" role="img" aria-label="Lightbulb">
              💡
            </span>
            <h4>How to Read This Onboarding Report</h4>
          </div>
          <button className="guide-dismiss-btn" onClick={onHide} title="Dismiss guide">
            Hide Guide
          </button>
        </div>
        <div className="guide-steps-grid">
          {STEPS.map((step, i) => (
            <div key={step.title} className="guide-step-card">
              <span className="step-num">{i + 1}</span>
              <h5>{step.title}</h5>
              <p>{step.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
