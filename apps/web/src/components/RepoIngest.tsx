import type { FormEvent } from "react";
import { GitPullRequestArrow, Play } from "lucide-react";
import { DEMO_REPOS, type DemoRepo } from "../lib/demos";

interface RepoIngestProps {
  repoUrl: string;
  onRepoUrlChange: (url: string) => void;
  onSubmit: () => void;
  canSubmit: boolean;
  activeAnalysisId: string;
  onLoadDemo: (demo: DemoRepo) => void;
}

export function RepoIngest({ repoUrl, onRepoUrlChange, onSubmit, canSubmit, activeAnalysisId, onLoadDemo }: RepoIngestProps) {
  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <section className="repo-ingest-container">
      <form className="repo-command" aria-label="Repository ingestion" onSubmit={handleSubmit}>
        <GitPullRequestArrow aria-hidden="true" />
        <input
          value={repoUrl}
          onChange={(event) => onRepoUrlChange(event.target.value)}
          aria-label="GitHub repository URL"
          placeholder="https://github.com/owner/repo"
          type="url"
          required
        />
        <button type="submit" disabled={!canSubmit} title={canSubmit ? "Analyze repository" : "Sign in to analyze repositories"}>
          <Play aria-hidden="true" />
          Analyze
        </button>
      </form>

      <div className="demo-shortcuts" aria-label="Demo repositories">
        <span className="shortcuts-label">Try a demo repository:</span>
        <div className="shortcuts-buttons">
          {DEMO_REPOS.map((demo) => (
            <button
              key={demo.analysis.id}
              className={`shortcut-btn ${activeAnalysisId === demo.analysis.id ? "active" : ""}`}
              onClick={() => onLoadDemo(demo)}
            >
              {demo.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
