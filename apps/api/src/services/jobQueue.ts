import { logger } from "../logger.js";

type JobHandler<T> = (payload: T) => Promise<void>;

interface QueueJob<T> {
  id: string;
  payload: T;
}

export class BackgroundJobQueue<T> {
  private jobs: QueueJob<T>[] = [];
  private workers = 0;

  constructor(
    private readonly name: string,
    private readonly handler: JobHandler<T>,
    private readonly concurrency = 1
  ) {}

  get pending() {
    return this.jobs.length;
  }

  enqueue(id: string, payload: T) {
    this.jobs.push({ id, payload });
    logger.info({ queue: this.name, jobId: id, pending: this.jobs.length }, "job queued");
    if (this.workers < this.concurrency) void this.drain();
  }

  private async drain() {
    this.workers++;

    while (this.jobs.length > 0) {
      const job = this.jobs.shift()!;
      try {
        logger.info({ queue: this.name, jobId: job.id }, "job started");
        await this.handler(job.payload);
        logger.info({ queue: this.name, jobId: job.id }, "job completed");
      } catch (error) {
        logger.error({ queue: this.name, jobId: job.id, err: error }, "job failed");
      }
    }

    this.workers--;
  }
}

