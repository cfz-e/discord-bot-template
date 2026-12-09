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
 * Replies to the mentioning message, then records the event id in `gateway_events`, so a job that is
 * delivered again later does nothing (gateway protocol v1 §4 obligation 4).
 *
 * The id is recorded only after Discord accepted the reply: a delivery that dies before that leaves
 * nothing behind, and the redelivery (at-least-once, requirements v1 §5) sends the reply. Recording
 * first would lose the reply for good whenever the process stops between the two steps.
 *
 * What remains is a delivery that dies after the reply but before the id is recorded, and two
 * deliveries running at once. Both send the request again, so it carries a nonce derived from the
 * event with `enforce_nonce`: Discord then returns the message it already created for that nonce
 * instead of posting a second one. Discord only remembers a nonce for a few minutes, so a redelivery
 * later than that can still reply twice; a reply that must never repeat needs its own durable state.
 *
 * A failed request rejects, so the queue retries; Discord 429 errors (and 5xx with a Retry-After
 * header) carry retryAfterSeconds (js-module v1 §3.2).
 */
export async function handleMentionReplyJob(job: Job, ctx: Context): Promise<void> {
  if (!isMentionReplyPayload(job.payload)) {
    ctx.logger.log("warn", "dropping malformed job", { type: job.type });
    return;
  }
  const { eventId, channelId, messageId } = job.payload;
  const seen = await ctx.sql.execute("SELECT 1 AS seen FROM gateway_events WHERE id = ? LIMIT 1", [eventId]);
  if (seen.rows.length > 0) return; // already handled

  const rest = createDiscordRest({ botToken: ctx.config.discord.botToken, fetch: ctx.fetch, maxRetryAfterSeconds: MAX_ENQUEUE_DELAY_SECONDS });
  await rest.request("POST", `/channels/${channelId}/messages`, {
    content: "Hi! You mentioned me.",
    // The event id of a MESSAGE_CREATE is `{app_id}:MESSAGE_CREATE:{message id}` (gateway protocol v1 §3),
    // so the message id names the event within this bot, and at 1–20 digits it fits Discord's limit of
    // 25 characters for a nonce, which the whole event id does not.
    nonce: messageId,
    enforce_nonce: true,
    message_reference: { message_id: messageId, fail_if_not_exists: false },
    allowed_mentions: { parse: [], replied_user: false },
  });
  await ctx.sql.execute("INSERT INTO gateway_events (id, processed_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING", [eventId, ctx.now()]);
}

/** Scheduled run: forget event ids older than the retention period. */
export async function pruneEventIds(ctx: Context): Promise<void> {
  const { changes } = await ctx.sql.execute("DELETE FROM gateway_events WHERE processed_at < ?", [ctx.now() - EVENT_ID_RETENTION_MS]);
  if (changes > 0) ctx.logger.log("info", "pruned gateway event ids", { count: changes });
}
