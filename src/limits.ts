/** Constants the code checks against; src/requirements.ts publishes them unchanged. */

/** Largest delay ever passed to ports.enqueue, and upper bound of retryAfterSeconds. */
export const MAX_ENQUEUE_DELAY_SECONDS = 60;
/** Upper bound of JSON.stringify(job.payload) in UTF-8 bytes. */
export const MAX_JOB_PAYLOAD_BYTES = 4096;
/** One job delivery needs at most this long. */
export const MIN_JOB_MINUTES = 1;
/** Deliveries a failing job needs before giving up is acceptable. */
export const MIN_JOB_ATTEMPTS = 3;
/** Hourly, at minute 17: prune old Gateway event ids. */
export const SCHEDULE_CRON = "17 * * * *";
/** Gateway protocol v1 §4.4 asks for at least 24 hours; keep 48. */
export const EVENT_ID_RETENTION_MS = 48 * 60 * 60 * 1000;
/** Name of the Gateway filter rule for mentions: the forwarder sends it as `reason` (gateway filter rules v1 §1). */
export const MENTION_RULE = "mention";
