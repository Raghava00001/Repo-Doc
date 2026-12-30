import type { ArchitectureExplanation, DependencyManifest, RepoAnalysis, RepoFile } from "@repo-doctor/shared";

/** The written part of a sample analysis; demos.ts calculates the scores and counts. */
type SampleAnalysis = Omit<RepoAnalysis, "fragileModules" | "debtScore" | "debtBand" | "architecture"> & {
  /** `riskNarrative` is appended to a generated sentence that names the riskiest file. */
  architecture: Omit<ArchitectureExplanation, "summary">;
};

export interface DemoSample {
  name: string;
  analysis: SampleAnalysis;
  files: RepoFile[];
  manifests: DependencyManifest[];
  /** File -> files it imports. */
  importGraph: Record<string, string[]>;
  /** How many of the last 30 commits changed each file. */
  churn: Record<string, number>;
  /** Files that changed in the same commit without importing each other. */
  coChanged: [string, string][];
  recommendedActions: Record<string, string>;
}

const paymentsAnalysis: SampleAnalysis = {
  id: "analysis_demo",
  repositoryId: "repo_demo",
  projectSummary:
    "acme/payments-platform is a TypeScript repository with a React frontend, Node API, PostgreSQL persistence, Redis cache, and repository indexing worker. Repo Doctor found a clear onboarding path through the README, package manifest, API entry point, and indexing service.",
  stack: {
    languages: ["TypeScript", "JavaScript"],
    frameworks: ["React", "Express"],
    packageManagers: ["npm"],
    databases: ["PostgreSQL", "Redis"],
    confidence: 92
  },
  entryPoints: ["apps/api/src/server.ts", "apps/web/src/main.tsx", "apps/web/src/App.tsx"],
  readingOrder: [
    { order: 1, title: "Product shell", path: "apps/web/src/App.tsx", why: "Shows the action-first user journey and dashboard surface." },
    { order: 2, title: "API entry", path: "apps/api/src/server.ts", why: "Defines the main HTTP boundaries and middleware." },
    { order: 3, title: "Indexing service", path: "apps/api/src/services/repoIndexer.ts", why: "Owns repository ingestion and report creation." },
    { order: 4, title: "Data model", path: "apps/api/prisma/schema.prisma", why: "Explains how repositories, jobs, indexes, and analyses persist." }
  ],
  readFirst: [
    { title: "Start here", target: "README.md", reason: "Fastest way to learn project intent, local setup, and conventions.", priority: "now" },
    { title: "Read next", target: "package.json", reason: "Reveals scripts, runtime stack, and integration dependencies.", priority: "next" },
    { title: "Follow boot path", target: "apps/api/src/server.ts", reason: "Shows request entry, middleware, and route boundaries.", priority: "next" }
  ],
  fixFirst: [
    { title: "Fix first", target: "apps/api/src/services/repoIndexer.ts", reason: "Split indexing stages and add retry tests around external GitHub calls.", priority: "now" },
    { title: "Reduce risk", target: "apps/api/src/services/ai.ts", reason: "Validate AI output as explanation only and add fallback fixtures.", priority: "next" }
  ],
  aiExplanation:
    "Start with the README and package manifest, then trace the API entry point into the repository indexing service. The calculated risk is concentrated around the indexing coordinator because it touches external APIs, persistence, and asynchronous job state.",
  architecture: {
    domains: [
      {
        name: "Services Layer",
        purpose: "Contains core business logic and orchestration.",
        files: ["apps/api/src/services/repoIndexer.ts", "apps/api/src/services/analyzer.ts", "apps/api/src/services/ai.ts", "apps/api/src/services/risk.ts", "apps/api/src/services/repoIngestion.ts"],
        isEntryDomain: false
      },
      {
        name: "API Routes",
        purpose: "Handles incoming HTTP requests and response shaping.",
        files: ["apps/api/src/routes/repositories.ts", "apps/api/src/routes/auth.ts", "apps/api/src/routes/analysis.ts"],
        isEntryDomain: false
      },
      {
        name: "UI Components",
        purpose: "Reusable UI components for the frontend.",
        files: ["apps/web/src/components/ActionList.tsx", "apps/web/src/components/ArchitecturePanel.tsx", "apps/web/src/components/ImpactPanel.tsx", "apps/web/src/components/Metric.tsx"],
        isEntryDomain: false
      },
      {
        name: "Configuration",
        purpose: "Application configuration and environment setup.",
        files: ["apps/api/src/config/env.ts"],
        isEntryDomain: false
      },
      {
        name: "Database Schema",
        purpose: "Defines data structures and database schema.",
        files: ["apps/api/prisma/schema.prisma"],
        isEntryDomain: false
      }
    ],
    dataFlow: [
      { order: 1, label: "Entry Point", file: "apps/api/src/server.ts", description: "The application boots from server.ts. Requests and commands enter here." },
      { order: 2, label: "Request Routing", file: "apps/api/src/routes/repositories.ts", description: "Incoming requests are dispatched through 3 route files." },
      { order: 3, label: "Business Logic", file: "apps/api/src/services/repoIndexer.ts", description: "Core logic lives in 5 service files. This is where data transforms and orchestration happen." },
      { order: 4, label: "Data Layer", file: "apps/api/prisma/schema.prisma", description: "Data is persisted through the Database Schema domain." }
    ],
    startHere: ["apps/api/src/server.ts", "apps/web/src/main.tsx", "README.md"],
    avoidFirst: ["tsconfig.json", "apps/api/src/services/repoIndexer.ts"],
    riskNarrative: "It coordinates many pipeline stages and depends on external APIs, so failures there reach the whole product. ai.ts is the other area to watch, because provider behaviour can vary."
  },
  generatedAt: new Date().toISOString()
};

