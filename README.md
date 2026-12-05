# Repo Doctor 🩺

Repo Doctor is a developer-focused, monorepo-ready onboarding tool that turns unfamiliar or massive codebases into actionable developer playbooks in minutes.

**[▶ Try the live demo](https://raghava00001.github.io/Repo-Doc/)**: explore three sample analyses in your browser, no setup needed. To analyse your own GitHub repositories, run Repo Doctor yourself ([Getting Started](#-getting-started-local-setup)).

**Measured accuracy:** on 15 real open-source repositories its import graph agrees with the TypeScript compiler, Python's own parser and `go list` on **99.9% of edges (100% recall)**; see [How accurate is it?](#-how-accurate-is-it).

![Repo Doctor Dashboard Overview](docs/assets/screenshots/02-dashboard-overview.png)

---

## 🎯 The Core Problem

When entering a new codebase, developers face intense cognitive overload:
* **"Where do I start reading?"** — Manifest files and root folders don't tell you the boot path or order of execution.
* **"What is fragile?"** — Static analysis tools flood you with thousands of styling lints instead of highlighting high-risk, volatile files.
* **"What will break if I change this?"** — Code complexity graphs are hard to read and don't clarify the transitive impact radius of a single edit.
* **"How does the architecture work?"** — Codebases rarely document request and data flows from entry boundaries to database layers.

Repo Doctor solves this by analyzing repositories deterministically, structuring domain maps, and generating clear, senior engineer-level guides.

---

## ⚡ Philosophy: Action-First, Not Graph-First

Most codebase visualizers generate massive, complex, force-directed node graphs. While visually satisfying, they are functionally useless for day-to-day work: they overwhelm you with lines, lack context, and fail to guide your first commit.

Repo Doctor is built on the **Action-First Principle**:
1. **Prioritize Decisions**: The landing dashboard answers exactly what to read **now** and what to fix **now**.
2. **Context-Driven Slide-outs**: Dependency maps exist, but they are presented inside context-focused slide-outs showing direct callers, transitive impact radii, and risk calculations.
3. **Structured Flow Narratives**: Instead of interactive node clouds, it presents a step-by-step sequential path mapping how requests flow from controllers through service domains to storage.

---

## 🚀 Key Features & Interactive Walkthrough

### 1. Guided Onboarding Tour
First-time users are greeted by an automated, step-by-step tour explaining the ingestion inputs, visual trees, actions panel, and senior engineer modes. Tour progress is persisted in local storage.

![Guided Onboarding Tour](docs/assets/screenshots/01-onboarding-welcome.png)

---

### 2. Interactive Codebase Maps (`WorkspaceTrees`)
Located near the top for immediate visibility, this panel maps the directory structure, architectural responsibilities, and dependency paths:
* **Repository Directory**: Recursive collapsible folders highlighting entry points (stars), package manifests (badges), and risk markers.
* **Domain Modules**: Files grouped by architectural area showing file counts, entry indicators, and tech debt risks.
* **Dependency Paths**: Collapsible imports and dependents lists with click-to-audit actions.

![Repository Directory Trees](docs/assets/screenshots/03-repository-tree.png)
![Dependency Paths Coupling Map](docs/assets/screenshots/04-dependency-tree.png)

> [!TIP]
> Click any file node inside the visualizer trees to trigger a focus glow highlight and instantly slide open the **Impact Analysis** drawer for that file.
> 
> ![Active Node Glow Highlight](docs/assets/screenshots/10-tree-node-highlight.png)

---

### 3. Action Dashboard (Read & Fix Checklists)
No more searching for entry points. Repo Doctor calculates a repository **Technical Debt Score** and generates targeted checklists:
* **Read-First Actions**: Recommended order of file reading to understand setup and boot sequences.
* **Fix-First Actions**: Volatile, high-risk modules containing high technical debt that need refactoring first.

![Action Dashboard Metric Cards](docs/assets/screenshots/05-fragile-modules.png)

---

### 4. Transitive Impact Analysis (What Breaks?)
Clicking any file in the trees or dashboard slides open the **Impact Analysis Panel**. It provides:
* Direct callers resolved from real parsed imports (TS/JS, Python, Go, Rust, Java/Kotlin) plus co-changed file networks.
* Calculated transitive **impact radius** and likely **breakage risk score**.
* Nearby unit tests and an AI-synthesized explanation of change implications.

![Impact Analysis Slide-Out Drawer](docs/assets/screenshots/06-impact-analysis.png)

---

### 5. Senior Engineer Explanation Mode
The **Architecture** tab displays a synthesised report mapping the entire codebase:
* High-level domain module groupings.
* Structured request-data flow steps from HTTP controllers down to the database layers.
* "Boilerplate files to ignore" (e.g. build configs, logging scripts, environment loaders) so you can focus on core logic.

![Senior Engineer Architecture Mode](docs/assets/screenshots/07-architecture-overview.png)
![Domain Boundaries & Data Flow Diagrams](docs/assets/screenshots/08-architecture-domains.png)

---

### 6. Graceful, Resilient Ingestion
Repo Doctor handles indexing pipelines robustly:
* If Redis goes offline, it automatically falls back to memory maps.
* If AI API keys are missing, it falls back to high-fidelity deterministic templates.
* Built-in Octokit retries and rate-limit backoffs for large repositories.

![Ingestion Pipeline Progress Stepper](docs/assets/screenshots/09-pipeline-loading.png)

---

## 🎨 Try the App Instantly (Demo Mode)

Repo Doctor ships with **three fully pre-analyzed demo repositories** in the web client, allowing you to explore the dashboard immediately without any database or API key setup:

1. **Payments Platform (TypeScript)**: A Node/Express payment gateway monorepo.
2. **Actix Ledger (Rust)**: A performance-critical double-entry accounting ledger.
3. **FastAPI ML Inference (Python)**: An ML pipeline exposing endpoints for prediction modeling.

### How to Explore the Demo:
1. Open the **[live demo](https://raghava00001.github.io/Repo-Doc/)**, or your local dashboard at `http://localhost:5173`.
2. Select any demo shortcut under the ingestion input (e.g., **Actix Ledger (Rust)**).
3. Browse the directory tree, click files to see dependency impacts, or switch to the **Architecture** tab to trace request flows.

> The sample repositories are illustrative data for exploring the interface. For results on real code, see the benchmark below or analyse a repository yourself.

---

## 📏 How accurate is it?

Every number Repo Doctor shows comes from a documented, deterministic calculation; the dashboard shows the inputs of each score under **How this score is calculated**. The formulas, and what the analysis cannot see, are in **[docs/METHODOLOGY.md](docs/METHODOLOGY.md)**.

Accuracy is measured, not assumed. `npm run bench -w apps/api` runs 17 public repositories, each pinned to a commit, through the production pipeline. It then compares the import graph with tools that share no code with Repo Doctor: the TypeScript compiler's resolver, Python's `ast` module and `go list`.

| Measure | Result |
|---|---|
| Import edges (15 repos, 9,531 reference edges) | **99.9% precision, 100% recall** |
| Impact sets (all files that depend on a file, 1,909 files) | **99.96% precision, 100% recall** |
| Declared entry point detected | **16 of 16 repos** (ranked first in 15) |
| Graph build time (up to 1,785 source files) | **under 0.2 s** |

Repositories: ky, got, express, zod, date-fns, taxonomy, nx-examples (TS/JS); click, flask, requests, httpx, fastapi (Python); cobra, gin, chi (Go); ripgrep (Rust) and javapoet (Java) for entry points and coverage only. The full table, and an explanation for each of the 6 remaining disagreements, are in **[docs/BENCHMARK.md](docs/BENCHMARK.md)**.

**Does the fragility score predict bugs?** `npm run bench:risk -w apps/api` scores each benchmark repository as it was a year before its pinned commit, then checks which files got bug-fix commits in the following year. On the 8 repositories with enough fixes to judge:

| Measure | Result |
|---|---|
| AUC (0.5 = coin flip) | **0.84**, above 0.5 in 7 of 8 repos |
| Top 8 files that got a bug fix within a year | **69%**, against 34% of all files (2.0x) |
| File size alone, for comparison | **0.85** |

This check changed the score: it used to add 18 points for a file with no test, but that term ranked files the wrong way in every repository (files with tests received *more* fixes), so it was dropped, raising the AUC from 0.75 to 0.84. File size alone does about as well as the score, so most of its signal is size. Details and limits are in **[docs/RISK_VALIDATION.md](docs/RISK_VALIDATION.md)**. Read the scores as a ranking of where to look first, not as probabilities.

---

## 📂 Project Structure

Repo Doctor is organized as a TypeScript monorepo using npm workspaces:

```text
├── apps/
│   ├── api/          # Express backend, Prisma schema, git indexing & analyzer engines
│   └── web/          # React + Vite frontend dashboard (dark-mode-first developer SaaS)
├── packages/
│   └── shared/       # Shared TypeScript contracts, interfaces, and type definitions
├── scripts/          # Ingestion utility scripts (environment setup and checks)
└── docs/             # Technical architecture notes, API specs, and visual screenshots
    └── assets/
        └── screenshots/  # Polished screenshots referenced in the README
```

---

## 🚀 Getting Started (Local Setup)

### 1. Configure Environment
The API reads `apps/api/.env`. Copy the example file there (PowerShell: `Copy-Item .env.example apps/api/.env`):
```bash
cp .env.example apps/api/.env
```

The defaults work with the local databases from `docker compose up -d`. The keys you are most likely to change:
```env
DATABASE_URL="postgresql://repo_doctor:repo_doctor@localhost:5432/repo_doctor?schema=public"
REDIS_URL="redis://localhost:6379"          # optional: rate limits fall back to memory without it
JWT_SECRET="replace-with-a-long-random-secret"  # required in production: 32+ random characters

# (Optional) Server-wide GitHub token. Raises rate limits for PUBLIC repositories only:
# it is never used to read private repositories (see "Private repositories" below).
GITHUB_TOKEN=""

# (Optional) AI explanations. Without a key, a template summary is used.
GEMINI_API_KEY=""
OPENAI_API_KEY=""
```

> [!NOTE]
> Without the API running, the dashboard still works with its three sample repositories (this is what the live demo is). Analysing a new repository needs the API and PostgreSQL.

### 2. Install & Start Development Servers
Run the following commands from the root directory:

```bash
# Start local PostgreSQL and Redis databases
docker compose up -d

# Install workspace dependencies
npm install

# Generate the Prisma client & apply the committed migrations
npm run db:generate
npm run db:deploy

# Run the test suites (set TEST_DATABASE_URL to a disposable database to include
# the real-PostgreSQL integration tests)
npm test

# Boot the API server and Web client simultaneously
npm run dev
```

* **Frontend Dashboard**: `http://localhost:5173`
* **API Server**: `http://localhost:4000`
* **API Health Check**: `http://localhost:4000/health`

Changing `schema.prisma`? Create a migration with `npm run db:migrate -- --name <change>` and commit it.

### 3. Private repositories
Each user indexes private repositories with **their own** GitHub token: sign in, choose **Add GitHub token**, and paste a token with read access to the repositories you need. Tokens are verified with GitHub and stored AES-256-GCM encrypted. Without one, only public repositories can be indexed, so one user can never read another's private code through the server's token.

---

## 🐳 Production Deployment (Docker Compose)

You can launch a fully orchestrated, production-grade instance of Repo Doctor (complete with databases, caching layers, static asset servers, and the Express API) in seconds.

### 1. Build and Start Orchestration
Set the required secrets, then start the stack. Migrations are applied automatically when the API container starts.
```bash
export JWT_SECRET="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="$(openssl rand -hex 16)"
docker compose -f docker-compose.prod.yml up -d --build
```

> [!IMPORTANT]
> **Upgrading a v1.0 database** (created before migrations were committed): mark the baseline as applied once, then deploy:
> `npx prisma migrate resolve --applied 20260608000000_init && npx prisma migrate deploy` (from `apps/api`).

### 2. Verify Release Ports
* **Production Web App (Nginx)**: `http://localhost` (Port 80)
* **Production API Server**: `http://localhost:4000`

---

## 🎭 Product Walkthrough Scripts

### ⏱️ 30-Second Recruiter Demo Script
1. **Welcome**: Navigate to `http://localhost` (or `http://localhost:5173` in dev). Review the **Guided Onboarding Tour** dialog that welcomes you to the application.
2. **Demo Shortcuts**: Click the **Actix Ledger (Rust)** shortcut. Watch the dashboard metrics update instantly: **Debt Score**, **Fragile Modules count**, and the detected **Rust/Actix-web** tech stacks are displayed immediately.
3. **Trace Trees**: Look at the **Interactive Codebase Maps** tab. Expand the folders, note the star icon marking the bootstrap entry points, and click `src/ledger/mod.rs`.
4. **Audit Impacts**: Observe the **Impact Analysis** panel slide out from the right, displaying the file's coupling strength, transitive impact radius, and technical debt risk.
5. **Domain Flow**: Switch to the **Architecture** tab at the top left. Review the domain cards and sequential request-data flow steps mapped by a Senior Engineer.

---

### 🚀 3-Minute Developer Walkthrough Guide
1. **Workspace Access**: In the top Auth Panel, enter your email and password, then click **Continue** (Register/Login).
2. **Ingest Repository**: Paste a public GitHub URL (e.g., `https://github.com/expressjs/express`) into the input box and click **Analyze**.
3. **Pipeline Progress**: Watch the **Pipeline Stepper** cycle through *Queuing Job*, *Fetching Codebase*, *Modeling Dependencies*, *Calculating Tech Debt*, and *Synthesizing Summary*.
4. **Explore Maps**: Cycle through the visual tabs:
   * Explore folders in **Repository Directory**.
   * Inspect domain boundaries in **Domain Modules**.
   * Walk through incoming imports and outgoing callers in **Dependency Paths**.
5. **Change Risk Audit**: Select a file you plan to modify. Open the **Impact Analysis** panel to check:
   * Transitively coupled files.
   * Total breakage risk rating.
   * Location of nearby unit tests to run after making changes.
6. **Architecture Audit**: Review the **Senior Engineer mode** summaries to discover which boilerplate folders (e.g. `tests/`, `scripts/`, node configuration files) you can safely ignore during your initial onboarding week.

---

## 📄 Release History

Refer to [CHANGELOG.md](CHANGELOG.md) for full version release logs.

