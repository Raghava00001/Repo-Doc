import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import type { DependencyManifest, ImpactReport, RepoAnalysis, RepoFile } from "@repo-doctor/shared";
import {
  DEMO_ONLY,
  fetchAnalysisFiles,
  fetchImpact,
  getIndexJob,
  getLatestAnalysis,
  getCurrentUser,
  isJobActive,
  listRepositories,
  logout,
  startRepositoryIndex,
  UnauthorizedError,
  type IndexJob,
  type RepositorySummary,
  type User
} from "./lib/api";
import { buildDemoImpact, DEMO_REPOS, findDemoByUrl, isDemoAnalysis, type DemoRepo } from "./lib/demos";
import { ActionsTab } from "./components/ActionsTab";
import { ArchitecturePanel } from "./components/ArchitecturePanel";
import { AuthPanel } from "./components/AuthPanel";
import { EvidenceSection } from "./components/EvidenceSection";
import { ImpactPanel } from "./components/ImpactPanel";
import { OnboardingTour } from "./components/OnboardingTour";
import { PipelineProgress, pipelineStage } from "./components/PipelineProgress";
import { RepoIngest } from "./components/RepoIngest";
import { ReportGuide } from "./components/ReportGuide";
import { Sidebar, type DashboardTab } from "./components/Sidebar";
import { WorkspaceTrees } from "./components/WorkspaceTrees";

/** Where v1.0 kept the bearer token. Cleared on load: sessions now live in an httpOnly cookie. */
const LEGACY_AUTH_KEY = "repo-doctor-auth";
const TOUR_KEY = "repodoctor-seen-tour";
/** The repository to reopen after a page refresh. */
const LAST_REPOSITORY_KEY = "repodoctor-last-repository";
const GUIDE_KEY = "repodoctor-hide-guide";
const IDLE_STATUS = DEMO_ONLY
  ? "Select one of the three sample repositories to explore its analysis"
  : "Select a demo repository or paste a GitHub URL to start an analysis";