const rustAnalysis: SampleAnalysis = {
  id: "analysis_rust",
  repositoryId: "repo_rust",
  projectSummary:
    "actix-ledger is a Rust financial transactional database ledger system utilizing the Actix-web framework, SQLx query builder, PostgreSQL persistence, and Prometheus monitoring. Repo Doctor mapped the transaction verification pipeline.",
  stack: {
    languages: ["Rust"],
    frameworks: ["Actix-web", "SQLx"],
    packageManagers: ["Cargo"],
    databases: ["PostgreSQL"],
    confidence: 97
  },
  entryPoints: ["src/main.rs", "src/api/transactions.rs", "src/ledger/verify.rs"],
  readingOrder: [
    { order: 1, title: "Bootstrapper", path: "src/main.rs", why: "Initializes DB connections, HTTP server, and error boundaries." },
    { order: 2, title: "Transaction API routing", path: "src/api/transactions.rs", why: "Declares ledger transaction ingestion routes." },
    { order: 3, title: "Verification logic", path: "src/ledger/verify.rs", why: "Performs double-entry auditing, balance checks, and cryptosignature hashing." },
    { order: 4, title: "SQL Schema & Migrations", path: "migrations/20260601_init.sql", why: "Declares structural schema constraints on ledger accounts." }
  ],
  readFirst: [
    { title: "Read Setup Guide", target: "README.md", reason: "Explains Rust setup, PostgreSQL environment variables, and migrations.", priority: "now" },
    { title: "Review Dependencies", target: "Cargo.toml", reason: "Details project crates, features, and target targets.", priority: "now" },
    { title: "Check Ledger Core", target: "src/ledger/mod.rs", reason: "Defines the ledger module bounds and double-entry interfaces.", priority: "next" }
  ],
  fixFirst: [
    { title: "Refactor Locking", target: "src/ledger/verify.rs", reason: "Fuzz the transactional lock resolution block to prevent race deadlocks.", priority: "now" }
  ],
  aiExplanation:
    "Start from src/main.rs to observe setup and SQLx startup pools. Follow the route ingestion handlers in src/api/transactions.rs, which call balance audits and validation in src/ledger/verify.rs. The risk is concentrated around verification due to locking logic.",
  architecture: {
    domains: [
      {
        name: "Core API Handlers",
        purpose: "Exposes endpoints for transaction ingestion, balance inquiries, and audits.",
        files: ["src/api/mod.rs", "src/api/transactions.rs", "src/api/health.rs"],
        isEntryDomain: true
      },
      {
        name: "Ledger Logic",
        purpose: "Handles verification, balancing, double-entry verification, and ledger state.",
        files: ["src/ledger/mod.rs", "src/ledger/verify.rs", "src/ledger/journal.rs"],
        isEntryDomain: false
      },
      {
        name: "Database Layer",
        purpose: "Interacts directly with PostgreSQL database using SQLx compiled queries.",
        files: ["src/db/mod.rs", "src/db/connection.rs", "migrations/20260601_init.sql"],
        isEntryDomain: false
      }
    ],
    dataFlow: [
      { order: 1, label: "HTTP Connection", file: "src/main.rs", description: "Bootstrap code runs Actix-web server and registers SQLx connection pool." },
      { order: 2, label: "Request Dispatch", file: "src/api/transactions.rs", description: "Route handlers receive requests, extract payload objects, and validate formatting." },
      { order: 3, label: "Verify Integrity", file: "src/ledger/verify.rs", description: "Business logic verifies the double-entry accounting constraints and balances accounts." },
      { order: 4, label: "Persist Log", file: "src/db/connection.rs", description: "SQLx commits verified transactions inside SQL transactions." }
    ],
    startHere: ["src/main.rs", "README.md", "src/ledger/verify.rs"],
    avoidFirst: ["src/db/mod.rs", "migrations/20260601_init.sql"],
    riskNarrative: "The verification routine holds the custom locking and balance logic that every transaction passes through. SQLx's compile-time query checks keep the database layer safer."
  },
  generatedAt: new Date().toISOString()
};

