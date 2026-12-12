import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { getEnv } from "@/config/env";
import { logger, reportError } from "@/lib/logger";
import type { JobHandler, JobName, JobPayloadMap, JobQueue } from "./types";

const QUEUE_NAME = "find-my-photos-jobs";

export class BullMqJobQueue implements JobQueue {
  readonly name = "bullmq";
  private queue: Queue | null = null;
  private worker: Worker | null = null;
  private readonly handlers = new Map<JobName, JobHandler<JobName>>();

  private getConnection(): IORedis {
    return new IORedis(getEnv().REDIS_URL, { maxRetriesPerRequest: null });
  }

  private getQueue(): Queue {
    if (!this.queue) {
      this.queue = new Queue(QUEUE_NAME, {
        connection: this.getConnection(),
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: 500,
          removeOnFail: 1000,
        },
      });
    }
    return this.queue;
  }

  async enqueue<K extends JobName>(
    jobName: K,
    payload: JobPayloadMap[K],
    options?: { jobId?: string; delayMs?: number }
  ): Promise<{ jobId: string }> {
    const job = await this.getQueue().add(jobName, payload, {
      jobId: options?.jobId,
      delay: options?.delayMs,
    });
    return { jobId: String(job.id ?? "") };
  }

  registerHandler<K extends JobName>(jobName: K, handler: JobHandler<K>): void {
    this.handlers.set(jobName, handler as JobHandler<JobName>);
    if (!this.worker) {
      this.worker = new Worker(
        QUEUE_NAME,
        async (job) => {
          const fn = this.handlers.get(job.name as JobName);
          if (!fn) {
            logger.warn("bullmq_missing_handler", { jobName: job.name });
            return;
          }
          await fn(job.data as never);
        },
        { connection: this.getConnection() }
      );
      this.worker.on("failed", (job, err) => {
        reportError(err, { jobName: job?.name, jobId: job?.id });
      });
    }
  }

  async drain(): Promise<void> {
    // BullMQ drains via background worker processes
  }
}