const DEFAULT_DEMO = DEMO_REPOS[0];

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [repoUrl, setRepoUrl] = useState(DEFAULT_DEMO.url);
  const [status, setStatus] = useState(IDLE_STATUS);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [repositoryId, setRepositoryId] = useState<string | null>(null);
  const [job, setJob] = useState<IndexJob | null>(null);
  const [repositories, setRepositories] = useState<RepositorySummary[]>([]);
  const [analysis, setAnalysis] = useState<RepoAnalysis>(DEFAULT_DEMO.analysis);
  const [files, setFiles] = useState<RepoFile[]>(DEFAULT_DEMO.files);
  const [manifests, setManifests] = useState<DependencyManifest[]>(DEFAULT_DEMO.manifests);
  const [importGraph, setImportGraph] = useState<Record<string, string[]> | null>(DEFAULT_DEMO.importGraph);

  const [activeTab, setActiveTab] = useState<DashboardTab>("actions");
  const [impactReport, setImpactReport] = useState<ImpactReport | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);

  const [showReportGuide, setShowReportGuide] = useState(() => localStorage.getItem(GUIDE_KEY) !== "true");
  const [tourStep, setTourStep] = useState<number | null>(() => (localStorage.getItem(TOUR_KEY) === "true" ? null : 0));

  /** Changes whenever another repository is shown, so late responses for the previous one are dropped. */
  const viewId = useRef(0);

  // Restore the session from the cookie on load.
  useEffect(() => {
    localStorage.removeItem(LEGACY_AUTH_KEY);
    if (DEMO_ONLY) {
      setCheckingSession(false);
      return;
    }
    getCurrentUser()
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setCheckingSession(false));
  }, []);

  const showDemo = useCallback((demo: DemoRepo) => {
    viewId.current++;
    setAnalysis(demo.analysis);
    setFiles(demo.files);
    setManifests(demo.manifests);
    setImportGraph(demo.importGraph);
    setRepoUrl(demo.url);
    setJob(null);
    setRepositoryId(null);
    setImpactReport(null);
    setImpactError(null);
    setImpactLoading(false);
  }, []);

  /**
   * Forget the session locally; `endSession` also tells the API to clear the cookie. The
   * repository on screen may be private, so a sample takes its place.
   */
  const signOut = useCallback(
    (reason?: string) => {
      setUser(null);
      setRepositories([]);
      showDemo(DEFAULT_DEMO);
      setStatus(IDLE_STATUS);
      if (reason) setError(reason);
    },
    [showDemo]
  );

  async function endSession() {
    await logout().catch(() => undefined);
    localStorage.removeItem(LAST_REPOSITORY_KEY);
    signOut();
  }

  /** Report an API failure; an expired session signs the user out instead of showing a raw 401. */
  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof UnauthorizedError) signOut(err.message);
      else setError(err instanceof Error ? err.message : fallback);
    },
    [signOut]
  );

  /** Show a repository's newest analysis. Resolves to false if `isCurrent` says the user moved on meanwhile. */
  const showLatestAnalysis = useCallback(async (id: string, isCurrent: () => boolean) => {
    const latest = await getLatestAnalysis(id);
    let filesData: Awaited<ReturnType<typeof fetchAnalysisFiles>> | null = null;
    try {
      filesData = await fetchAnalysisFiles(latest.analysis.id);
    } catch (filesErr) {
      console.error("Unable to load indexed repository files list:", filesErr);
    }
    if (!isCurrent()) return false;

    setAnalysis(latest.analysis);
    setImpactReport(null);
    // Without a file list show none, never the previous repository's.
    setFiles(filesData?.files ?? []);
    setManifests(filesData?.manifests ?? []);
    setImportGraph(filesData?.importGraph ?? null);
    setStatus(
      filesData?.truncated
        ? "Analysis ready. This repository is very large, so only the first 5,000 files were indexed."
        : "Analysis ready. Start with the read-first and fix-first actions below."
    );
    localStorage.setItem(LAST_REPOSITORY_KEY, id);
    return true;
  }, []);

  const openRepository = useCallback(
    async (repository: RepositorySummary) => {
      const view = ++viewId.current;
      setError(null);
      setImpactReport(null);
      setImpactError(null);
      setImpactLoading(false);
      setRepoUrl(repository.url);
      setRepositoryId(repository.id);

      const latestJob = repository.jobs[0];
      if (isJobActive(latestJob)) {
        setJob(latestJob);
        setStatus(`Indexing status: ${latestJob.status}`);
        return;
      }
      setJob(null);
      setStatus(`Opening ${repository.name}…`);
      try {
        await showLatestAnalysis(repository.id, () => viewId.current === view);
      } catch (err) {
        if (viewId.current === view) handleApiError(err, "Unable to open this repository");
      }
    },
    [showLatestAnalysis, handleApiError]
  );

  // List the user's repositories after signing in, and reopen the last one viewed.
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const view = viewId.current;
    listRepositories()
      .then((response) => {
        if (cancelled) return;
        setRepositories(response.repositories);
        const lastId = localStorage.getItem(LAST_REPOSITORY_KEY);
        const last = response.repositories.find((repository) => repository.id === lastId);
        // Not if the user already opened something while the list was loading.
        if (last && viewId.current === view) void openRepository(last);
      })
      .catch((err: unknown) => {
        if (!cancelled) handleApiError(err, "Unable to load your repositories");
      });
    return () => {
      cancelled = true;
    };
  }, [userId, openRepository, handleApiError]);

  // Poll the indexing job until it finishes.
  const jobActive = isJobActive(job);
  useEffect(() => {
    if (!userId || !repositoryId || !jobActive) return;
    let cancelled = false;
    let polling = false;

    const timer = window.setInterval(async () => {
      if (polling) return; // a slow response must not overlap the next poll
      polling = true;
      try {
        const next = await getIndexJob(repositoryId);
        if (cancelled) return;

        if (next.job.status !== "ready") {
          setJob(next.job);
          setStatus(`Indexing status: ${next.job.status}`);
          return;
        }

        // Load the results *before* marking the job ready: setting a terminal status
        // re-runs this effect, whose cleanup would discard the in-flight responses.
        if (!(await showLatestAnalysis(repositoryId, () => !cancelled))) return;
        setJob(next.job);
        // The list is a convenience: failing to refresh it must not hide the new analysis.
        listRepositories().then((response) => setRepositories(response.repositories), () => undefined);
      } catch (pollError) {
        if (!cancelled) handleApiError(pollError, "Unable to poll indexing status");
      } finally {
        polling = false;
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [userId, repositoryId, jobActive, showLatestAnalysis, handleApiError]);

  /** The hosted demo has no API: open the matching sample, or say why the URL cannot be analysed. */
  function submitDemoRepo() {
    const demo = findDemoByUrl(repoUrl);
    if (!demo) {
      setStatus("This hosted demo only includes the three sample repositories. To analyse your own, run Repo Doctor locally (see the README).");
      return;
    }
    loadDemo(demo);
    showTab(activeTab);
  }

  async function submitRepo() {
    if (DEMO_ONLY) {
      submitDemoRepo();
      return;
    }
    if (!user) {
      setError("Sign in before indexing a repository.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const response = await startRepositoryIndex(repoUrl);
      viewId.current++;
      // Set now, so a refresh during indexing comes back to this repository.
      localStorage.setItem(LAST_REPOSITORY_KEY, response.repository.id);
      setRepositoryId(response.repository.id);
      setJob(response.job);
      setStatus(`Indexing queued for ${repoUrl.replace(/^https?:\/\/(www\.)?github\.com\//, "")}.`);
    } catch (indexError) {
      handleApiError(indexError, "Unable to start repository indexing");
    } finally {
      setIsSubmitting(false);
    }
  }

  function loadDemo(demo: DemoRepo) {
    showDemo(demo);
    setStatus(`Loaded demo repository: ${demo.title}`);
    setError(null);
  }

  async function handleFileClick(filePath: string) {
    setImpactError(null);
    if (isDemoAnalysis(analysis.id)) {
      setImpactReport(buildDemoImpact(filePath, analysis.id));
      return;
    }
    if (!user) {
      setError("Your session has ended. Sign in again to inspect this repository.");
      return;
    }

    const view = viewId.current;
    setImpactLoading(true);
    try {
      const result = await fetchImpact(analysis.id, filePath);
      if (viewId.current === view) setImpactReport(result.impact);
    } catch (err) {
      if (viewId.current !== view) return;
      // Never substitute canned demo numbers for a real repository.
      setImpactReport(null);
      if (err instanceof UnauthorizedError) signOut(err.message);
      else setImpactError(err instanceof Error ? err.message : "Unable to analyze impact for this file");
    } finally {
      if (viewId.current === view) setImpactLoading(false);
    }
  }

  /** Switch tab and bring its content into view: it renders well below the navigation. */
  function showTab(tab: DashboardTab) {
    setActiveTab(tab);
    // After React has rendered the newly selected tab.
    requestAnimationFrame(() => document.getElementById(tab)?.scrollIntoView({ block: "start" }));
  }

  const closeImpact = useCallback(() => setImpactReport(null), []);

  function finishTour() {
    setTourStep(null);
    localStorage.setItem(TOUR_KEY, "true");
  }

  const hasError = error !== null || job?.status === "failed";
  const activeStage = job?.status === "failed" ? "" : pipelineStage(job?.status);

  return (
    <main className="shell">
      <Sidebar
        activeTab={activeTab}
        onTabChange={showTab}
        onRestartTour={() => {
          setTourStep(0);
          localStorage.removeItem(TOUR_KEY);
        }}
      />

      <section className="workspace">
        <header className="topbar">
          <div>
            <span className="eyebrow">Repository assistant</span>
            <h1>Understand an unfamiliar GitHub repo fast.</h1>
          </div>
          <div className="pipeline-state" aria-label="Pipeline stages">
            <span className={activeStage === "ingest" ? "active" : ""}>Ingest</span>
            <span className={activeStage === "analyze" ? "active" : ""}>Analyze</span>
            <span className={activeStage === "explain" ? "active" : ""}>Explain</span>
          </div>
        </header>

        {DEMO_ONLY ? (
          <p className="demo-only-notice" role="note">
            You are viewing the hosted demo: explore the three sample analyses below. To analyse your own GitHub repository, run Repo Doctor
            yourself (see the{" "}
            <a href="https://github.com/Raghava00001/Repo-Doc#readme" target="_blank" rel="noreferrer">
              README
            </a>
            ).
          </p>
        ) : (
          <AuthPanel
            user={user}
            checking={checkingSession}
            onUserChange={setUser}
            onSignOut={endSession}
            onError={setError}
            onNotice={setStatus}
          />
        )}

        <RepoIngest
          repoUrl={repoUrl}
          onRepoUrlChange={setRepoUrl}
          onSubmit={submitRepo}
          canSubmit={DEMO_ONLY || (Boolean(user) && !isSubmitting && !jobActive)}
          activeAnalysisId={analysis.id}
          onLoadDemo={loadDemo}
          repositories={repositories}
          activeRepositoryId={repositoryId}
          onOpenRepository={openRepository}
        />

        <p className="status-line" aria-live="polite">
          {status}
        </p>

        {jobActive && job && <PipelineProgress status={job.status} repoUrl={repoUrl} />}

        {hasError && (
          <section className="analysis-error-state" aria-label="Error report" role="alert">
            <div className="error-card">
              <AlertCircle className="error-icon" aria-hidden="true" />
              <h2>Something went wrong</h2>
              <p className="error-message">{error || job?.error || "An unexpected error occurred during the analysis job."}</p>
              <div className="error-actions">
                <button
                  className="retry-btn"
                  onClick={() => {
                    setError(null);
                    // A job that is still running keeps being polled; a failed one is put away.
                    if (job?.status === "failed") {
                      setJob(null);
                      setStatus(IDLE_STATUS);
                    }
                  }}
                >
                  Dismiss
                </button>
              </div>
            </div>
          </section>
        )}

        {!jobActive && (
          <>
            <ReportGuide
              visible={showReportGuide}
              onShow={() => {
                setShowReportGuide(true);
                localStorage.removeItem(GUIDE_KEY);
              }}
              onHide={() => {
                setShowReportGuide(false);
                localStorage.setItem(GUIDE_KEY, "true");
              }}
            />

            <WorkspaceTrees
              files={files}
              manifests={manifests}
              importGraph={importGraph}
              architecture={analysis.architecture}
              fragileModules={analysis.fragileModules}
              entryPoints={analysis.entryPoints}
              activeFile={impactReport ? impactReport.targetFile : null}
              onFileClick={handleFileClick}
            />

            {activeTab === "actions" && <ActionsTab analysis={analysis} onFileClick={handleFileClick} />}
            {activeTab === "architecture" && <ArchitecturePanel architecture={analysis.architecture} onFileClick={handleFileClick} />}

            <EvidenceSection analysis={analysis} onFileClick={handleFileClick} />
          </>
        )}
      </section>

      {impactReport && !impactLoading && <ImpactPanel impact={impactReport} onClose={closeImpact} />}

      {impactLoading && (
        <div className="impact-loading-overlay">
          <div className="impact-loading-spinner" />
          <span>Analyzing impact…</span>
        </div>
      )}

      {impactError && !impactLoading && (
        <div className="impact-loading-overlay" role="alert">
          <AlertCircle aria-hidden="true" />
          <span>{impactError}</span>
          <button className="secondary-command" onClick={() => setImpactError(null)}>
            Close
          </button>
        </div>
      )}

      {tourStep !== null && <OnboardingTour step={tourStep} onStepChange={setTourStep} onFinish={finishTour} />}
    </main>
  );
}
