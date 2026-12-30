# Changelog

All notable changes to the **Repo Doctor** project are documented here. Repo Doctor adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Fixed
* **Hosted demo:** Analyze opens the matching sample (or explains the demo's limits) instead of being permanently disabled, choosing a tab brings its content into view, and pages fit phone screens.
* **Demo data:** scores, counts, dependencies and impact reports are calculated from one import graph per sample, so they no longer contradict each other.
* **Dependencies:** `Cargo.toml` and `pyproject.toml` lists are no longer cut off at the first `[...]`; `requirements.txt` names are normalised (`Django==4.2`, `uvicorn[standard]`); single-line `go.mod` requires and `/v2` module paths are recognised.
* **Imports:** Python imports that span lines, and JavaScript imports after a string such as `"src/*"`, are no longer missed.
* **Reports:** the reading order reaches code in monorepos and recognises `README.rst`; files such as `builder.ts` and `distance.ts` appear in the domain map; Java, Kotlin and C# tests are listed as nearby tests; the risk narrative always says why.
* **API:** an invalid repository URL returns 400 and an exhausted GitHub rate limit 429 with a time to retry, instead of 500. `GET /repositories` returns only summary fields of each job and analysis. The `modeling` stage is reported again.
* **Dashboard:** your repositories are listed and the last one reopens after a refresh; signing out clears the analysis from the screen; a dismissed failure stays dismissed; errors no longer hide the report; Escape closes the impact panel; action cards open the file they name; risk colours use the documented bands.

### Measured accuracy
* Benchmark of the import graph against the TypeScript compiler, Python's `ast` and `go list` on 17 pinned repositories (`npm run bench -w apps/api`, [docs/BENCHMARK.md](docs/BENCHMARK.md)).
* Fragility score checked against a year of real bug fixes (`npm run bench:risk -w apps/api`, [docs/RISK_VALIDATION.md](docs/RISK_VALIDATION.md)). The "no tests" term ranked files the wrong way and was dropped (AUC 0.75 → 0.84).
* Every score shows the factors it is made of; tsconfig `extends` is followed; tests are listed as "tested by" and not counted as dependents.

### Security & reliability
* Fixed a stored XSS: the architecture panel rendered the risk narrative, which quotes repository file names, as HTML.
* Job worker: overlapping polls can no longer exceed the concurrency limit, and a job whose handler throws before recording a result is marked failed instead of staying active forever.
* An analysis now records the index it was computed from (new `Analysis.repoIndexId`, backfilled by migration), so impact and file views stay consistent after a re-index. Index, analysis and job status are written in one transaction.
* Redis rate-limit counting is one atomic script, so a key can no longer be left without an expiry.
* Stored tokens require a full 16-byte GCM tag. Corrupt tar sizes stop extraction instead of looping, and decompression no longer blocks the event loop.
* The in-memory cache is bounded and expires entries even when Redis is configured; Redis outages are logged once a minute.
* `COOKIE_SECURE` and `TOKEN_ENCRYPTION_KEY` are passed through by `docker-compose.prod.yml`; the API container runs node with `exec` so it receives `SIGTERM`.

---

## [1.1.0] - 2026-12-04

### Analysis engine
* **Real import graph.** Ingestion now downloads the repository once as a tarball and parses imports for TypeScript/JavaScript, Python, Go, Rust, Java and Kotlin, resolved to files inside the repo. Impact analysis follows real `imported-by` chains to any depth; indexes from before 1.1 fall back to the old path heuristics.
* **Recalibrated risk.** File size is treated as bytes with a 25-point cap (previously any file over ~8 KB scored 100). Fan-in comes from parsed imports, tests that import a file count as coverage, and Go/Python test naming (`foo_test.go`, `test_foo.py`) is recognised.
* Commit history depth raised to 30 with a `GITHUB_TOKEN` (8 without), fetched five at a time. File cap raised from 1,000 to 5,000, and truncation is reported to the UI.

### Security & robustness
* Fixed: cached `latest-analysis` responses could be served to a different user. Cache keys are now scoped per user and invalidated when a new analysis lands.
* Fixed: async route errors hung requests. Upgraded to Express 5; validation errors return 400, duplicate emails 409, unknown errors a logged 500.
* The API refuses to start in production without a strong `JWT_SECRET`; `docker-compose.prod.yml` now requires `JWT_SECRET` and `POSTGRES_PASSWORD`.
* Rate limits on `/auth` (per IP) and repository indexing (per user); JWT algorithm pinned to HS256; Gemini key sent in a header rather than the URL; AI calls time out after 30 s.
* Jobs interrupted by a restart are marked failed on startup; re-submitting a repo that is already indexing returns the running job; the queue runs two jobs at once.
* `/health` returns 503 when the database is down; graceful shutdown on SIGTERM.

### Performance
* Impact lookups reuse a cached dependency graph per index instead of rebuilding it (and re-running the analyzer) on every click. Quadratic heuristics replaced with indexed lookups.

### Frontend
* `App.tsx` split into focused components (736 → 320 lines). Clickable cards are real buttons (keyboard accessible).
* Impact failures on real repositories show an error instead of silently displaying demo numbers. Expired sessions sign out cleanly. No more prefilled demo password.
* AI explanations and impact notes render their markdown (headings, bold, quotes) safely.

### Production readiness
* **Private repositories need the user's own GitHub token.** The shared server token can only read public repositories, so users can no longer index each other's private code through it. Tokens are verified with GitHub and stored AES-256-GCM encrypted (`TOKEN_ENCRYPTION_KEY`, or a key derived from `JWT_SECRET`).
* **httpOnly cookie sessions** replace tokens in `localStorage`. Cookie writes require an `X-Requested-With` header (CSRF). Bearer tokens remain available to API clients via `issueToken`. Session cookies and tokens are redacted from logs.
* **Committed database migrations**, applied automatically on container start (`prisma migrate deploy`). v1.0 databases: run `prisma migrate resolve --applied 20260608000000_init` once.
* **Durable, multi-instance job queue** on PostgreSQL (`FOR UPDATE SKIP LOCKED`) with leases and heartbeats: jobs survive restarts, crashed workers' jobs are retried up to 3 times. Timestamps are handled in UTC regardless of the database session time zone.
* **Rate limits shared through Redis** when configured, falling back to per-process counting.
* **Import resolution** now covers `tsconfig`/`jsconfig` `paths` and `baseUrl` (JSONC supported) and monorepo workspace packages by name.
* The **Dependency Paths** tree uses the parsed import graph and says when it is showing estimates.
* Fixed: a finished index could stay on the previous dashboard because the poller discarded the loaded analysis.
* Stylesheet split into 11 ordered files; frontend test suite (Vitest + Testing Library) added. CI runs real-PostgreSQL integration tests. 41 → 69 tests.

### Tooling
* ESLint (flat config) added; CI now runs lint, typecheck, **tests** and build. Placeholder route tests replaced with HTTP-level tests. 23 → 41 tests.

---

## [1.0.0] - 2026-06-08

### 🚀 Public Release & Deployment Ready

Repo Doctor is now feature-complete, hardened, and ready for public v1.0 release on GitHub! This version transforms unfamiliar monorepos into actionable developer onboarding playbooks in minutes.

#### 🩺 Problem Statement Solved
* Resolves developer cognitive overload when entering new repositories.
* Answers **"Where do I start reading?"**, **"What will break if I edit this file?"**, and **"How does the request flow work?"** without requiring heavy force-directed graph diagrams.

---

### ✨ Feature Set

#### 1. Action-First Onboarding Dashboard
* **Metrics panel**: Instantly monitors computed **Technical Debt Score**, number of **Fragile Modules**, and codebase **Stack Confidence**.
* **Read-First Actions**: A sequenced reading checklist telling new developers exactly *why* each file is critical.
* **Fix-First Actions**: Highlight checklist mapping highest-debt, volatile modules that require immediate refactoring.

#### 2. Interactive Codebase Maps (`WorkspaceTrees`)
* Located prominently below URL ingestion, presenting three navigable views:
  * **Repository Directory**: Recursive directory folder tree highlighting entry points (star icon) and package manifests (pkg tag).
  * **Domain Modules**: Interactive cards grouping files by domain responsibility and outlining their structural purpose.
  * **Dependency Paths**: Inbound imports and outbound dependents lists calculated heuristically.
* **Click-to-Audit link**: Click any node to focus-glow highlight that file and slide open the Impact Analysis panel.

#### 3. Transitive Impact Analysis
* Calculates direct caller networks, transitive impact radius, and breakage risk score (0-100).
* Maps nearby unit tests and generates a plain-English summary explaining what changes when a file is modified.

#### 4. Senior Engineer Explanation Mode
* Synthesizes repository summary and request-data flow steps from endpoints to storage.
* Identifies complex configuration, tooling, and boilerplate directories that new contributors can safely ignore at first.

#### 5. Guided Onboarding Tour & Guide Panels
* **5-step Guided Stepper**: Modal overlay tour for new users explaining dashboard inputs, trees, actions list, and architecture views. State is saved to `localStorage` to avoid disrupting returning users.
* **"How to Read" Guide Banner**: Dismissible grid panel summarizing metrics scan steps.

---

### 🛡️ Reliability & Resilience

* **Multi-Provider AI Client**: Resolves API requests by checking for `GEMINI_API_KEY` (Gemini 2.5 Flash), falling back to `OPENAI_API_KEY` (GPT-4o-Mini), and falling back to a deterministic markdown report template if offline.
* **Octokit Rate-Limit Resilience**: Ingestion scanner tracks GitHub API rate-limit headers and triggers automatic backoffs before retrying large codebases.
* **Redis Cache Fallback**: If Redis cache is offline, indexers gracefully fall back to in-memory maps, avoiding application crashes.
* **Database optional Demo Mode**: Web dashboard boots instantly into Demo Mode utilizing 3 built-in indexed workspaces (TypeScript Payments, Rust Ledger, Python FastAPI) without local PostgreSQL or Redis database setup.

---

### 📦 Production Deployment Packaging

* **Backend Dockerfile** (`apps/api/Dockerfile`): Multi-stage node Alpine builder compiling TypeScript, running migrations, and caching Prisma client binaries.
* **Frontend Dockerfile** (`apps/web/Dockerfile`): Builds Vite static production bundles and mounts them into a lightweight Alpine Nginx server.
* **Nginx Configuration** (`apps/web/nginx.conf`): SPA routing rules and optimized cache-control headers.
* **Production Orchestration** (`docker-compose.prod.yml`): Spin up Postgres database, Redis cache, API container, and Web Nginx server in a single launch command.
