# Changelog

All notable changes to the **Repo Doctor** project are documented here. Repo Doctor adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
