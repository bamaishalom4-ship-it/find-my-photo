export type JobName =
  | "photo.process"
  | "photo.index_faces"
  | "download.build_zip"
  | "privacy.delete_guest"
  | "privacy.purge_event_faces"
  | "payment.reconcile";

export interface JobPayloadMap {
  "photo.process": { eventId: string; photoId: string };
  "photo.index_faces": { eventId: string; photoId: string };
  "download.build_zip": { eventId: string; guestSessionId: string; photoIds: string[] };
  "privacy.delete_guest": { guestSessionId: string; actor: string };
  "privacy.purge_event_faces": { eventId: string; actor: string };
  "payment.reconcile": { olderThanMinutes: number };
}

export type JobHandler<K extends JobName> = (payload: JobPayloadMap[K]) => Promise<void>;

export interface JobQueue {
  readonly name: string;
  enqueue<K extends JobName>(
    jobName: K,
    payload: JobPayloadMap[K],
    options?: { jobId?: string; delayMs?: number }
  ): Promise<{ jobId: string }>;
  registerHandler<K extends JobName>(jobName: K, handler: JobHandler<K>): void;
  drain(): Promise<void>;
}
