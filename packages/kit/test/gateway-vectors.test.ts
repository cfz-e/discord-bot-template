import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GATEWAY_SESSION_EVENT_TYPES,
  bytesToHex,
  checkGatewayEventId,
  deriveGatewayEventId,
  sha256Hex,
  verifyEd25519,
  verifyGatewayBody,
  type GatewayEnvelope,
} from "../src/index.js";

// Conformance vectors of gateway protocol v1, copied from discord-bot-spec (see fixtures/SOURCE.md).
// The key pair in the file is published and TEST ONLY.
const vectors = JSON.parse(readFileSync(new URL("./fixtures/gateway-protocol-v1.json", import.meta.url), "utf8")) as {
  tolerance_sec: number;
  now_sec: number;
  test_keys: { private_key_pkcs8_base64: string; public_key_hex: string; wrong_public_key_hex: string };
  vectors: {
    name: string;
    type: string;
    /** Only for the session-based types: the forwarder's READY session_id, an input of the forwarder. */
    session_id?: string;
    envelope: GatewayEnvelope;
    body: string;
    timestamp: string;
    signature: string;
    expected_event_id: string;
  }[];
  verify_cases: { name: string; public_keys: string[]; timestamp: string; signature: string; body: string; now_sec: number; expected: boolean }[];
};
const utf8 = (s: string) => new TextEncoder().encode(s);
const isSessionType = (t: string) => (GATEWAY_SESSION_EVENT_TYPES as readonly string[]).includes(t);

/** Signs with the spec's published TEST ONLY key, to build bodies the vectors do not contain. */
async function signWithTestKey(timestamp: string, body: string): Promise<string> {
  const der = Uint8Array.from(atob(vectors.test_keys.private_key_pkcs8_base64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, utf8(timestamp + body))));
}