const pythonAnalysis: SampleAnalysis = {
  id: "analysis_python",
  repositoryId: "repo_python",
  projectSummary:
    "fastapi-ml-inference is a Python repository utilizing FastAPI for REST API serving, PyTorch for model inference, HuggingFace Transformers for NLP embeddings, and MongoDB for logging client requests and inputs.",
  stack: {
    languages: ["Python"],
    frameworks: ["FastAPI", "PyTorch"],
    packageManagers: ["pip"],
    databases: ["MongoDB"],
    confidence: 95
  },
  entryPoints: ["app/main.py", "app/inference/predict.py", "app/database/session.py"],
  readingOrder: [
    { order: 1, title: "Application entry", path: "app/main.py", why: "Initializes FastAPI router, middleware, and ML model weight preloading." },
    { order: 2, title: "Inference runner", path: "app/inference/predict.py", why: "Executes PyTorch tensor calculations and formats NLP outputs." },
    { order: 3, title: "Request logger", path: "app/database/session.py", why: "Logs model inputs and raw response vectors to MongoDB." }
  ],
  readFirst: [
    { title: "Review Setup", target: "README.md", reason: "Explains Conda/Venv environments, model weights download, and local variables.", priority: "now" },
    { title: "Check Dependencies", target: "requirements.txt", reason: "Lists PyTorch version bounds and huggingface libraries.", priority: "now" },
    { title: "Trace Prediction Pipeline", target: "app/inference/predict.py", reason: "Observe model loading steps and target output structures.", priority: "next" }
  ],
  fixFirst: [
    { title: "Fix Inference Blocks", target: "app/inference/predict.py", reason: "Resolve potential CUDA memory leaks and lack of batching queue.", priority: "now" },
    { title: "Asynchronous MongoDB", target: "app/database/session.py", reason: "Rewrite database client functions with Motor to avoid blocking event loops.", priority: "next" }
  ],
  aiExplanation:
    "The codebase is divided into FastAPI handlers and a PyTorch inference backend. The main risk lies in predict.py where tensor shapes are modified manually. Synchronous MongoDB writes block requests under load.",
  architecture: {
    domains: [
      {
        name: "API Handlers",
        purpose: "Exposes prediction routes and formats model payloads.",
        files: ["app/main.py", "app/api/endpoints.py", "app/api/schemas.py"],
        isEntryDomain: true
      },
      {
        name: "Machine Learning",
        purpose: "Preloads weights, tokenizes inputs, and runs PyTorch tensor prediction models.",
        files: ["app/inference/predict.py", "app/inference/model_store.py"],
        isEntryDomain: false
      },
      {
        name: "Data Logger",
        purpose: "Persists inputs, metrics, and predicted outputs to MongoDB.",
        files: ["app/database/session.py", "app/database/models.py"],
        isEntryDomain: false
      }
    ],
    dataFlow: [
      { order: 1, label: "Server Boot", file: "app/main.py", description: "FastAPI server starts, downloads pre-trained weights from HuggingFace, and preloads model to target device (CUDA/CPU)." },
      { order: 2, label: "Payload Ingestion", file: "app/api/endpoints.py", description: "Client requests enter endpoint routes and are schema-validated using Pydantic." },
      { order: 3, label: "Tensor Prediction", file: "app/inference/predict.py", description: "Text input is tokenized, formatted into PyTorch tensors, passed through the model, and decoded." },
      { order: 4, label: "Result Logging", file: "app/database/session.py", description: "MongoDB logging calls write request metadata and token metrics for analytics." }
    ],
    startHere: ["app/main.py", "README.md"],
    avoidFirst: ["app/database/models.py", "app/inference/model_store.py"],
    riskNarrative: "It mixes model loading with hand-written tensor handling that is not thread-safe, and synchronous MongoDB calls in session.py can block the event loop under load."
  },
  generatedAt: new Date().toISOString()
};

