import type { FormEvent } from "react";
import { GitPullRequestArrow, Play } from "lucide-react";
import { isJobActive, type RepositorySummary } from "../lib/api";
import { DEMO_REPOS, type DemoRepo } from "../lib/demos";

interface RepoIngestProps {
  repoUrl: string;
  onRepoUrlChange: (url: string) => void;
  onSubmit: () => void;
  canSubmit: boolean;
  activeAnalysisId: string;
  onLoadDemo: (demo: DemoRepo) => void;
  /** The user's own repositories, newest first; empty when signed out. */
  repositories: RepositorySummary[];
  activeRepositoryId: string | null;
  onOpenRepository: (repository: RepositorySummary) => void;
}

export function RepoIngest({
  repoUrl,
  onRepoUrlChange,
  onSubmit,
  canSubmit,
  activeAnalysisId,
  onLoadDemo,
  repositories,
  activeRepositoryId,
  onOpenRepository
}: RepoIngestProps) {
  // A repository whose only job failed has nothing to open; its URL can simply be submitted again.
  const openable = repositories.filter((repository) => repository.analyses.length > 0 || isJobActive(repository.jobs[0]));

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

      {openable.length > 0 && (
        <div className="demo-shortcuts" role="group" aria-label="Your repositories">
          <span className="shortcuts-label">Your repositories:</span>
          <div className="shortcuts-buttons">
            {openable.map((repository) => (
              <button
                key={repository.id}
                type="button"
                className={`shortcut-btn ${activeRepositoryId === repository.id ? "active" : ""}`}
                onClick={() => onOpenRepository(repository)}
              >
                {repository.name}
              </button>
            ))}
          </div>
        </div>
      )}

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
