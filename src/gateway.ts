import { createDiscordRest, textResponse, verifyGatewayRequest, type Job, type JsonValue } from "discord-bot-kit";
import type { Context } from "./context.js";
import { EVENT_ID_RETENTION_MS, MAX_ENQUEUE_DELAY_SECONDS, MAX_JOB_PAYLOAD_BYTES, MENTION_RULE } from "./limits.js";

export const MENTION_REPLY_JOB = "mention-reply";

interface MentionReplyPayload {
  eventId: string;
  channelId: string;
  messageId: string;
  [k: string]: JsonValue;
}

/**
 * POST /gateway-events (gateway protocol v1). Verifies the request, then hands the work to the queue
 * and answers at once: the forwarder waits at most 10 seconds (§4.5).
 */
export async function handleGatewayRequest(req: Request, ctx: Context): Promise<Response> {
  const gw = ctx.config.gateway;
  if (!gw || !ctx.enqueue) return textResponse(404, "not found");
  const verified = await verifyGatewayRequest(req, {
    publicKeysHex: gw.publicKeys,
    expectedAppId: ctx.config.discord.applicationId,
    nowSec: Math.floor(ctx.now() / 1000),
    toleranceSec: gw.toleranceSec,
  });
  if (!verified.ok) {
    ctx.logger.log("warn", "gateway event rejected", { reason: verified.reason });
    return textResponse(verified.status, "invalid request");
  }
  const { envelope, known } = verified;
  if (!known || envelope.type !== "MESSAGE_CREATE" || envelope.reason !== MENTION_RULE) return new Response(null, { status: 204 });

  const data = envelope.data as { id?: unknown; channel_id?: unknown; author?: { bot?: unknown } };
  // Second safeguard on top of the forwarder: never answer bots (§4.7).
  if (data.author?.bot === true || typeof data.id !== "string" || typeof data.channel_id !== "string") {
    return new Response(null, { status: 204 });
  }
  const payload: MentionReplyPayload = { eventId: envelope.id, channelId: data.channel_id, messageId: data.id };
  const job: Job = { id: envelope.id, type: MENTION_REPLY_JOB, payload };
  if (new TextEncoder().encode(JSON.stringify(job.payload)).length > MAX_JOB_PAYLOAD_BYTES) return new Response(null, { status: 204 });
  try {
    await ctx.enqueue(job);
  } catch (err) {
    ctx.logger.log("error", "enqueue failed", { error: String(err) });
    return textResponse(503, "try again later"); // transient: the forwarder retries
  }
  return new Response(null, { status: 202 });
}

function isMentionReplyPayload(p: JsonValue): p is MentionReplyPayload {
  if (typeof p !== "object" || p === null || Array.isArray(p)) return false;
  return typeof p.eventId === "string" && typeof p.channelId === "string" && /^\d{1,20}$/.test(p.channelId) &&
    typeof p.messageId === "string" && /^\d{1,20}$/.test(p.messageId);
}

/**
 * Replies to the mentioning message. Event ids are claimed in `gateway_events` first, so a job that is
 * delivered twice replies once (§4.4). On failure the claim is released and the error rethrown, so the
 * queue retries; Discord 429/5xx errors carry retryAfterSeconds (js-module v1 §3.2).
 */
export async function handleMentionReplyJob(job: Job, ctx: Context): Promise<void> {
  if (!isMentionReplyPayload(job.payload)) {
    ctx.logger.log("warn", "dropping malformed job", { type: job.type });
    return;
  }
  const { eventId, channelId, messageId } = job.payload;
  const claim = await ctx.sql.execute("INSERT INTO gateway_events (id, processed_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING", [eventId, ctx.now()]);
  if (claim.changes === 0) return; // already handled

  const rest = createDiscordRest({ botToken: ctx.config.discord.botToken, fetch: ctx.fetch, maxRetryAfterSeconds: MAX_ENQUEUE_DELAY_SECONDS });
  try {
    await rest.request("POST", `/channels/${channelId}/messages`, {
      content: "Hi! You mentioned me.",
      message_reference: { message_id: messageId, fail_if_not_exists: false },
      allowed_mentions: { parse: [], replied_user: false },
    });
  } catch (err) {
    await ctx.sql.execute("DELETE FROM gateway_events WHERE id = ?", [eventId]).catch(() => undefined);
    throw err;
  }
}

/** Scheduled run: forget event ids older than the retention period. */
export async function pruneEventIds(ctx: Context): Promise<void> {
  const { changes } = await ctx.sql.execute("DELETE FROM gateway_events WHERE processed_at < ?", [ctx.now() - EVENT_ID_RETENTION_MS]);
  if (changes > 0) ctx.logger.log("info", "pruned gateway event ids", { count: changes });
}