const paymentsFiles: RepoFile[] = [
  { path: "README.md", size: 1200, extension: "md" },
  { path: "package.json", size: 900, extension: "json" },
  { path: "tsconfig.json", size: 400, extension: "json" },
  { path: "apps/api/package.json", size: 600, extension: "json" },
  { path: "apps/api/src/server.ts", size: 1500, extension: "ts" },
  { path: "apps/api/src/cache.ts", size: 1100, extension: "ts" },
  { path: "apps/api/src/config/env.ts", size: 700, extension: "ts" },
  { path: "apps/api/src/db.ts", size: 500, extension: "ts" },
  { path: "apps/api/src/routes/repositories.ts", size: 1800, extension: "ts" },
  { path: "apps/api/src/routes/analysis.ts", size: 1700, extension: "ts" },
  { path: "apps/api/src/routes/auth.ts", size: 1400, extension: "ts" },
  { path: "apps/api/src/services/repoIndexer.ts", size: 4500, extension: "ts" },
  { path: "apps/api/src/services/analyzer.ts", size: 3800, extension: "ts" },
  { path: "apps/api/src/services/ai.ts", size: 2800, extension: "ts" },
  { path: "apps/api/src/services/risk.ts", size: 2100, extension: "ts" },
  { path: "apps/api/src/services/risk.test.ts", size: 1600, extension: "ts" },
  { path: "apps/api/src/services/repoIngestion.ts", size: 6500, extension: "ts" },
  { path: "apps/api/prisma/schema.prisma", size: 2200, extension: "prisma" },
  { path: "apps/web/package.json", size: 700, extension: "json" },
  { path: "apps/web/src/main.tsx", size: 500, extension: "tsx" },
  { path: "apps/web/src/App.tsx", size: 14000, extension: "tsx" },
  { path: "apps/web/src/styles.css", size: 32000, extension: "css" },
  { path: "apps/web/src/components/ActionList.tsx", size: 800, extension: "tsx" },
  { path: "apps/web/src/components/Metric.tsx", size: 500, extension: "tsx" },
  { path: "apps/web/src/components/ImpactPanel.tsx", size: 4700, extension: "tsx" },
  { path: "apps/web/src/components/ArchitecturePanel.tsx", size: 4900, extension: "tsx" }
];

