# Repo Doctor Architecture

Repo Doctor separates ingestion, deterministic analysis, AI explanation, delivery, and operations.

1. The API accepts a GitHub repository URL and creates an indexing job.
2. The indexing service fetches repository metadata, file manifests, dependency files, recent commits, and pull-request signals.
3. The analysis service builds deterministic findings: stack, entry points, reading order, fragile modules, debt score, and action suggestions.
4. The AI service summarizes and explains those findings without changing the calculated structure or risk values.
5. Results are persisted in PostgreSQL and cached in Redis for fast dashboard reads.

The UI intentionally starts with actions: what to read first, what to fix, what to watch, and what changed. Graphs are supporting evidence, not the landing experience.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend (React + Vite)"]
        UI["Dashboard UI"]
        Trees["WorkspaceTrees"]
        Impact["ImpactPanel"]
        Arch["ArchitecturePanel"]
        Tour["Onboarding Tour"]
    end

    subgraph API["Backend (Express + TypeScript)"]
        Routes["routes/"]
        Analyzer["services/analyzer"]
        Indexer["services/repoIndexer"]
        Ingestion["services/repoIngestion"]
        Graph["services/importGraph"]
        RiskCalc["services/risk"]
        ImpactSvc["services/impact"]
        ExplainSvc["services/explanation"]
        AISvc["services/ai"]
        Cache["cache (Redis + in-memory fallback)"]
        JobQ["services/jobQueue (Postgres-backed)"]
    end

    subgraph External["External Services"]
        GitHub["GitHub API (Octokit)"]
        Gemini["Gemini 2.5 Flash"]
        OpenAI["GPT-4o-Mini"]
    end

    subgraph Storage["Data Layer"]
        PG["PostgreSQL (Prisma)"]
        Redis["Redis 7"]
    end

    UI -->|"REST API calls"| Routes
    Trees --> UI
    Impact --> UI
    Arch --> UI
    Tour --> UI

    Routes --> Indexer
    Routes --> ImpactSvc
    Indexer --> Ingestion
    Indexer --> Analyzer
    JobQ -->|"claims jobs"| Indexer
    Ingestion -->|"metadata, commits, tarball"| GitHub
    Ingestion --> Graph
    Analyzer --> RiskCalc
    Analyzer --> ExplainSvc
    Indexer --> AISvc
    AISvc -->|"primary"| Gemini
    AISvc -->|"fallback"| OpenAI
    AISvc -->|"ungrounded or offline: template"| Analyzer

    JobQ --> PG
    Indexer --> PG
    Indexer --> Cache
    Cache --> Redis

    style Client fill:#0d1117,stroke:#30a14e,color:#e6edf3
    style API fill:#0d1117,stroke:#58a6ff,color:#e6edf3
    style External fill:#0d1117,stroke:#d29922,color:#e6edf3
    style Storage fill:#0d1117,stroke:#f85149,color:#e6edf3
```

---

## Transitive Impact Analysis Flow

```mermaid
flowchart LR
    A["User clicks file"] --> B["Build dependency graph"]
    B --> C["Find direct dependents\n(imported-by, same-domain,\nco-changed)"]
    C --> D["Walk transitive closure"]
    D --> E["Calculate impact radius\n(unique files reached)"]
    E --> F["Score breakage risk\n(0-100 composite)"]
    F --> G["Locate nearby tests\n(pattern matching)"]
    G --> H["Generate AI explanation"]
    H --> I["Render ImpactPanel\nslide-out drawer"]

    subgraph Deterministic["Deterministic Engine"]
        B
        C
        D
        E
        F
        G
    end

    subgraph AILayer["AI Layer (explanation only)"]
        H
    end

    style Deterministic fill:#0d1117,stroke:#58a6ff,color:#e6edf3
    style AILayer fill:#0d1117,stroke:#d29922,color:#e6edf3
```

---

## Main Boundaries

- `routes`: HTTP request validation and response shaping
- `services/repoIngestion`: GitHub metadata, file tree, manifests, recent commits and the source tarball
- `services/importGraph`: parses imports and resolves them to repository files (see [METHODOLOGY.md](METHODOLOGY.md))
- `services/analyzer`: deterministic stack detection, entry points, reading order, and suggestions
- `services/repoIndexer`: runs an indexing job and stores its index and analysis in one transaction
- `services/risk`: fragile module and debt-score calculations
- `services/impact`: transitive dependency coupling and breakage risk scoring
- `services/explanation`: deterministic architecture narrative and data flow traced through real imports
- `services/ai`: optional plain-English rephrasing of the findings; answers naming files or scores the analysis does not have are discarded
- `services/jobQueue`: durable job queue on the `IndexJob` table (`FOR UPDATE SKIP LOCKED`, leases, stale-lease recovery)
- `cache`: Redis adapter with local fallback

---

## Data Flow Summary

| Stage | Component | Output |
|-------|-----------|--------|
| 1. Ingest | `repoIngestion` + `importGraph` | File tree, manifests, commits, import graph |
| 2. Model | `analyzer` | Stack, entry points, reading order, domains |
| 3. Score | `risk` | Fragile modules, debt score, debt band |
| 4. Explain | `explanation` + `ai` | Architecture narrative, domain cards, data flows |
| 5. Persist | `repoIndexer` | PostgreSQL records, Redis cache entries |
| 6. Deliver | `routes` → Frontend | JSON API responses rendered in React dashboard |
