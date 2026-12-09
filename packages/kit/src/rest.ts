/**
 * Minimal Discord REST client: JSON in, JSON out, errors that a queue can act on.
 * The bot token is only ever placed in the Authorization header, never in an error message.
 */

export const DISCORD_API_BASE = "https://discord.com/api/v10";

export class DiscordHttpError extends Error {
  readonly status: number;
  /**
   * Set for 429 (always) and for 5xx that carry a Retry-After header: js-module v1 §3.2 delayed
   * redelivery reads this property when a job rejects. Absent otherwise, so the failure counts as
   * an ordinary failed delivery and the queue's own attempt limit applies.
   */
  readonly retryAfterSeconds?: number;
  constructor(method: string, route: string, status: number, retryAfterSeconds?: number) {
    super(`Discord ${method} ${route} failed with HTTP ${status}`);
    this.name = "DiscordHttpError";
    this.status = status;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface DiscordRestOptions {
  botToken: string;
  fetch?: typeof fetch;
  /** Upper bound for retryAfterSeconds (use requirements.queue.maxDelaySeconds). */
  maxRetryAfterSeconds?: number;
  userAgent?: string;
}

export interface DiscordRest {
  request<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T>;
}

/** Wait for a 429 that has no usable Retry-After header. */
const DEFAULT_RETRY_AFTER_SECONDS = 5;

/**
 * Retry-After as whole seconds, at least 1; undefined when the header is absent, empty or not a
 * non-negative decimal number (`Number(null)` is 0, so the raw header is checked first).
 */
function retryAfterHeaderSeconds(raw: string | null): number | undefined {
  const text = raw?.trim();
  if (!text || !/^\d+(?:\.\d+)?$/.test(text)) return undefined;
  const seconds = Number(text);
  return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : undefined;
}

/**
 * The path as it may appear in an error message: no interaction or webhook token (the segment after
 * `/webhooks/{id}/` and `/interactions/{id}/`) and no ids, so logs never carry them.
 */
function loggableRoute(path: string): string {
  return path.replace(/^(\/(?:webhooks|interactions)\/[^/?#]+\/)[^/?#]+/i, "$1:token").replace(/\d{5,}/g, ":id");
}

export function createDiscordRest(opts: DiscordRestOptions): DiscordRest {
  const doFetch = opts.fetch ?? fetch;
  const maxRetry = opts.maxRetryAfterSeconds ?? 60;
  return {
    async request<T>(method: string, path: string, body?: unknown): Promise<T> {
      if (!path.startsWith("/")) throw new Error("path must start with /");
      const headers: Record<string, string> = {
        authorization: `Bot ${opts.botToken}`,
        "user-agent": opts.userAgent ?? "DiscordBot (discord-bot-kit, 0.1.0)",
      };
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await doFetch(`${DISCORD_API_BASE}${path}`, {
        method,
        headers,
        redirect: "error",
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (res.ok) {
        if (res.status === 204) return undefined as T;
        return (await res.json()) as T;
      }
      const route = loggableRoute(path);
      await res.body?.cancel();
      if (res.status === 429 || res.status >= 500) {
        // A delayed redelivery is not counted as an attempt (js-module v1 §3.2), so only ask for one
        // when Discord says when to come back: always for 429, for 5xx only with a Retry-After header.
        // A 5xx without it is an ordinary failure, bounded by the queue's attempt limit.
        const wait = retryAfterHeaderSeconds(res.headers.get("retry-after")) ?? (res.status === 429 ? DEFAULT_RETRY_AFTER_SECONDS : undefined);
        if (wait !== undefined) throw new DiscordHttpError(method, route, res.status, Math.min(wait, maxRetry));
      }
      throw new DiscordHttpError(method, route, res.status);
    },
  } as DiscordRest;
}
