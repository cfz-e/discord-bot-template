import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { EVENT_ID_RETENTION_MS, MAX_ENQUEUE_DELAY_SECONDS } from "../src/limits.js";
import { APP_ID, FAKE_BOT_TOKEN, newTestKey, sqliteWithMigrations, testConfig, testPorts, type TestKey } from "./support.js";

const NOW_MS = 1_765_000_000_000;
const BOT_USER_ID = "100000000000000050";

function envelope(overrides: { reason?: string; messageId?: string; authorBot?: boolean; appId?: string } = {}) {
  const messageId = overrides.messageId ?? "100000000000000101";
  const appId = overrides.appId ?? APP_ID;
  return {
    v: 1,
    id: `${appId}:MESSAGE_CREATE:${messageId}`,
    app_id: appId,
    type: "MESSAGE_CREATE",
    reason: overrides.reason ?? "mention",
    seq: 1,
    received_at: "2025-12-06T05:46:39.000Z",
    data: {
      id: messageId,
      channel_id: "100000000000000010",
      guild_id: "100000000000000030",
      type: 0,
      content: `<@${BOT_USER_ID}> hello`,
      author: { id: "100000000000000040", username: "someone", bot: overrides.authorBot ?? false },
      mentions: [{ id: BOT_USER_ID, username: "bot", bot: true }],
    },
  };
}

async function gatewayRequest(key: TestKey, body: unknown): Promise<Request> {
  const text = JSON.stringify(body);
  const timestamp = String(NOW_MS / 1000);
  return new Request("https://bot.example.test/gateway-events", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-gateway-timestamp": timestamp,
      "x-gateway-signature-ed25519": await key.sign(timestamp + text),
      "x-gateway-event-id": (body as { id: string }).id,
    },
    body: text,
  });
}

async function setup(fetchImpl?: typeof fetch) {
  const interactions = await newTestKey();
  const gateway = await newTestKey();
  const { sql, db } = sqliteWithMigrations();
  let now = NOW_MS;
  const { ports, jobs, logs } = testPorts(sql, () => now, fetchImpl ? { fetch: fetchImpl } : {});
  const app = createApp(testConfig({ interactionsKey: interactions.publicKeyHex, gatewayKey: gateway.publicKeyHex }), ports, { gateway: true });
  return { app, db, jobs, logs, gateway, setNow: (ms: number) => (now = ms) };
}

function recordingFetch(responses: (() => Response)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next();
  }) as typeof fetch;
  return { calls, impl };
}

describe("/gateway-events", () => {
  it("a mention is acknowledged at once and queued as a job", async () => {
    const { app, jobs, gateway } = await setup();
    const env = envelope();
    const res = await app.fetch(await gatewayRequest(gateway, env));
    expect(res.status).toBe(202);
    expect(jobs).toEqual([
      { id: env.id, type: "mention-reply", payload: { eventId: env.id, channelId: "100000000000000010", messageId: "100000000000000101" } },
    ]);
  });

  it("the job replies once, even when delivered twice", async () => {
    const { calls, impl } = recordingFetch([() => new Response(JSON.stringify({ id: "1" }), { status: 200 })]);
    const { app, jobs, gateway } = await setup(impl);
    await app.fetch(await gatewayRequest(gateway, envelope()));
    await app.handleJob!(jobs[0]!);
    await app.handleJob!(jobs[0]!);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://discord.com/api/v10/channels/100000000000000010/messages");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bot ${FAKE_BOT_TOKEN}`);
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      content: "Hi! You mentioned me.",
      message_reference: { message_id: "100000000000000101", fail_if_not_exists: false },
      allowed_mentions: { parse: [], replied_user: false },
    });
  });

  it("a rate-limited reply asks for a delayed redelivery and can then succeed", async () => {
    const { calls, impl } = recordingFetch([
      () => new Response("{}", { status: 429, headers: { "retry-after": "7200" } }),
      () => new Response(JSON.stringify({ id: "1" }), { status: 200 }),
    ]);
    const { app, jobs, gateway } = await setup(impl);
    await app.fetch(await gatewayRequest(gateway, envelope()));
    const err = await app.handleJob!(jobs[0]!).then(() => null, (e: unknown) => e as { retryAfterSeconds?: number; message: string });
    expect(err?.retryAfterSeconds).toBe(MAX_ENQUEUE_DELAY_SECONDS);
    expect(err?.message).not.toContain(FAKE_BOT_TOKEN);
    await app.handleJob!(jobs[0]!);
    expect(calls).toHaveLength(2);
  });

  it("ignores other reasons and messages from bots with 204", async () => {
    const { app, jobs, gateway } = await setup();
    expect((await app.fetch(await gatewayRequest(gateway, envelope({ reason: "dm" })))).status).toBe(204);
    expect((await app.fetch(await gatewayRequest(gateway, envelope({ authorBot: true })))).status).toBe(204);
    expect(jobs).toEqual([]);
  });

  it("acknowledges unknown event types without queueing", async () => {
    const { app, jobs, gateway } = await setup();
    const env = { ...envelope(), type: "GUILD_CREATE", id: "anything" };
    expect((await app.fetch(await gatewayRequest(gateway, env))).status).toBe(204);
    expect(jobs).toEqual([]);
  });

  it("rejects bad signatures (401), other bots' events (403) and wrong event ids (400)", async () => {
    const { app, jobs, gateway } = await setup();
    const stranger = await newTestKey();
    expect((await app.fetch(await gatewayRequest(stranger, envelope()))).status).toBe(401);
    expect((await app.fetch(await gatewayRequest(gateway, envelope({ appId: "999999999999999999" })))).status).toBe(403);
    expect((await app.fetch(await gatewayRequest(gateway, { ...envelope(), id: "forged" }))).status).toBe(400);
    expect(jobs).toEqual([]);
  });

  it("the scheduled run prunes event ids older than the retention period", async () => {
    const { calls, impl } = recordingFetch([() => new Response("{}", { status: 200 })]);
    const { app, db, jobs, gateway, setNow } = await setup(impl);
    await app.fetch(await gatewayRequest(gateway, envelope()));
    await app.handleJob!(jobs[0]!);
    await app.handleScheduled!();
    expect(db.prepare("SELECT COUNT(*) AS n FROM gateway_events").get()).toEqual({ n: 1 });
    setNow(NOW_MS + EVENT_ID_RETENTION_MS + 1);
    await app.handleScheduled!();
    expect(db.prepare("SELECT COUNT(*) AS n FROM gateway_events").get()).toEqual({ n: 0 });
    expect(calls).toHaveLength(1);
  });

  it("acknowledges unknown job types instead of failing forever", async () => {
    const { app, logs } = await setup();
    await expect(app.handleJob!({ id: "x", type: "from-the-future", payload: null })).resolves.toBeUndefined();
    expect(logs.some((l) => l.message === "unknown job type")).toBe(true);
  });
});
