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
  /** Optional (§4.4): a runtime may offer it; the bot must work without it and treat the HTML as untrusted. */
  renderPage?(url: string, opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<RenderedPage>;
}

/** Result of `ports.renderPage` (§4.4). */
export interface RenderedPage {
  /** Final URL of the main document, after redirects. */
  url: string;
  /** HTTP status of the main document, when the runtime knows it. */
  status?: number;
  /** Serialized HTML of the document after its scripts ran. */
  html: string;
}

/** Optional second argument of `fetch` (§3.2, §3.3). A runtime may leave it out, or pass it without `waitUntil`. */
export interface RequestContext {
  /** Keeps `promise` running after the response is sent. The work can be lost at any moment: make it durable first. */
  waitUntil?(promise: Promise<unknown>): void;
}

export interface App {
  fetch(req: Request, ctx?: RequestContext): Promise<Response>;
  handleJob?(job: Job): Promise<void>;
  handleScheduled?(): Promise<void>;
}

export type CreateApp = (config: unknown, ports: Ports) => App;
