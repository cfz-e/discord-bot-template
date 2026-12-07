import { verifyEd25519 } from "./ed25519.js";
import { json, parseJsonBytes, readBody } from "./http.js";

/** Discord interaction types (https://discord.com/developers/docs/interactions/receiving-and-responding). */
export const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
  APPLICATION_COMMAND_AUTOCOMPLETE: 4,
  MODAL_SUBMIT: 5,
} as const;

export const InteractionResponseType = {
  PONG: 1,
  CHANNEL_MESSAGE_WITH_SOURCE: 4,
  DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE: 5,
  DEFERRED_UPDATE_MESSAGE: 6,
  UPDATE_MESSAGE: 7,
  APPLICATION_COMMAND_AUTOCOMPLETE_RESULT: 8,
  MODAL: 9,
} as const;

export const MessageFlags = { EPHEMERAL: 1 << 6 } as const;

export interface DiscordUser {
  id: string;
  username?: string;
  bot?: boolean;
}

/** The fields of an interaction this kit relies on; everything else is passed through untyped. */
export interface Interaction {
  id: string;
  application_id: string;
  type: number;
  token: string;
  data?: { id?: string; name?: string; type?: number; options?: unknown[]; [k: string]: unknown };
  guild_id?: string;
  channel_id?: string;
  member?: { user?: DiscordUser; [k: string]: unknown };
  user?: DiscordUser;
  [k: string]: unknown;
}

/** Discord limits interaction payloads well below this; anything larger is not from Discord. */
const MAX_INTERACTION_BYTES = 1024 * 1024;

export type InteractionVerifyFailure = "too_large" | "invalid_signature" | "timestamp_out_of_window" | "invalid_encoding" | "invalid_json" | "invalid_shape";

export type InteractionVerifyResult =
  | { ok: true; interaction: Interaction }
  | { ok: false; reason: InteractionVerifyFailure; status: 400 | 401 | 413 };

export interface VerifyInteractionOptions {
  /** The application's Interactions public key (verify_key), lowercase hex. */
  publicKeyHex: string;
  /** Current unix seconds. When set, requests signed more than `toleranceSec` away are rejected (replay protection). */
  nowSec?: number;
  toleranceSec?: number;
}

/**
 * Verifies a request from Discord's Interactions endpoint (headers `X-Signature-Ed25519` and
 * `X-Signature-Timestamp`) over the raw body bytes, then parses it. Answer failures with `status`
 * (Discord expects 401 for a bad signature).
 */
export async function verifyInteractionRequest(req: Request, opts: VerifyInteractionOptions): Promise<InteractionVerifyResult> {
  const body = await readBody(req, MAX_INTERACTION_BYTES);
  if (!body) return { ok: false, reason: "too_large", status: 413 };
  const check = await verifyEd25519({
    publicKeysHex: [opts.publicKeyHex],
    timestamp: req.headers.get("x-signature-timestamp"),
    signatureHex: req.headers.get("x-signature-ed25519"),
    rawBody: body,
    ...(opts.nowSec !== undefined ? { nowSec: opts.nowSec } : {}),
    ...(opts.toleranceSec !== undefined ? { toleranceSec: opts.toleranceSec } : {}),
  });
  if (check !== "ok") return { ok: false, reason: check, status: 401 };
  const parsed = parseJsonBytes(body);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, status: 400 };
  const v = parsed.value as Partial<Interaction> | null;
  if (
    typeof v !== "object" || v === null || Array.isArray(v) ||
    typeof v.type !== "number" || typeof v.id !== "string" || typeof v.application_id !== "string" || typeof v.token !== "string"
  ) {
    return { ok: false, reason: "invalid_shape", status: 400 };
  }
  return { ok: true, interaction: v as Interaction };
}

/** The user who triggered the interaction (member.user in guilds, user in DMs). */
export function interactionUser(i: Interaction): DiscordUser | undefined {
  return i.member?.user ?? i.user;
}

export interface AllowedMentions {
  parse?: ("users" | "roles" | "everyone")[];
  users?: string[];
  roles?: string[];
  replied_user?: boolean;
}

export interface MessageData {
  content?: string;
  flags?: number;
  allowed_mentions?: AllowedMentions;
  embeds?: unknown[];
  components?: unknown[];
}

/** No pings unless the caller opts in. */
const NO_MENTIONS: AllowedMentions = { parse: [] };

/** Answer to a PING interaction. */
export function pong(): Response {
  return json({ type: InteractionResponseType.PONG });
}

/** Immediate message response (type 4). Mentions are disabled unless `allowed_mentions` is given. */
export function reply(content: string, opts: { ephemeral?: boolean; data?: Omit<MessageData, "content"> } = {}): Response {
  const flags = (opts.data?.flags ?? 0) | (opts.ephemeral ? MessageFlags.EPHEMERAL : 0);
  return json({
    type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { allowed_mentions: NO_MENTIONS, ...opts.data, content, ...(flags ? { flags } : {}) },
  });
}

/** Deferred response (type 5): Discord shows "thinking…"; finish later with a follow-up from a job. */
export function deferReply(opts: { ephemeral?: boolean } = {}): Response {
  return json({
    type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
    ...(opts.ephemeral ? { data: { flags: MessageFlags.EPHEMERAL } } : {}),
  });
}
