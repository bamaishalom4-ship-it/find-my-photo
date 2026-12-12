import { generateSecureToken } from "@/lib/crypto";
import { logger, reportError } from "@/lib/logger";
import type { JobHandler, JobName, JobPayloadMap, JobQueue } from "./types";

interface QueuedItem {
  jobId: string;
  jobName: JobName;
  payload: unknown;
}

/**
 * In-memory asynchronous JobQueue for local dev and automated tests when Redis is unavailable.
 * Schedules execution out-of-request via setImmediate so HTTP handlers return immediately.
 */
export class InMemoryJobQueue implements JobQueue {
  readonly name = "memory";
  private readonly handlers = new Map<JobName, JobHandler<JobName>>();
  private readonly pending: QueuedItem[] = [];
  private activePromises: Promise<void>[] = [];

  registerHandler<K extends JobName>(jobName: K, handler: JobHandler<K>): void {
    this.handlers.set(jobName, handler as JobHandler<JobName>);
  }

  async enqueue<K extends JobName>(
    jobName: K,
    payload: JobPayloadMap[K],
    options?: { jobId?: string; delayMs?: number }
  ): Promise<{ jobId: string }> {
    const jobId = options?.jobId ?? `mem_${generateSecureToken(8)}`;
    const item: QueuedItem = { jobId, jobName, payload };
    this.pending.push(item);

    const runPromise = new Promise<void>((resolve) => {
      const execute = async () => {
        const handler = this.handlers.get(item.jobName);
        if (!handler) {
          logger.debug("job_queued_without_handler", {
            jobId: item.jobId,
            jobName: item.jobName,
          });
          resolve();
          return;
        }
        try {
          await handler(item.payload as never);
          logger.info("job_completed", { jobId: item.jobId, jobName: item.jobName });
        } catch (err) {
          reportError(err, { jobId: item.jobId, jobName: item.jobName });
        } finally {
          resolve();
        }
      };

      if (options?.delayMs && options.delayMs > 0) {
        setTimeout(() => void execute(), options.delayMs);
      } else {
        setImmediate(() => void execute());
      }
    });

    this.activePromises.push(runPromise);
    return { jobId };
  }

  async drain(): Promise<void> {
    while (this.activePromises.length > 0) {
      const batch = this.activePromises.splice(0, this.activePromises.length);
      await Promise.all(batch);
    }
  }
}
