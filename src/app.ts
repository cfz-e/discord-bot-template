import { textResponse, type App, type Job, type Ports } from "discord-bot-kit";
import { parseConfig } from "./config.js";
import type { Context } from "./context.js";
import { FEATURES, type Features } from "./features.js";
import { MENTION_REPLY_JOB, handleGatewayRequest, handleMentionReplyJob, pruneEventIds } from "./gateway.js";
import { handleInteractionRequest } from "./interactions.js";
import { routes } from "./routes.js";

/**
 * js-module v1 entry point. Synchronous, no I/O: validates the configuration (throws ConfigError, which
 * names fields but never values) and returns the entry points the runtime calls.
 */
export function createApp(rawConfig: unknown, ports: Ports, features: Features = FEATURES): App {
  const config = parseConfig(rawConfig, features);
  if (!ports.sql) throw new Error("ports.sql is required");
  if (features.gateway && !ports.enqueue) throw new Error("ports.enqueue is required");

  const ctx: Context = {
    config,
    sql: ports.sql,
    enqueue: ports.enqueue,
    now: () => ports.now(),
    logger: ports.logger,
    fetch: ports.fetch ?? ((input, init) => fetch(input, init)),
  };
  const table = routes(features);

  return {
    async fetch(req: Request): Promise<Response> {
      const { pathname } = new URL(req.url);
      const route = table.find((r) => r.path === pathname);
      if (!route) return textResponse(404, "not found");
      if (!(route.methods as string[]).includes(req.method)) return textResponse(405, "method not allowed", { allow: route.methods.join(", ") });
      switch (route.role) {
        case "discord-interactions":
          return handleInteractionRequest(req, ctx);
        case "gateway-events":
          return handleGatewayRequest(req, ctx);
        default:
          return textResponse(404, "not found");
      }
    },

    async handleJob(job: Job): Promise<void> {
      switch (job.type) {
        case MENTION_REPLY_JOB:
          return handleMentionReplyJob(job, ctx);
        default:
          // Acknowledge unknown jobs (for example from a newer release during a rollback) instead of retrying forever.
          ctx.logger.log("warn", "unknown job type", { type: job.type });
      }
    },

    async handleScheduled(): Promise<void> {
      if (features.gateway) await pruneEventIds(ctx);
    },
  };
}
