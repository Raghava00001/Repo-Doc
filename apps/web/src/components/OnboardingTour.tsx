import type { ReactNode } from "react";

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: "Welcome to Repo Doctor! 🩺",
    body: (
      <>
        <p>Repo Doctor helps you understand an unfamiliar codebase in minutes by analyzing code structures, dependencies, and risk areas.</p>
        <p>Let&apos;s take a quick 1-minute tour of the key features.</p>
      </>
    )
  },
  {
    title: "1. Ingestion & Demo Shortcuts",
    body: (
      <p>
        Paste any public or private GitHub repository URL to index it, or click the <strong>Demo Shortcuts</strong> to instantly load
        pre-analyzed codebases (TypeScript, Rust, or Python).
      </p>
    )
  },
  {
    title: "2. Visual Codebase Trees",
    body: <p>Browse directories, domain layers, and import connections. Click any file to inspect details, see entry markers, or analyze coupling links.</p>
  },
  {
    title: "3. Action Dashboard & Metrics",
    body: (
      <p>
        Observe the calculated <strong>Technical Debt Score</strong> and follow the <strong>Read First</strong> and <strong>Fix First</strong>{" "}
        checklists to start contributing safely.
      </p>
    )
  },
  {
    title: "4. Senior Engineer Architecture Flow",
    body: (
      <p>
        Switch to the <strong>Architecture</strong> tab to trace request/data flows and review domain boundaries written in plain English.
      </p>
    )
  }
];

interface OnboardingTourProps {
  step: number;
  onStepChange: (step: number) => void;
  onFinish: () => void;
}

export function OnboardingTour({ step, onStepChange, onFinish }: OnboardingTourProps) {
  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;

  return (
    <div className="tour-backdrop-overlay" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="tour-card">
        <div className="tour-badge">
          Step {step + 1} of {STEPS.length}
        </div>

        <div className="tour-step-content">
          <h3 id="tour-title">{current.title}</h3>
          {current.body}
        </div>

        <div className="tour-controls">
          <button className="tour-skip-btn" onClick={onFinish}>
            Skip Tour
          </button>
          <div className="tour-nav-btns">
            {step > 0 && (
              <button className="tour-prev-btn" onClick={() => onStepChange(step - 1)}>
                Back
              </button>
            )}
            <button className="tour-next-btn" onClick={() => (isLast ? onFinish() : onStepChange(step + 1))} autoFocus>
              {isLast ? "Finish" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