const paymentsManifests: DependencyManifest[] = [
  {
    path: "package.json",
    ecosystem: "npm",
    dependencies: ["express", "react", "prisma", "redis", "concurrently"],
    devDependencies: ["typescript", "vitest"]
  }
];

const rustFiles: RepoFile[] = [
  { path: "README.md", size: 1500, extension: "md" },
  { path: "Cargo.toml", size: 800, extension: "toml" },
  { path: "Cargo.lock", size: 14000, extension: "lock" },
  { path: "src/main.rs", size: 2000, extension: "rs" },
  { path: "src/api/mod.rs", size: 400, extension: "rs" },
  { path: "src/api/transactions.rs", size: 3000, extension: "rs" },
  { path: "src/api/health.rs", size: 800, extension: "rs" },
  { path: "src/ledger/mod.rs", size: 500, extension: "rs" },
  { path: "src/ledger/verify.rs", size: 5500, extension: "rs" },
  { path: "src/ledger/journal.rs", size: 4200, extension: "rs" },
  { path: "src/db/mod.rs", size: 600, extension: "rs" },
  { path: "src/db/connection.rs", size: 1200, extension: "rs" },
  { path: "migrations/20260601_init.sql", size: 1800, extension: "sql" },
  { path: "tests/verify_tests.rs", size: 2500, extension: "rs" }
];

const rustManifests: DependencyManifest[] = [
  {
    path: "Cargo.toml",
    ecosystem: "cargo",
    dependencies: ["actix-web", "sqlx", "serde", "tokio", "prometheus"],
    devDependencies: []
  }
];

const pythonFiles: RepoFile[] = [
  { path: "README.md", size: 1400, extension: "md" },
  { path: "requirements.txt", size: 400, extension: "txt" },
  { path: "app/main.py", size: 1800, extension: "py" },
  { path: "app/api/endpoints.py", size: 3500, extension: "py" },
  { path: "app/api/schemas.py", size: 1500, extension: "py" },
  { path: "app/inference/predict.py", size: 6000, extension: "py" },
  { path: "app/inference/model_store.py", size: 3200, extension: "py" },
  { path: "app/database/session.py", size: 2100, extension: "py" },
  { path: "app/database/models.py", size: 1900, extension: "py" },
  { path: "tests/test_predict.py", size: 2200, extension: "py" }
];

const pythonManifests: DependencyManifest[] = [
  {
    path: "requirements.txt",
    ecosystem: "python",
    dependencies: ["fastapi", "torch", "transformers", "pymongo", "pydantic"],
    devDependencies: []
  }
];

const services = "apps/api/src/services";
const components = "apps/web/src/components";

