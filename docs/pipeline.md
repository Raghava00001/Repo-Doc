# Repository Indexing Pipeline

## Stages

An `IndexJob` row moves through these statuses:

1. `queued`: the repository URL was accepted and the user's access to it checked.
2. `fetching`: a worker claimed the job and downloads GitHub metadata, recent commits and the
   source tarball, then builds the import graph.
3. `scoring`: stack, entry points, reading order, fragile modules, debt score and the
   architecture explanation are calculated deterministically.
4. `summarizing`: optional AI rephrases the findings; an answer that is not grounded in them is
   replaced by a template.
5. `ready`: the index, the analysis and the job status are written in one transaction.
6. `failed`: the error is stored on the job and shown to the user.

`modeling` exists in the database enum for older rows but is no longer used.

## Queue

Jobs live in PostgreSQL, so they survive restarts and can be shared by several API
instances:

- A worker claims the oldest queued job with `FOR UPDATE SKIP LOCKED`, so no two workers take
  the same one, and runs at most `concurrency` jobs at a time.
- A running job refreshes its lease (`lockedAt`) every 15 seconds.
- A job whose lease is older than two minutes, or that is still active with no lease, is
  re-queued, and after three attempts marked failed.
- If a job's handler throws before recording its own result, the worker marks it failed.

See `apps/api/src/services/jobQueue.ts`.
