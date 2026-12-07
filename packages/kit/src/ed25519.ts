import { hexToBytes } from "./hex.js";

/**
 * Ed25519 verification shared by Discord Interactions and gateway protocol v1: the signed message is
 * UTF-8(timestamp) followed by the raw body bytes; signature and public key are lowercase hex.
 */

export const DEFAULT_TOLERANCE_SEC = 300;
const TIMESTAMP_RE = /^\d{1,12}$/;

export type SignatureCheck = "ok" | "invalid_signature" | "timestamp_out_of_window";

export interface VerifyEd25519Options {
  publicKeysHex: readonly string[];
  timestamp: string | null;
  signatureHex: string | null;
  /** The body exactly as received. Never decode and re-encode it before verifying. */
  rawBody: Uint8Array;
  /** Current time (unix seconds). When given, |now - timestamp| must be <= toleranceSec. */
  nowSec?: number;
  toleranceSec?: number;
}

// Small-order points (and non-canonical encodings) used as public keys let anyone forge signatures in
// some Ed25519 implementations. Same list as libsodium's ge25519_has_small_order(); the top bit (sign of x)
// is ignored when comparing.
const SMALL_ORDER_HEX = [
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
];
const SMALL_ORDER = SMALL_ORDER_HEX.map((h) => hexToBytes(h)!);

/** True for keys that must never be trusted: wrong length, small order, or y >= p (non-canonical). */
export function isWeakEd25519PublicKey(key: Uint8Array): boolean {
  if (key.length !== 32) return true;
  const top = key[31]! & 0x7f;
  if (top === 0x7f && key.subarray(1, 31).every((b) => b === 0xff) && key[0]! >= 0xed) return true;
  return SMALL_ORDER.some((bad) => top === bad[31] && key.subarray(0, 31).every((b, i) => b === bad[i]));
}

/** Lowercase hex, 32 bytes, and not a weak key. */
export function isUsableEd25519PublicKeyHex(hex: string): boolean {
  const bytes = hexToBytes(hex);
  return bytes !== null && !isWeakEd25519PublicKey(bytes);
}

const keyCache = new Map<string, Promise<CryptoKey | null>>();

function importPublicKey(hex: string): Promise<CryptoKey | null> {
  let cached = keyCache.get(hex);
  if (!cached) {
    const bytes = hexToBytes(hex);
    cached =
      bytes && !isWeakEd25519PublicKey(bytes)
        ? crypto.subtle.importKey("raw", bytes, { name: "Ed25519" }, false, ["verify"]).catch(() => null)
        : Promise.resolve(null);
    keyCache.set(hex, cached);
  }
  return cached;
}

export async function verifyEd25519(opts: VerifyEd25519Options): Promise<SignatureCheck> {
  const { timestamp, signatureHex, rawBody, publicKeysHex } = opts;
  if (!timestamp || !signatureHex || publicKeysHex.length === 0) return "invalid_signature";
  if (!TIMESTAMP_RE.test(timestamp)) return "invalid_signature";

  if (opts.nowSec !== undefined || opts.toleranceSec !== undefined) {
    // NaN, Infinity or a non-positive tolerance would disable the window check: reject everything.
    const tolerance = opts.toleranceSec ?? DEFAULT_TOLERANCE_SEC;
    const now = opts.nowSec;
    if (now === undefined || !Number.isFinite(now) || !Number.isFinite(tolerance) || tolerance <= 0) {
      return "timestamp_out_of_window";
    }
    if (Math.abs(now - Number(timestamp)) > tolerance) return "timestamp_out_of_window";
  }

  const signature = hexToBytes(signatureHex);
  if (!signature || signature.length !== 64) return "invalid_signature";

  const head = new TextEncoder().encode(timestamp);
  const message = new Uint8Array(head.length + rawBody.length);
  message.set(head, 0);
  message.set(rawBody, head.length);

  for (const keyHex of publicKeysHex) {
    const key = await importPublicKey(keyHex);
    if (!key) continue;
    try {
      if (await crypto.subtle.verify({ name: "Ed25519" }, key, signature, message)) return "ok";
    } catch {
      // try the next key
    }
  }
  return "invalid_signature";
}
