import { describe, expect, it } from "vitest";
import { bytesToHex, deferReply, interactionUser, isUsableEd25519PublicKeyHex, pong, reply, verifyInteractionRequest } from "../src/index.js";

async function keyPair() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKeyHex = bytesToHex(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const sign = async (m: string) => bytesToHex(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(m))));
  return { publicKeyHex, sign };
}

const interaction = { id: "1", application_id: "2", type: 1, token: "t" };

async function signedRequest(sign: (m: string) => Promise<string>, body: string, timestamp = "1765000000") {
  return new Request("https://bot.example.test/interactions", {
    method: "POST",
    headers: { "x-signature-timestamp": timestamp, "x-signature-ed25519": await sign(timestamp + body) },
    body,
  });
}

describe("weak public keys", () => {
  it("rejects small-order, non-canonical, wrong-length and non-lowercase keys", () => {
    for (const k of [
      "0".repeat(64),
      `01${"0".repeat(62)}`,
      "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff", // same point with the sign bit set
      "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "ab".repeat(31),
      "74ED0D95EDADA8C4BCF72680A8D8F3A16177BF5DBDDB4C2F9B3FF9C6CD93CC6D",
    ]) {
      expect(isUsableEd25519PublicKeyHex(k), k).toBe(false);
    }
    expect(isUsableEd25519PublicKeyHex("74ed0d95edada8c4bcf72680a8d8f3a16177bf5dbddb4c2f9b3ff9c6cd93cc6d")).toBe(true);
  });
});

describe("verifyInteractionRequest", () => {
  it("accepts a correctly signed request and returns the interaction", async () => {
    const { publicKeyHex, sign } = await keyPair();
    const result = await verifyInteractionRequest(await signedRequest(sign, JSON.stringify(interaction)), { publicKeyHex });
    expect(result).toEqual({ ok: true, interaction });
  });

  it("rejects a wrong key, a tampered body, missing headers and an all-zero key", async () => {
    const { publicKeyHex, sign } = await keyPair();
    const other = await keyPair();
    const body = JSON.stringify(interaction);
    expect(await verifyInteractionRequest(await signedRequest(other.sign, body), { publicKeyHex })).toMatchObject({ ok: false, status: 401 });
    const tampered = await signedRequest(sign, body);
    const forged = new Request(tampered.url, { method: "POST", headers: tampered.headers, body: body.replace('"t"', '"x"') });
    expect(await verifyInteractionRequest(forged, { publicKeyHex })).toMatchObject({ ok: false, reason: "invalid_signature" });
    const bare = new Request("https://bot.example.test/interactions", { method: "POST", body });
    expect(await verifyInteractionRequest(bare, { publicKeyHex })).toMatchObject({ ok: false, status: 401 });
    expect(await verifyInteractionRequest(await signedRequest(sign, body), { publicKeyHex: "0".repeat(64) })).toMatchObject({ ok: false, status: 401 });
  });

  it("checks the time window only when asked", async () => {
    const { publicKeyHex, sign } = await keyPair();
    const body = JSON.stringify(interaction);
    expect((await verifyInteractionRequest(await signedRequest(sign, body), { publicKeyHex, nowSec: 1765000300 })).ok).toBe(true);
    expect(await verifyInteractionRequest(await signedRequest(sign, body), { publicKeyHex, nowSec: 1765000301 })).toMatchObject({ reason: "timestamp_out_of_window" });
  });

  it("rejects signed bodies that are not interactions", async () => {
    const { publicKeyHex, sign } = await keyPair();
    expect(await verifyInteractionRequest(await signedRequest(sign, "not json"), { publicKeyHex })).toMatchObject({ reason: "invalid_json", status: 400 });
    expect(await verifyInteractionRequest(await signedRequest(sign, "[1]"), { publicKeyHex })).toMatchObject({ reason: "invalid_shape", status: 400 });
    expect(await verifyInteractionRequest(await signedRequest(sign, "﻿{}"), { publicKeyHex })).toMatchObject({ reason: "invalid_json" });
  });
});

describe("response helpers", () => {
  it("pong, reply and deferReply produce Discord's shapes", async () => {
    expect(await pong().json()).toEqual({ type: 1 });
    expect(await reply("hi").json()).toEqual({ type: 4, data: { allowed_mentions: { parse: [] }, content: "hi" } });
    expect(await reply("hi", { ephemeral: true }).json()).toEqual({ type: 4, data: { allowed_mentions: { parse: [] }, content: "hi", flags: 64 } });
    expect(await reply("hi", { data: { allowed_mentions: { parse: ["users"] } } }).json()).toEqual({ type: 4, data: { allowed_mentions: { parse: ["users"] }, content: "hi" } });
    expect(await deferReply({ ephemeral: true }).json()).toEqual({ type: 5, data: { flags: 64 } });
    expect(reply("hi").headers.get("content-type")).toBe("application/json");
  });

  it("interactionUser reads member.user in guilds and user in DMs", () => {
    expect(interactionUser({ ...interaction, member: { user: { id: "9" } } })?.id).toBe("9");
    expect(interactionUser({ ...interaction, user: { id: "8" } })?.id).toBe("8");
  });
});