describe("gateway protocol v1 vectors", () => {
  for (const v of vectors.vectors) {
    it(`${v.name}: verifies, parses and derives the event id`, async () => {
      const result = await verifyGatewayBody(utf8(v.body), {
        publicKeysHex: [vectors.test_keys.public_key_hex],
        expectedAppId: v.envelope.app_id,
        nowSec: vectors.now_sec,
        toleranceSec: vectors.tolerance_sec,
        timestamp: v.timestamp,
        signatureHex: v.signature,
      });
      expect(result).toEqual({ ok: true, envelope: v.envelope, known: true });
      expect(await checkGatewayEventId(v.envelope)).toBe(true);
      if (isSessionType(v.type)) {
        // The bot cannot recompute these ids (§3); here we check the forwarder's derivation from session_id.
        expect(await deriveGatewayEventId(v.envelope)).toBeNull();
        const session = (await sha256Hex(v.session_id!)).slice(0, 16);
        expect(`${v.envelope.app_id}:${v.type}:${session}:${v.envelope.seq}`).toBe(v.expected_event_id);
      } else {
        expect(v.session_id).toBeUndefined();
        expect(await deriveGatewayEventId(v.envelope)).toBe(v.expected_event_id);
      }
    });

    it(`${v.name}: fails with the wrong key and for another app`, async () => {
      const base = { nowSec: vectors.now_sec, timestamp: v.timestamp, signatureHex: v.signature };
      const wrongKey = await verifyGatewayBody(utf8(v.body), { ...base, publicKeysHex: [vectors.test_keys.wrong_public_key_hex], expectedAppId: v.envelope.app_id });
      expect(wrongKey).toEqual({ ok: false, reason: "invalid_signature", status: 401 });
      const otherApp = await verifyGatewayBody(utf8(v.body), { ...base, publicKeysHex: [vectors.test_keys.public_key_hex], expectedAppId: "1" });
      expect(otherApp).toEqual({ ok: false, reason: "wrong_app", status: 403 });
    });
  }

  for (const c of vectors.verify_cases) {
    it(`verify case ${c.name} → ${c.expected}`, async () => {
      const check = await verifyEd25519({
        publicKeysHex: c.public_keys,
        timestamp: c.timestamp,
        signatureHex: c.signature,
        rawBody: utf8(c.body),
        nowSec: c.now_sec,
        toleranceSec: vectors.tolerance_sec,
      });
      expect(check === "ok").toBe(c.expected);
    });
  }

  it("the vectors cover every session-based type, and add, remove, add again get different ids", () => {
    const types = new Set(vectors.vectors.filter((v) => isSessionType(v.type)).map((v) => v.type));
    expect([...types].sort()).toEqual([...GATEWAY_SESSION_EVENT_TYPES].sort());
    const reactionIds = vectors.vectors.filter((v) => v.type.startsWith("MESSAGE_REACTION_")).map((v) => v.expected_event_id);
    expect(reactionIds.length).toBeGreaterThanOrEqual(3);
    expect(new Set(reactionIds).size).toBe(reactionIds.length);
  });

  describe("session-based ids: only the form is checked (§3, §4 obligation 3)", () => {
    const base = vectors.vectors.find((v) => v.type === "MESSAGE_REACTION_ADD")!;
    const [app, type, session, seq] = base.envelope.id.split(":") as [string, string, string, string];
    const variants: [string, { id?: string; seq?: number | null | undefined }][] = [
      ["upper-case hex", { id: `${app}:${type}:${session.toUpperCase()}:${seq}` }],
      ["15 characters", { id: `${app}:${type}:${session.slice(1)}:${seq}` }],
      ["17 characters", { id: `${app}:${type}:${session}0:${seq}` }],
      ["not hex", { id: `${app}:${type}:${session.slice(1)}g:${seq}` }],
      ["seq differs from the envelope", { id: `${app}:${type}:${session}:${Number(seq) + 1}` }],
      ["seq with a leading zero", { id: `${app}:${type}:${session}:0${seq}` }],
      ["seq missing in the id", { id: `${app}:${type}:${session}` }],
      ["type differs from the envelope", { id: `${app}:MESSAGE_REACTION_REMOVE:${session}:${seq}` }],
      ["app_id differs from the envelope", { id: `1${app}:${type}:${session}:${seq}` }],
      ["seq is null", { seq: null }],
      ["seq is absent", { seq: undefined }],
      ["seq is not an integer", { seq: Number(seq) + 0.5 }],
      ["seq is negative", { seq: -Number(seq), id: `${app}:${type}:${session}:-${seq}` }],
    ];

    it("accepts the vector, a different session and another seq that matches the envelope", async () => {
      expect(await checkGatewayEventId(base.envelope)).toBe(true);
      expect(await checkGatewayEventId({ ...base.envelope, id: `${app}:${type}:0123456789abcdef:${seq}` })).toBe(true);
      expect(await checkGatewayEventId({ ...base.envelope, id: `${app}:${type}:${session}:0`, seq: 0 })).toBe(true);
    });

    for (const [why, change] of variants) {
      it(`rejects: ${why}`, async () => {
        const envelope = { ...base.envelope, ...change } as GatewayEnvelope; // may break the type on purpose (seq absent)
        expect(await checkGatewayEventId(envelope)).toBe(false);
        // The same envelope, correctly signed, fails verification with event_id_invalid.
        const body = JSON.stringify(envelope);
        const result = await verifyGatewayBody(utf8(body), {
          publicKeysHex: [vectors.test_keys.public_key_hex],
          expectedAppId: base.envelope.app_id,
          nowSec: vectors.now_sec,
          toleranceSec: vectors.tolerance_sec,
          timestamp: base.timestamp,
          signatureHex: await signWithTestKey(base.timestamp, body),
        });
        expect(result).toEqual({ ok: false, reason: "event_id_invalid", status: 400 });
      });
    }

    it("a re-signed copy of the vector still verifies (the signing helper is sound)", async () => {
      const result = await verifyGatewayBody(utf8(base.body), {
        publicKeysHex: [vectors.test_keys.public_key_hex],
        expectedAppId: base.envelope.app_id,
        nowSec: vectors.now_sec,
        toleranceSec: vectors.tolerance_sec,
        timestamp: base.timestamp,
        signatureHex: await signWithTestKey(base.timestamp, base.body),
      });
      expect(result).toEqual({ ok: true, envelope: base.envelope, known: true });
    });
  });

  it("a session-shaped id is not accepted for a content-based type", async () => {
    const v = vectors.vectors.find((x) => x.type === "MESSAGE_CREATE")!;
    expect(await checkGatewayEventId({ ...v.envelope, id: `${v.envelope.app_id}:MESSAGE_CREATE:0123456789abcdef:${v.envelope.seq ?? 1}` })).toBe(false);
  });

  it("unknown types are left to the caller (§4.6): no id rule applies", async () => {
    const v = vectors.vectors[0]!;
    expect(await checkGatewayEventId({ ...v.envelope, type: "PRESENCE_UPDATE" })).toBe(false);
    const body = JSON.stringify({ ...v.envelope, type: "PRESENCE_UPDATE" });
    const result = await verifyGatewayBody(utf8(body), {
      publicKeysHex: [vectors.test_keys.public_key_hex],
      expectedAppId: v.envelope.app_id,
      nowSec: vectors.now_sec,
      toleranceSec: vectors.tolerance_sec,
      timestamp: v.timestamp,
      signatureHex: await signWithTestKey(v.timestamp, body),
    });
    expect(result).toMatchObject({ ok: true, known: false });
  });

  it("a misconfigured tolerance rejects everything", async () => {
    const v = vectors.vectors[0]!;
    for (const toleranceSec of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
      const check = await verifyEd25519({
        publicKeysHex: [vectors.test_keys.public_key_hex],
        timestamp: v.timestamp,
        signatureHex: v.signature,
        rawBody: utf8(v.body),
        nowSec: vectors.now_sec,
        toleranceSec,
      });
      expect(check).toBe("timestamp_out_of_window");
    }
  });

  it("re-serializing the body breaks the signature", async () => {
    const v = vectors.vectors[0]!;
    const reserialized = JSON.stringify(JSON.parse(v.body), null, 1);
    const check = await verifyEd25519({ publicKeysHex: [vectors.test_keys.public_key_hex], timestamp: v.timestamp, signatureHex: v.signature, rawBody: utf8(reserialized) });
    expect(check).toBe("invalid_signature");
  });
});
