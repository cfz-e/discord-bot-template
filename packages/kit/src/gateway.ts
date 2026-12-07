import { DEFAULT_TOLERANCE_SEC, verifyEd25519 } from "./ed25519.js";
import { sha256Hex } from "./hex.js";
import { parseJsonBytes, readBody } from "./http.js";

/**
 * Bot side of gateway protocol v1 (discord-bot-spec `spec/gateway-protocol/v1.md`): verifies a
 * `POST /gateway-events` request (§4 checks 1–3) and derives deterministic event ids (§3).
 * Deduplication (§4.4) and "2xx first, then process" (§4.5) are up to the bot.
 */

export const GATEWAY_PROTOCOL_VERSION = 1;
export const GATEWAY_EVENT_TYPES = ["MESSAGE_CREATE", "MESSAGE_UPDATE", "MESSAGE_DELETE", "MESSAGE_DELETE_BULK", "THREAD_DELETE"] as const;
export const GATEWAY_REASONS = ["mention", "reply", "thread", "dm"] as const;

export type GatewayEventType = (typeof GATEWAY_EVENT_TYPES)[number];
export type GatewayReason = (typeof GATEWAY_REASONS)[number];

export interface GatewayEnvelope {
  v: 1;
  id: string;
  app_id: string;
  type: string;
  reason: string;
  seq?: number | null;
  received_at: string;
  data: Record<string, unknown>;
}

export type GatewayVerifyFailure =
  | "too_large"
  | "invalid_signature"
  | "timestamp_out_of_window"
  | "invalid_encoding"
  | "invalid_json"
  | "invalid_shape"
  | "unsupported_version"
  | "wrong_app"
  | "event_id_invalid";

export type GatewayVerifyResult =
  | { ok: true; envelope: GatewayEnvelope; /** false: unknown type, answer 2xx and ignore (§4.6) */ known: boolean }
  | { ok: false; reason: GatewayVerifyFailure; /** 4xx = permanent, the forwarder does not retry (§5) */ status: 400 | 401 | 403 | 413 };

export interface VerifyGatewayOptions {
  /** Signer public keys (config field marked x-platform-filled: gateway.public_keys). */
  publicKeysHex: readonly string[];
  /** The bot's own application id: events for other bots are rejected (§4.2). */
  expectedAppId: string;
  nowSec: number;
  toleranceSec?: number;
}

const MAX_GATEWAY_BODY_BYTES = 4 * 1024 * 1024;
const APP_ID_RE = /^\d{1,20}$/;
const isKnownType = (t: string): t is GatewayEventType => (GATEWAY_EVENT_TYPES as readonly string[]).includes(t);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Verifies a gateway protocol v1 request. Only envelopes that passed every check are returned. */
export async function verifyGatewayRequest(req: Request, opts: VerifyGatewayOptions): Promise<GatewayVerifyResult> {
  const body = await readBody(req, MAX_GATEWAY_BODY_BYTES);
  if (!body) return { ok: false, reason: "too_large", status: 413 };
  return verifyGatewayBody(body, {
    ...opts,
    timestamp: req.headers.get("x-gateway-timestamp"),
    signatureHex: req.headers.get("x-gateway-signature-ed25519"),
  });
}

/** Same as {@link verifyGatewayRequest} for a body already read as raw bytes. */
export async function verifyGatewayBody(
  rawBody: Uint8Array,
  opts: VerifyGatewayOptions & { timestamp: string | null; signatureHex: string | null },
): Promise<GatewayVerifyResult> {
  const check = await verifyEd25519({
    publicKeysHex: opts.publicKeysHex,
    timestamp: opts.timestamp,
    signatureHex: opts.signatureHex,
    rawBody,
    nowSec: opts.nowSec,
    toleranceSec: opts.toleranceSec ?? DEFAULT_TOLERANCE_SEC,
  });
  if (check !== "ok") return { ok: false, reason: check, status: 401 };

  const parsed = parseJsonBytes(rawBody);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, status: 400 };
  const env = parsed.value;
  if (!isObject(env)) return { ok: false, reason: "invalid_shape", status: 400 };
  if (env.v !== GATEWAY_PROTOCOL_VERSION) return { ok: false, reason: "unsupported_version", status: 400 };
  if (
    typeof env.id !== "string" || env.id.length < 1 || env.id.length > 256 ||
    typeof env.app_id !== "string" || !APP_ID_RE.test(env.app_id) ||
    typeof env.type !== "string" || typeof env.reason !== "string" ||
    typeof env.received_at !== "string" || !isObject(env.data) ||
    !(env.seq === undefined || env.seq === null || typeof env.seq === "number")
  ) {
    return { ok: false, reason: "invalid_shape", status: 400 };
  }
  const envelope = env as unknown as GatewayEnvelope;
  if (envelope.app_id !== opts.expectedAppId) return { ok: false, reason: "wrong_app", status: 403 };
  if (!isKnownType(envelope.type)) return { ok: true, envelope, known: false };

  const expected = await deriveGatewayEventId(envelope);
  if (expected === null || expected !== envelope.id) return { ok: false, reason: "event_id_invalid", status: 400 };
  return { ok: true, envelope, known: true };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

function compareSnowflakes(a: string, b: string): number {
  return a.length !== b.length ? a.length - b.length : a < b ? -1 : a > b ? 1 : 0;
}

/** Deterministic event id (§3); null when the data lacks the fields the rule needs. */
export async function deriveGatewayEventId(env: Pick<GatewayEnvelope, "app_id" | "type" | "data">): Promise<string | null> {
  const { app_id, type, data } = env;
  switch (type) {
    case "MESSAGE_CREATE":
    case "MESSAGE_DELETE":
    case "THREAD_DELETE": {
      const id = str(data.id);
      return id && `${app_id}:${type}:${id}`;
    }
    case "MESSAGE_UPDATE": {
      const id = str(data.id);
      const edited = str(data.edited_timestamp);
      return id && edited && `${app_id}:${type}:${id}:${edited}`;
    }
    case "MESSAGE_DELETE_BULK": {
      const channel = str(data.channel_id);
      const ids = data.ids;
      if (!channel || !Array.isArray(ids) || !ids.every((i): i is string => typeof i === "string" && /^\d{1,20}$/.test(i))) return null;
      const joined = [...ids].sort(compareSnowflakes).join(",");
      return `${app_id}:${type}:${channel}:${await sha256Hex(joined)}`;
    }
    default:
      return null;
  }
}
