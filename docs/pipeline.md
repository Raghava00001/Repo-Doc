# Repository Indexing Pipeline

## Stages

1. `queued`: Repository URL accepted and ownership checked.
2. `fetching`: GitHub metadata, tree, dependency manifests, and recent commits are fetched.
3. `modeling`: Files are grouped by responsibility and important flows are inferred.
4. `scoring`: Stack, entry points, reading order, fragile modules, debt score, and action suggestions are calculated deterministically.
5. `summarizing`: AI turns the calculated findings into a plain-English summary.
6. `ready`: Analysis is cached and visible to users.
7. `failed`: Error details are recorded for admin triage.

## Worker Split

The current implementation includes an in-process background queue for a clean local start. In production, swap `services/jobQueue` for BullMQ, SQS, or a managed queue. Keep the API responsible for creating jobs and reading results.
