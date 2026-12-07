/** Types of the js-module v1 contract (discord-bot-spec `spec/js-module/v1.md` §3–§4). */

export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };

export interface Job {
  /** Non-empty, at most 512 UTF-8 bytes; deterministic, used for idempotency. */
  id: string;
  /** Non-empty, at most 64 UTF-8 bytes. */
  type: string;
  /** JSON-serializable, never secrets. */
  payload: JsonValue;
}

export interface SqlExecutor {
  execute(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; changes: number }>;
  batch(statements: { sql: string; params?: unknown[] }[]): Promise<void>;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  log(level: LogLevel, message: string, fields?: Record<string, unknown>): void;
}

export interface Ports {
  sql?: SqlExecutor;
  enqueue?(job: Job, opts?: { delaySeconds?: number }): Promise<void>;
  now(): number;
  logger: Logger;
  fetch?: typeof fetch;
  sleep?(ms: number, signal?: AbortSignal): Promise<void>;
}

export interface App {
  fetch(req: Request): Promise<Response>;
  handleJob?(job: Job): Promise<void>;
  handleScheduled?(): Promise<void>;
}

export type CreateApp = (config: unknown, ports: Ports) => App;
