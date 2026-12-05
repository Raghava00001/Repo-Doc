import { useCallback, useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import type { DependencyManifest, ImpactReport, RepoAnalysis, RepoFile } from "@repo-doctor/shared";
import {
  DEMO_ONLY,
  fetchAnalysisFiles,
  fetchImpact,
  getIndexJob,
  getLatestAnalysis,
  getCurrentUser,
  logout,
  startRepositoryIndex,
  UnauthorizedError,
  type IndexJob,
  type User
} from "./lib/api";
import { buildDemoImpact, DEMO_REPOS, isDemoAnalysis, type DemoRepo } from "./lib/demos";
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
const GUIDE_KEY = "repodoctor-hide-guide";
const IDLE_STATUS = "Select a demo repository or paste a GitHub URL to start an analysis";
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
  const [analysis, setAnalysis] = useState<RepoAnalysis>(DEFAULT_DEMO.analysis);
  const [files, setFiles] = useState<RepoFile[]>(DEFAULT_DEMO.files);
  const [manifests, setManifests] = useState<DependencyManifest[]>(DEFAULT_DEMO.manifests);
  const [importGraph, setImportGraph] = useState<Record<string, string[]> | null>(null);

  const [activeTab, setActiveTab] = useState<DashboardTab>("actions");
  const [impactReport, setImpactReport] = useState<ImpactReport | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);

  const [showReportGuide, setShowReportGuide] = useState(() => localStorage.getItem(GUIDE_KEY) !== "true");
  const [tourStep, setTourStep] = useState<number | null>(() => (localStorage.getItem(TOUR_KEY) === "true" ? null : 0));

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

  /** Forget the session locally; `endSession` also tells the API to clear the cookie. */
  const signOut = useCallback((reason?: string) => {
    setUser(null);
    setRepositoryId(null);
    setJob(null);
    if (reason) setError(reason);
  }, []);

  async function endSession() {
    await logout().catch(() => undefined);
    signOut();
    setStatus(IDLE_STATUS);
  }

  /** Report an API failure; an expired session signs the user out instead of showing a raw 401. */
  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof UnauthorizedError) signOut(err.message);
      else setError(err instanceof Error ? err.message : fallback);
    },
    [signOut]
  );

  // Poll the indexing job until it finishes.
  useEffect(() => {
    if (!user || !repositoryId || job?.status === "ready" || job?.status === "failed") return;
    let cancelled = false;

    const timer = window.setInterval(async () => {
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
        const latest = await getLatestAnalysis(repositoryId);
        let filesData: Awaited<ReturnType<typeof fetchAnalysisFiles>> | null = null;
        try {
          filesData = await fetchAnalysisFiles(latest.analysis.id);
        } catch (filesErr) {
          console.error("Unable to load indexed repository files list:", filesErr);
        }
        if (cancelled) return;

        setAnalysis(latest.analysis);
        setImpactReport(null);
        if (filesData) {
          setFiles(filesData.files);
          setManifests(filesData.manifests);
          setImportGraph(filesData.importGraph ?? null);
        }
        setStatus(
          filesData?.truncated
            ? "Analysis ready. This repository is very large, so only the first 5,000 files were indexed."
            : "Analysis ready. Start with the read-first and fix-first actions below."
        );
        setJob(next.job);
      } catch (pollError) {
        if (!cancelled) handleApiError(pollError, "Unable to poll indexing status");
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user, repositoryId, job?.status, handleApiError]);

  async function submitRepo() {
    if (!user) {
      setError("Sign in before indexing a repository.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const response = await startRepositoryIndex(repoUrl);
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
    setAnalysis(demo.analysis);
    setFiles(demo.files);
    setManifests(demo.manifests);
    setImportGraph(null);
    setRepoUrl(demo.url);
    setStatus(`Loaded demo repository: ${demo.title}`);
    setError(null);
    setJob(null);
    setRepositoryId(null);
    setImpactReport(null);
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

    setImpactLoading(true);
    try {
      const result = await fetchImpact(analysis.id, filePath);
      setImpactReport(result.impact);
    } catch (err) {
      // Never substitute canned demo numbers for a real repository.
      setImpactReport(null);
      if (err instanceof UnauthorizedError) signOut(err.message);
      else setImpactError(err instanceof Error ? err.message : "Unable to analyze impact for this file");
    } finally {
      setImpactLoading(false);
    }
  }

  function finishTour() {
    setTourStep(null);
    localStorage.setItem(TOUR_KEY, "true");
  }

  const isJobLoading = job !== null && job.status !== "ready" && job.status !== "failed";
  const hasError = error !== null || job?.status === "failed";
  const showDashboard = !isJobLoading && !hasError;
  const activeStage = job?.status === "failed" ? "" : pipelineStage(job?.status);

  return (
    <main className="shell">
      <Sidebar
        activeTab={activeTab}
        onTabChange={setActiveTab}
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
          canSubmit={Boolean(user) && !isSubmitting && !isJobLoading}
          activeAnalysisId={analysis.id}
          onLoadDemo={loadDemo}
        />

        <p className="status-line" aria-live="polite">
          {status}
        </p>

        {isJobLoading && job && <PipelineProgress status={job.status} repoUrl={repoUrl} />}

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
                    setJob(null);
                    setStatus(IDLE_STATUS);
                  }}
                >
                  Dismiss and Try Again
                </button>
              </div>
            </div>
          </section>
        )}

        {showDashboard && (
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

      {impactReport && !impactLoading && <ImpactPanel impact={impactReport} onClose={() => setImpactReport(null)} />}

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