export const paymentsSample: DemoSample = {
  name: "acme/payments-platform",
  analysis: paymentsAnalysis,
  files: paymentsFiles,
  manifests: paymentsManifests,
  importGraph: {
    "apps/api/src/server.ts": [
      "apps/api/src/config/env.ts",
      "apps/api/src/routes/analysis.ts",
      "apps/api/src/routes/auth.ts",
      "apps/api/src/routes/repositories.ts",
      `${services}/repoIndexer.ts`
    ],
    "apps/api/src/cache.ts": ["apps/api/src/config/env.ts"],
    "apps/api/src/routes/repositories.ts": ["apps/api/src/cache.ts", "apps/api/src/db.ts", `${services}/repoIndexer.ts`],
    "apps/api/src/routes/analysis.ts": ["apps/api/src/db.ts", `${services}/repoIndexer.ts`, `${services}/risk.ts`],
    "apps/api/src/routes/auth.ts": ["apps/api/src/config/env.ts", "apps/api/src/db.ts"],
    [`${services}/repoIndexer.ts`]: ["apps/api/src/cache.ts", "apps/api/src/db.ts", `${services}/ai.ts`, `${services}/analyzer.ts`, `${services}/repoIngestion.ts`],
    [`${services}/analyzer.ts`]: [`${services}/risk.ts`],
    [`${services}/ai.ts`]: ["apps/api/src/config/env.ts"],
    [`${services}/risk.test.ts`]: [`${services}/risk.ts`],
    "apps/web/src/main.tsx": ["apps/web/src/App.tsx"],
    "apps/web/src/App.tsx": [`${components}/ActionList.tsx`, `${components}/ArchitecturePanel.tsx`, `${components}/ImpactPanel.tsx`, `${components}/Metric.tsx`]
  },
  churn: { [`${services}/repoIndexer.ts`]: 6, [`${services}/ai.ts`]: 3, [`${services}/risk.ts`]: 1 },
  coChanged: [[`${services}/ai.ts`, `${services}/risk.ts`]],
  recommendedActions: {
    [`${services}/repoIndexer.ts`]: "Move job execution to a worker and add stage-level retry tests.",
    [`${services}/ai.ts`]: "Add prompt fixtures and typed JSON output validation."
  }
};

export const rustSample: DemoSample = {
  name: "actix-ledger",
  analysis: rustAnalysis,
  files: rustFiles,
  manifests: rustManifests,
  importGraph: {
    "src/main.rs": ["src/api/mod.rs", "src/db/mod.rs", "src/ledger/mod.rs"],
    "src/api/mod.rs": ["src/api/health.rs", "src/api/transactions.rs"],
    "src/api/transactions.rs": ["src/db/connection.rs", "src/ledger/mod.rs", "src/ledger/verify.rs"],
    "src/api/health.rs": ["src/db/mod.rs"],
    "src/ledger/mod.rs": ["src/ledger/journal.rs", "src/ledger/verify.rs"],
    "src/ledger/journal.rs": ["src/db/connection.rs", "src/ledger/verify.rs"],
    "src/db/mod.rs": ["src/db/connection.rs"],
    "tests/verify_tests.rs": ["src/ledger/verify.rs"]
  },
  churn: { "src/ledger/verify.rs": 5, "src/api/transactions.rs": 3, "src/db/connection.rs": 1 },
  coChanged: [["src/ledger/verify.rs", "src/db/connection.rs"]],
  recommendedActions: {
    "src/ledger/verify.rs": "Replace the raw spinlocks with async Mutex and add fuzzing test harnesses.",
    "src/api/transactions.rs": "Add JSON parser payload validation tests."
  }
};

export const pythonSample: DemoSample = {
  name: "fastapi-ml-inference",
  analysis: pythonAnalysis,
  files: pythonFiles,
  manifests: pythonManifests,
  importGraph: {
    "app/main.py": ["app/api/endpoints.py", "app/database/session.py", "app/inference/model_store.py", "app/inference/predict.py"],
    "app/api/endpoints.py": ["app/api/schemas.py", "app/database/session.py", "app/inference/predict.py"],
    "app/inference/predict.py": ["app/database/session.py", "app/inference/model_store.py"],
    "app/database/session.py": ["app/database/models.py"],
    "tests/test_predict.py": ["app/inference/predict.py"]
  },
  churn: { "app/inference/predict.py": 8, "app/database/session.py": 5, "app/api/schemas.py": 1 },
  coChanged: [["app/inference/predict.py", "app/api/schemas.py"]],
  recommendedActions: {
    "app/inference/predict.py": "Implement Triton inference server or add a Redis Queue for batch processing.",
    "app/database/session.py": "Migrate to Motor (async MongoDB client) to resolve connection blocks."
  }
};
