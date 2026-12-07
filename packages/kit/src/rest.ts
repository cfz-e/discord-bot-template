/**
 * Minimal Discord REST client: JSON in, JSON out, errors that a queue can act on.
 * The bot token is only ever placed in the Authorization header, never in an error message.
 */

export const DISCORD_API_BASE = "https://discord.com/api/v10";

export class DiscordHttpError extends Error {
  readonly status: number;
  /** Set for 429 and 5xx: js-module v1 §3.2 delayed redelivery reads this property when a job rejects. */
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
      // Route without ids, so logs never carry message or channel ids.
      const route = path.replace(/\d{5,}/g, ":id");
      await res.body?.cancel();
      if (res.status === 429 || res.status >= 500) {
        const header = Number(res.headers.get("retry-after"));
        const wait = Number.isFinite(header) && header >= 0 ? Math.ceil(header) : 5;
        throw new DiscordHttpError(method, route, res.status, Math.min(wait, maxRetry));
      }
      throw new DiscordHttpError(method, route, res.status);
    },
  } as DiscordRest;
}
