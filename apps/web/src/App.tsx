import { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  BookOpen,
  Brain,
  Code2,
  GitCommitHorizontal,
  GitPullRequestArrow,
  Lock,
  Map,
  Play,
  ShieldAlert,
  Wrench
} from "lucide-react";
import type { ImpactEdge, ImpactReport, RepoAnalysis, RepoFile, DependencyManifest } from "@repo-doctor/shared";
import {
  demoAnalysis,
  rustAnalysis,
  pythonAnalysis,
  demoFiles,
  demoManifests,
  rustFiles,
  rustManifests,
  pythonFiles,
  pythonManifests
} from "./lib/mock";
import {
  fetchImpact,
  getIndexJob,
  getLatestAnalysis,
  login,
  register,
  startRepositoryIndex,
  fetchAnalysisFiles,
  type AuthResponse,
  type IndexJob
} from "./lib/api";
import { ActionList } from "./components/ActionList";
import { Metric } from "./components/Metric";
import { ImpactPanel } from "./components/ImpactPanel";
import { ArchitecturePanel } from "./components/ArchitecturePanel";
import { WorkspaceTrees } from "./components/WorkspaceTrees";

export function App() {
  const [repoUrl, setRepoUrl] = useState("https://github.com/acme/payments-platform");
  const [status, setStatus] = useState("Select a demo repository or paste a GitHub URL to start an MVP analysis");
  const [auth, setAuth] = useState<AuthResponse | null>(() => loadAuth());
  const [email, setEmail] = useState("dev@example.com");
  const [password, setPassword] = useState("password123");
  const [authMode, setAuthMode] = useState<"login" | "register">("register");
  const [repositoryId, setRepositoryId] = useState<string | null>(null);
  const [job, setJob] = useState<IndexJob | null>(null);
  const [analysis, setAnalysis] = useState<RepoAnalysis>(demoAnalysis);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"actions" | "architecture">("actions");
  const [impactReport, setImpactReport] = useState<ImpactReport | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);

  // New States for Onboarding and Visual Trees
  const [files, setFiles] = useState<RepoFile[]>(demoFiles);
  const [manifests, setManifests] = useState<DependencyManifest[]>(demoManifests);
  const [showReportGuide, setShowReportGuide] = useState(() => localStorage.getItem("repodoctor-hide-guide") !== "true");
  const [tourStep, setTourStep] = useState<number | null>(() => {
    const hasSeen = localStorage.getItem("repodoctor-seen-tour");
    return hasSeen === "true" ? null : 0;
  });

  useEffect(() => {
    if (!auth || !repositoryId || job?.status === "ready" || job?.status === "failed") return;

    const timer = window.setInterval(async () => {
      try {
        const nextJob = await getIndexJob(repositoryId, auth.token);
        setJob(nextJob.job);
        setStatus(`Indexing status: ${nextJob.job.status}`);

        if (nextJob.job.status === "ready") {
          const nextAnalysis = await getLatestAnalysis(repositoryId, auth.token);
          setAnalysis(nextAnalysis.analysis);
          setStatus("Analysis ready. Start with the read-first and fix-first actions below.");

          // Retrieve files and manifests list from API
          try {
            const filesData = await fetchAnalysisFiles(nextAnalysis.analysis.id, auth.token);
            setFiles(filesData.files);
            setManifests(filesData.manifests);
          } catch (filesErr) {
            console.error("Unable to load indexed repository files list:", filesErr);
          }
        }
      } catch (pollError) {
        setError(pollError instanceof Error ? pollError.message : "Unable to poll indexing status");
      }
    }, 2500);

    return () => window.clearInterval(timer);
  }, [auth, repositoryId, job?.status]);

  async function handleAuth() {
    setIsBusy(true);
    setError(null);

    try {
      const response = authMode === "register" ? await register(email, password) : await login(email, password);
      setAuth(response);
      window.localStorage.setItem("repo-doctor-auth", JSON.stringify(response));
      setStatus(`Signed in as ${response.user.email}`);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Authentication failed");
    } finally {
      setIsBusy(false);
    }
  }

  async function submitRepo() {
    if (!auth) {
      setError("Sign in before indexing a repository.");
      return;
    }

    setIsBusy(true);
    setError(null);

    try {
      const shortName = repoUrl.replace("https://github.com/", "");
      const response = await startRepositoryIndex(repoUrl, auth.token);
      setRepositoryId(response.repository.id);
      setJob(response.job);
      setStatus(`Indexing queued for ${shortName}. Fetching metadata, file tree, manifests, and recent commits.`);
    } catch (indexError) {
      setError(indexError instanceof Error ? indexError.message : "Unable to start repository indexing");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleFileClick(filePath: string) {
    if (auth && !["analysis_demo", "analysis_rust", "analysis_python"].includes(analysis.id)) {
      setImpactLoading(true);
      try {
        const result = await fetchImpact(analysis.id, filePath, auth.token);
        setImpactReport(result.impact);
      } catch {
        // If API fails, show a demo impact report
        setImpactReport(buildDemoImpact(filePath, analysis.id));
      } finally {
        setImpactLoading(false);
      }
    } else {
      // Demo mode — show a demo impact report
      setImpactReport(buildDemoImpact(filePath, analysis.id));
    }
  }

  const isJobLoading = job !== null && job.status !== "ready" && job.status !== "failed";
  const hasError = error !== null || (job !== null && job.status === "failed");
  const showDashboard = !isJobLoading && !hasError;

  const getPipelineStage = () => {
    if (!job) return "explain"; // default/demo ready state
    if (job.status === "ready") return "explain";
    if (job.status === "failed") return "";
    if (job.status === "queued" || job.status === "fetching") return "ingest";
    if (job.status === "modeling" || job.status === "scoring") return "analyze";
    if (job.status === "summarizing") return "explain";
    return "";
  };
  const activeStage = getPipelineStage();

  return (
    <main className="shell">
      <aside className="sidebar" aria-label="Repo Doctor navigation">
        <div className="brand">
          <div className="brand-mark">RD</div>
          <div>
            <strong>Repo Doctor</strong>
            <span>Repository onboarding</span>
          </div>
        </div>
        <nav>
          <a
            className={activeTab === "actions" ? "active" : ""}
            href="#actions"
            onClick={(e) => { e.preventDefault(); setActiveTab("actions"); }}
            title="Action dashboard"
          >
            <BookOpen aria-hidden="true" />
            <span>Actions</span>
          </a>
          <a
            className={activeTab === "architecture" ? "active" : ""}
            href="#architecture"
            onClick={(e) => { e.preventDefault(); setActiveTab("architecture"); }}
            title="Architecture overview"
          >
            <Map aria-hidden="true" />
            <span>Architecture</span>
          </a>
          <a href="#evidence" title="Supporting evidence">
            <Code2 aria-hidden="true" />
            <span>Evidence</span>
          </a>
        </nav>
        <div className="sidebar-footer">
          <div className="auth-state">
            <Lock aria-hidden="true" />
            <span>Private repo access ready</span>
          </div>
          <div className="restart-tour-box">
            <button
              className="restart-tour-btn"
              onClick={() => {
                setTourStep(0);
                localStorage.removeItem("repodoctor-seen-tour");
              }}
            >
              🎓 Restart Onboarding Tour
            </button>
          </div>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <span className="eyebrow">MVP repository assistant</span>
            <h1>Understand an unfamiliar GitHub repo fast.</h1>
          </div>
          <div className="pipeline-state" aria-label="Pipeline stages">
            <span className={activeStage === "ingest" ? "active" : ""}>Ingest</span>
            <span className={activeStage === "analyze" ? "active" : ""}>Analyze</span>
            <span className={activeStage === "explain" ? "active" : ""}>Explain</span>
          </div>
        </header>

        <section className="auth-panel" aria-label="Authentication">
          <div>
            <span className="eyebrow">Workspace access</span>
            <strong>{auth ? auth.user.email : "Sign in to index repositories"}</strong>
          </div>
          {!auth ? (
            <div className="auth-controls">
              <input value={email} onChange={(event) => setEmail(event.target.value)} aria-label="Email" />
              <input value={password} onChange={(event) => setPassword(event.target.value)} aria-label="Password" type="password" />
              <select value={authMode} onChange={(event) => setAuthMode(event.target.value as "login" | "register")} aria-label="Authentication mode">
                <option value="register">Register</option>
                <option value="login">Login</option>
              </select>
              <button onClick={handleAuth} disabled={isBusy}>
                <Lock aria-hidden="true" />
                Continue
              </button>
            </div>
          ) : (
            <button
              className="secondary-command"
              onClick={() => {
                setAuth(null);
                window.localStorage.removeItem("repo-doctor-auth");
              }}
            >
              Sign out
            </button>
          )}
        </section>

        <section className="repo-ingest-container">
          <section className="repo-command" aria-label="Repository ingestion">
            <GitPullRequestArrow aria-hidden="true" />
            <input value={repoUrl} onChange={(event) => setRepoUrl(event.target.value)} aria-label="GitHub repository URL" />
            <button onClick={submitRepo} disabled={isBusy || !auth}>
              <Play aria-hidden="true" />
              Analyze
            </button>
          </section>

          <div className="demo-shortcuts" aria-label="Demo repositories">
            <span className="shortcuts-label">Try a demo repository:</span>
            <div className="shortcuts-buttons">
              <button
                className={`shortcut-btn ${analysis.id === "analysis_demo" ? "active" : ""}`}
                onClick={() => {
                  setAnalysis(demoAnalysis);
                  setFiles(demoFiles);
                  setManifests(demoManifests);
                  setRepoUrl("https://github.com/acme/payments-platform");
                  setStatus("Loaded demo repository: Payments Platform (TypeScript)");
                  setError(null);
                  setJob(null);
                }}
              >
                Payments Platform (TS)
              </button>
              <button
                className={`shortcut-btn ${analysis.id === "analysis_rust" ? "active" : ""}`}
                onClick={() => {
                  setAnalysis(rustAnalysis);
                  setFiles(rustFiles);
                  setManifests(rustManifests);
                  setRepoUrl("https://github.com/ledger-org/actix-ledger");
                  setStatus("Loaded demo repository: Actix Ledger (Rust)");
                  setError(null);
                  setJob(null);
                }}
              >
                Actix Ledger (Rust)
              </button>
              <button
                className={`shortcut-btn ${analysis.id === "analysis_python" ? "active" : ""}`}
                onClick={() => {
                  setAnalysis(pythonAnalysis);
                  setFiles(pythonFiles);
                  setManifests(pythonManifests);
                  setRepoUrl("https://github.com/ml-labs/fastapi-ml-inference");
                  setStatus("Loaded demo repository: FastAPI ML Inference (Python)");
                  setError(null);
                  setJob(null);
                }}
              >
                FastAPI ML (Python)
              </button>
            </div>
          </div>
        </section>

        <p className="status-line">{status}</p>

        {/* --- Loading State Panel --- */}
        {isJobLoading && (
          <section className="analysis-loading-state" aria-label="Analyzing repository">
            <div className="loader-header">
              <div className="loader-spinner" />
              <h2>Ingesting and Analyzing Repository...</h2>
              <p>Please wait while Repo Doctor processes the repository at:</p>
              <code className="repo-url-display">{repoUrl}</code>
            </div>

            <div className="progress-stepper">
              {[
                { stage: "queued", label: "Queuing Job", desc: "Setting up database workers and authentication hooks" },
                { stage: "fetching", label: "Fetching Codebase", desc: "Cloning repository file tree and structural manifests via Octokit" },
                { stage: "modeling", label: "Modeling Dependencies", desc: "Constructing imported-by relationships and dependency graphs" },
                { stage: "scoring", label: "Calculating Technical Debt", desc: "Running static risk scores and mapping volatile modules" },
                { stage: "summarizing", label: "Synthesizing Summary", desc: "Generating Senior Engineer architectural narrative" }
              ].map((step, idx) => {
                const stages = ["queued", "fetching", "modeling", "scoring", "summarizing", "ready", "failed"];
                const currentIdx = stages.indexOf(job?.status ?? "queued");
                const stepIdx = stages.indexOf(step.stage);

                let stateClass = "step-pending";
                let icon = String(idx + 1);
                if (currentIdx > stepIdx) {
                  stateClass = "step-completed";
                  icon = "✓";
                } else if (currentIdx === stepIdx) {
                  stateClass = "step-active";
                }

                return (
                  <div key={step.stage} className={`progress-step ${stateClass}`}>
                    <div className="step-marker">{icon}</div>
                    <div className="step-content">
                      <strong className="step-title">{step.label}</strong>
                      <span className="step-desc">{step.desc}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* --- Error State Card --- */}
        {hasError && (
          <section className="analysis-error-state" aria-label="Error report">
            <div className="error-card">
              <AlertCircle className="error-icon" aria-hidden="true" />
              <h2>Ingestion & Analysis Failed</h2>
              <p className="error-message">
                {error || job?.error || "An unexpected error occurred during the analysis job."}
              </p>
              <div className="error-actions">
                <button
                  className="retry-btn"
                  onClick={() => {
                    setError(null);
                    setJob(null);
                    setStatus("Select a demo repository or paste a GitHub URL to start an MVP analysis");
                  }}
                >
                  Reset and Try Again
                </button>
              </div>
            </div>
          </section>
        )}

        {/* --- Main Dashboard Content --- */}
        {showDashboard && (
          <>
            {/* Guide Card Toggle Bar */}
            {!showReportGuide && (
              <div className="show-guide-bar">
                <button
                  onClick={() => {
                    setShowReportGuide(true);
                    localStorage.removeItem("repodoctor-hide-guide");
                  }}
                  className="show-guide-btn"
                >
                  💡 Show Report Onboarding Guide
                </button>
              </div>
            )}

            {/* How to Read This Report Guide Panel */}
            {showReportGuide && (
              <section className="onboarding-guide-panel" aria-label="Report Guide">
                <div className="guide-card">
                  <div className="guide-header">
                    <div className="guide-title-box">
                      <span className="guide-icon" role="img" aria-label="Lightbulb">💡</span>
                      <h4>How to Read This Onboarding Report</h4>
                    </div>
                    <button
                      className="guide-dismiss-btn"
                      onClick={() => {
                        setShowReportGuide(false);
                        localStorage.setItem("repodoctor-hide-guide", "true");
                      }}
                      title="Dismiss guide"
                    >
                      Hide Guide
                    </button>
                  </div>
                  <div className="guide-steps-grid">
                    <div className="guide-step-card">
                      <span className="step-num">1</span>
                      <h5>Scan the Metrics</h5>
                      <p>Check the <strong>Debt Score</strong> (low is healthy, high is fragile), the number of <strong>Fragile Modules</strong>, and <strong>Stack Confidence</strong>.</p>
                    </div>
                    <div className="guide-step-card">
                      <span className="step-num">2</span>
                      <h5>Trace the Trees</h5>
                      <p>Browse directories, domains, and import couplings in the visualizer trees below to understand folder hierarchies and entry files.</p>
                    </div>
                    <div className="guide-step-card">
                      <span className="step-num">3</span>
                      <h5>Audit File Changes</h5>
                      <p>Click any file inside the lists or visual trees to open the <strong>Impact Analysis</strong> panel and see breakage risk before modifying code.</p>
                    </div>
                    <div className="guide-step-card">
                      <span className="step-num">4</span>
                      <h5>Explore Architecture</h5>
                      <p>Switch to the <strong>Architecture</strong> tab to inspect domain boundaries, skip folders, and walk through structured request data flows.</p>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Tree Diagrams visualizer block (shown near the top) */}
            <WorkspaceTrees
              files={files}
              manifests={manifests}
              architecture={analysis.architecture}
              fragileModules={analysis.fragileModules}
              entryPoints={analysis.entryPoints}
              activeFile={impactReport ? impactReport.targetFile : null}
              onFileClick={handleFileClick}
            />

            {/* --- Actions Tab --- */}
            {activeTab === "actions" && (
              <>
                <section className="section-band action-hero" id="actions">
                  <div>
                    <span className="eyebrow">Read first</span>
                    <h2>{analysis.readFirst[0]?.target ?? "README.md"}</h2>
                    <p>{analysis.readFirst[0]?.reason ?? "Start with the repository overview and setup path."}</p>
                  </div>
                  <div className="metrics-row">
                    <Metric icon={<Activity />} label="Debt score" value={`${analysis.debtScore}/100`} tone="warn" />
                    <Metric icon={<ShieldAlert />} label="Fragile modules" value={String(analysis.fragileModules.length)} tone="danger" />
                    <Metric icon={<Code2 />} label="Stack confidence" value={`${analysis.stack.confidence}%`} />
                  </div>
                </section>

                <section className="section-band two-column">
                  <div>
                    <span className="eyebrow">What to read first</span>
                    <ActionList items={analysis.readFirst} />
                  </div>
                  <div>
                    <span className="eyebrow">What to fix first</span>
                    <ActionList items={analysis.fixFirst} />
                  </div>
                </section>

                <section className="section-band two-column">
                  <div className="section-copy">
                    <span className="eyebrow">Plain-English summary</span>
                    <h2>Repository model</h2>
                    <p>{analysis.projectSummary}</p>
                    <h3>AI explanation</h3>
                    <p>{analysis.aiExplanation}</p>
                  </div>
                  <div className="reading-list">
                    {analysis.readingOrder.map((step) => (
                      <article key={step.path} className="reading-item clickable" onClick={() => handleFileClick(step.path)}>
                        <span>{step.order}</span>
                        <div>
                          <strong>{step.path}</strong>
                          <p>{step.why}</p>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              </>
            )}

            {/* --- Architecture Tab --- */}
            {activeTab === "architecture" && (
              <ArchitecturePanel
                architecture={analysis.architecture}
                onFileClick={handleFileClick}
              />
            )}

            {/* --- Evidence (always visible on scroll) --- */}
            <section className="section-band" id="evidence">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">Deterministic risk</span>
                  <h2>Fragile modules</h2>
                </div>
                <span className={`debt-pill debt-${analysis.debtBand}`}>{analysis.debtBand}</span>
              </div>
              <div className="risk-table">
                {analysis.fragileModules.map((module) => (
                  <article key={module.path} className="risk-card clickable" onClick={() => handleFileClick(module.path)}>
                    <div className="risk-header">
                      <strong>{module.path}</strong>
                      <span>{module.risk}/100</span>
                    </div>
                    <p>{module.recommendedAction}</p>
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
                    <div key={entry} className="clickable" onClick={() => handleFileClick(entry)}>
                      <GitCommitHorizontal aria-hidden="true" />
                      <strong>{entry}</strong>
                      <Brain aria-hidden="true" />
                      <span>boot path</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="section-band implementation-note">
              <Wrench aria-hidden="true" />
              <p>
                Structure, dependency, entry-point, reading-order, and risk calculations are deterministic. AI is used only to summarize and explain the computed findings.
              </p>
            </section>
          </>
        )}
      </section>

      {/* --- Impact Analysis Slide-out --- */}
      {impactReport && !impactLoading && (
        <ImpactPanel
          impact={impactReport}
          onClose={() => setImpactReport(null)}
        />
      )}

      {impactLoading && (
        <div className="impact-loading-overlay">
          <div className="impact-loading-spinner" />
          <span>Analyzing impact…</span>
        </div>
      )}

      {/* --- Guided Onboarding Tour --- */}
      {tourStep !== null && (
        <div className="tour-backdrop-overlay">
          <div className="tour-card">
            <div className="tour-badge">Step {tourStep + 1} of 5</div>

            {tourStep === 0 && (
              <div className="tour-step-content">
                <h3>Welcome to Repo Doctor! 🩺</h3>
                <p>Repo Doctor helps you understand an unfamiliar codebase in minutes by analyzing code structures, dependencies, and risk areas.</p>
                <p>Let's take a quick 1-minute tour of the key features.</p>
              </div>
            )}

            {tourStep === 1 && (
              <div className="tour-step-content">
                <h3>1. Ingestion & Demo Shortcuts</h3>
                <p>Paste any public or private GitHub repository URL to index it, or click the **Demo Shortcuts** to instantly load pre-analyzed codebases (TypeScript, Rust, or Python).</p>
              </div>
            )}

            {tourStep === 2 && (
              <div className="tour-step-content">
                <h3>2. Visual Codebase Trees</h3>
                <p>Browse directories, domain layers, and import connections. Click any file to inspect details, see entry markers, or analyze coupling links.</p>
              </div>
            )}

            {tourStep === 3 && (
              <div className="tour-step-content">
                <h3>3. Action Dashboard & Metrics</h3>
                <p>Observe the calculated **Technical Debt Score** and follow the **Read First** and **Fix First** checklists to start contributing safely.</p>
              </div>
            )}

            {tourStep === 4 && (
              <div className="tour-step-content">
                <h3>4. Senior Engineer Architecture Flow</h3>
                <p>Switch to the **Architecture** tab to trace request/data flows and review domain boundaries written in plain-English.</p>
              </div>
            )}

            <div className="tour-controls">
              <button
                className="tour-skip-btn"
                onClick={() => {
                  setTourStep(null);
                  localStorage.setItem("repodoctor-seen-tour", "true");
                }}
              >
                Skip Tour
              </button>
              <div className="tour-nav-btns">
                {tourStep > 0 && (
                  <button className="tour-prev-btn" onClick={() => setTourStep(tourStep - 1)}>
                    Back
                  </button>
                )}
                <button
                  className="tour-next-btn"
                  onClick={() => {
                    if (tourStep === 4) {
                      setTourStep(null);
                      localStorage.setItem("repodoctor-seen-tour", "true");
                    } else {
                      setTourStep(tourStep + 1);
                    }
                  }}
                >
                  {tourStep === 4 ? "Finish" : "Next"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function loadAuth(): AuthResponse | null {
  try {
    const raw = window.localStorage.getItem("repo-doctor-auth");
    return raw ? (JSON.parse(raw) as AuthResponse) : null;
  } catch {
    return null;
  }
}

function buildDemoImpact(filePath: string, analysisId: string): ImpactReport {
  const fileName = filePath.split("/").pop() ?? filePath;
  const isRust = analysisId === "analysis_rust";
  const isPython = analysisId === "analysis_python";

  let nearbyTest = `${filePath.replace(/\.\w+$/, ".test.ts")}`;
  let directDeps: ImpactEdge[] = [
    { path: "apps/api/src/server.ts", relationship: "imported-by", strength: 80 },
    { path: "apps/api/src/routes/analysis.ts", relationship: "co-changed", strength: 50 }
  ];
  let transitiveFiles = ["apps/api/src/services/repoIndexer.ts"];
  let likelyUpdates = ["apps/api/src/server.ts"];

  if (isRust) {
    nearbyTest = `tests/verify_tests.rs`;
    directDeps = [
      { path: "src/main.rs", relationship: "imported-by", strength: 90 },
      { path: "src/ledger/mod.rs", relationship: "same-domain", strength: 75 }
    ];
    transitiveFiles = ["src/ledger/journal.rs"];
    likelyUpdates = ["src/main.rs"];
  } else if (isPython) {
    nearbyTest = `tests/test_predict.py`;
    directDeps = [
      { path: "app/main.py", relationship: "imported-by", strength: 85 },
      { path: "app/api/endpoints.py", relationship: "co-changed", strength: 60 }
    ];
    transitiveFiles = ["app/api/schemas.py"];
    likelyUpdates = ["app/main.py"];
  }

  return {
    targetFile: filePath,
    directDependents: directDeps,
    transitiveFiles: transitiveFiles,
    impactRadius: isRust ? 2 : isPython ? 4 : 3,
    breakageRisk: isRust ? 38 : isPython ? 78 : 45,
    nearbyTests: [nearbyTest],
    likelyUpdates: likelyUpdates,
    explanation: `**${fileName}** is directly used by ${directDeps.length} other files. It has been changed alongside related files in recent commits, suggesting implicit coupling. The breakage risk is estimated to be **${isRust ? "low" : isPython ? "high" : "moderate"}** (${isRust ? 38 : isPython ? 78 : 45}/100). Review dependents before merging.`
  };
}
