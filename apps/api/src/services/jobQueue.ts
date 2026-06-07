import { logger } from "../logger.js";

type JobHandler<T> = (payload: T) => Promise<void>;

interface QueueJob<T> {
  id: string;
  payload: T;
}

export class BackgroundJobQueue<T> {
  private jobs: QueueJob<T>[] = [];
  private running = false;

  constructor(private readonly name: string, private readonly handler: JobHandler<T>) {}

  enqueue(id: string, payload: T) {
    this.jobs.push({ id, payload });
    logger.info({ queue: this.name, jobId: id }, "job queued");
    void this.drain();
  }

  private async drain() {
    if (this.running) return;
    this.running = true;

    while (this.jobs.length > 0) {
      const job = this.jobs.shift()!;
      try {
        logger.info({ queue: this.name, jobId: job.id }, "job started");
        await this.handler(job.payload);
        logger.info({ queue: this.name, jobId: job.id }, "job completed");
      } catch (error) {
        logger.error({ queue: this.name, jobId: job.id, error }, "job failed");
      }
    }

    this.running = false;
  }
}

