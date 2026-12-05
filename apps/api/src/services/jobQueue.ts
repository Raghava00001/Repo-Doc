import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { db } from "../db.js";
import { logger } from "../logger.js";

export interface ClaimedJob {
  id: string;
  repositoryId: string;
  attempts: number;
}

interface WorkerOptions {
  /** Jobs this process runs at once. */
  concurrency?: number;
  /** How often to look for queued work when idle. */
  pollMs?: number;
  /** How often a running job refreshes its lease. */
  heartbeatMs?: number;
  /** A lease older than this means the worker died; the job is retried or failed. */
  leaseTimeoutMs?: number;
  maxAttempts?: number;
}

const ACTIVE: ("fetching" | "modeling" | "scoring" | "summarizing")[] = ["fetching", "modeling", "scoring", "summarizing"];

// Prisma writes DateTime columns as UTC into `timestamp without time zone`. Raw SQL must do
// the same, or a non-UTC database session would shift every lease by its UTC offset.
// (Written inline below because tagged templates can't take SQL fragments as parameters.)

/**
 * Durable job queue on top of the IndexJob table.
 *
 * Jobs survive restarts and can be spread across several API instances: a worker claims
 * the oldest queued job with FOR UPDATE SKIP LOCKED, so no two workers take the same one.
 * While a job runs its lease is refreshed; a reaper re-queues jobs whose lease went stale
 * (crashed or killed worker) until they hit maxAttempts, then marks them failed.
 */
export class JobWorker {
  readonly workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  private running = 0;
  /** A tick is claiming jobs; another request to tick waits for it and then runs once more. */
  private ticking = false;
  private tickAgain = false;
  private lastReapAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly opts: Required<WorkerOptions>;

  constructor(
    private readonly handler: (job: ClaimedJob) => Promise<void>,
    options: WorkerOptions = {}
  ) {
    this.opts = { concurrency: 2, pollMs: 2000, heartbeatMs: 15_000, leaseTimeoutMs: 120_000, maxAttempts: 3, ...options };
  }

  start() {
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(), this.opts.pollMs);
    this.timer.unref();
    void this.tick();
  }

  /** Stop claiming new jobs; running jobs finish (their leases expire if the process dies first). */
  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** Check for work now instead of waiting for the next poll. */
  kick() {
    void this.tick();
  }

  async tick() {
    if (this.stopped) return;
    // The poll timer, kick() and finished jobs all call tick(). Overlapping ticks would each
    // claim jobs before `running` went up and exceed the concurrency limit, so run one at a time.
    if (this.ticking) {
      this.tickAgain = true;
      return;
    }
    this.ticking = true;
    try {
      // Stale leases only appear after leaseTimeoutMs, so there is no need to look on every tick.
      if (Date.now() - this.lastReapAt >= Math.min(30_000, this.opts.leaseTimeoutMs / 4)) {
        this.lastReapAt = Date.now();
        await this.reapStaleJobs();
      }
      while (!this.stopped && this.running < this.opts.concurrency) {
        const job = await this.claim();
        if (!job) break;
        this.running++;
        void this.run(job).finally(() => {
          this.running--;
          void this.tick();
        });
      }
    } catch (err) {
      logger.error({ err }, "job worker tick failed");
    } finally {
      this.ticking = false;
      if (this.tickAgain) {
        this.tickAgain = false;
        void this.tick();
      }
    }
  }

  async claim(): Promise<ClaimedJob | null> {
    const rows = await db.$queryRaw<ClaimedJob[]>`
      UPDATE "IndexJob"
      SET status = 'fetching', "lockedAt" = (now() AT TIME ZONE 'UTC'), "lockedBy" = ${this.workerId},
          attempts = attempts + 1, "updatedAt" = (now() AT TIME ZONE 'UTC')
      WHERE id = (
        SELECT id FROM "IndexJob"
        WHERE status = 'queued'
        ORDER BY "createdAt"
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, "repositoryId", attempts`;
    return rows[0] ?? null;
  }

  /**
   * Re-queue (or, past maxAttempts, fail) active jobs nobody is working on: a lease that went
   * stale because its worker died, or no lease at all on a job left active for longer than the
   * lease timeout (its worker released the lease but could not record the outcome).
   */
  async reapStaleJobs() {
    const timeoutMs = this.opts.leaseTimeoutMs;
    const requeued = await db.$executeRaw`
      UPDATE "IndexJob" SET status = 'queued', "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = (now() AT TIME ZONE 'UTC')
      WHERE status::text = ANY(${ACTIVE})
        AND COALESCE("lockedAt", "updatedAt") < (now() AT TIME ZONE 'UTC') - ${timeoutMs} * interval '1 millisecond'
        AND attempts < ${this.opts.maxAttempts}`;
    const failed = await db.$executeRaw`
      UPDATE "IndexJob" SET status = 'failed', "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = (now() AT TIME ZONE 'UTC'),
          error = 'Indexing stopped responding and was retried too many times. Please try again later.'
      WHERE status::text = ANY(${ACTIVE})
        AND COALESCE("lockedAt", "updatedAt") < (now() AT TIME ZONE 'UTC') - ${timeoutMs} * interval '1 millisecond'`;
    if (requeued || failed) logger.warn({ requeued, failed }, "recovered jobs with stale leases");
  }

  private async run(job: ClaimedJob) {
    const heartbeat = setInterval(() => {
      db.indexJob
        .updateMany({ where: { id: job.id, lockedBy: this.workerId }, data: { lockedAt: new Date() } })
        .catch((err: unknown) => logger.warn({ err, jobId: job.id }, "lease heartbeat failed"));
    }, this.opts.heartbeatMs);
    heartbeat.unref();

    logger.info({ jobId: job.id, attempt: job.attempts, worker: this.workerId }, "job started");
    try {
      await this.handler(job);
      logger.info({ jobId: job.id }, "job completed");
    } catch (err) {
      logger.error({ err, jobId: job.id }, "job failed");
      // The handler normally records its own failure. If it threw before it could (or that
      // write failed), record it here, so the job does not stay active with no worker.
      await db.indexJob
        .updateMany({
          where: { id: job.id, lockedBy: this.workerId, status: { in: ACTIVE } },
          data: { status: "failed", error: "Indexing failed unexpectedly. Please try again." }
        })
        .catch((writeErr: unknown) => logger.error({ err: writeErr, jobId: job.id }, "could not record job failure"));
    } finally {
      clearInterval(heartbeat);
      await db.indexJob
        .updateMany({ where: { id: job.id, lockedBy: this.workerId }, data: { lockedAt: null, lockedBy: null } })
        .catch(() => undefined);
    }
  }
}
