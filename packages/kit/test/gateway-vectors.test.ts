import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deriveGatewayEventId, verifyEd25519, verifyGatewayBody, type GatewayEnvelope } from "../src/index.js";

// Conformance vectors of gateway protocol v1, copied from discord-bot-spec (see fixtures/SOURCE.md).
// The key pair in the file is published and TEST ONLY.
const vectors = JSON.parse(readFileSync(new URL("./fixtures/gateway-protocol-v1.json", import.meta.url), "utf8")) as {
  tolerance_sec: number;
  now_sec: number;
  test_keys: { public_key_hex: string; wrong_public_key_hex: string };
  vectors: { name: string; envelope: GatewayEnvelope; body: string; timestamp: string; signature: string; expected_event_id: string }[];
  verify_cases: { name: string; public_keys: string[]; timestamp: string; signature: string; body: string; now_sec: number; expected: boolean }[];
};
const utf8 = (s: string) => new TextEncoder().encode(s);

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
      expect(await deriveGatewayEventId(v.envelope)).toBe(v.expected_event_id);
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
