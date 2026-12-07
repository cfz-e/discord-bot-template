import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { APP_ID, newTestKey, sqliteWithMigrations, testConfig, testPorts, type TestKey } from "./support.js";

const NOW_MS = 1_765_000_000_000;
const NOW_SEC = String(NOW_MS / 1000);

async function interactionRequest(key: TestKey, body: unknown, opts: { timestamp?: string; signature?: string } = {}): Promise<Request> {
  const text = JSON.stringify(body);
  const timestamp = opts.timestamp ?? NOW_SEC;
  return new Request("https://bot.example.test/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-timestamp": timestamp,
      "x-signature-ed25519": opts.signature ?? (await key.sign(timestamp + text)),
    },
    body: text,
  });
}

const pingCommand = (userId: string) => ({
  id: "200000000000000001",
  application_id: APP_ID,
  type: 2,
  token: "interaction-token",
  guild_id: "300000000000000001",
  channel_id: "300000000000000002",
  member: { user: { id: userId, username: "someone" } },
  data: { id: "400000000000000001", name: "ping", type: 1 },
});

async function setup() {
  const key = await newTestKey();
  const { sql, db } = sqliteWithMigrations();
  const { ports, logs } = testPorts(sql, () => NOW_MS);
  const app = createApp(testConfig({ interactionsKey: key.publicKeyHex }), ports, { gateway: false });
  return { key, app, db, logs };
}

describe("/interactions", () => {
  it("answers a PING with a PONG", async () => {
    const { key, app } = await setup();
    const res = await app.fetch(await interactionRequest(key, { id: "1", application_id: APP_ID, type: 1, token: "t" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ type: 1 });
  });

  it("/ping replies with an ephemeral message and counts per user", async () => {
    const { key, app, db } = await setup();
    const first = await (await app.fetch(await interactionRequest(key, pingCommand("500000000000000001")))).json();
    expect(first).toEqual({
      type: 4,
      data: { allowed_mentions: { parse: [] }, content: "Pong! You have pinged me 1 time.", flags: 64 },
    });
    const second = await (await app.fetch(await interactionRequest(key, pingCommand("500000000000000001")))).json();
    expect(second.data.content).toBe("Pong! You have pinged me 2 times.");
    const other = await (await app.fetch(await interactionRequest(key, pingCommand("500000000000000002")))).json();
    expect(other.data.content).toBe("Pong! You have pinged me 1 time.");

    const rows = db.prepare("SELECT user_key, count FROM ping_counts ORDER BY count").all() as { user_key: string; count: number }[];
    expect(rows.map((r) => r.count)).toEqual([1, 2]);
    for (const r of rows) {
      expect(r.user_key).toMatch(/^[0-9a-f]{64}$/);
      expect(r.user_key).not.toContain("500000000000000001");
    }
  });

  it("rejects a bad signature with 401 and does not run the command", async () => {
    const { key, app, db, logs } = await setup();
    const other = await newTestKey();
    const body = pingCommand("500000000000000001");
    const res = await app.fetch(await interactionRequest(key, body, { signature: await other.sign(NOW_SEC + JSON.stringify(body)) }));
    expect(res.status).toBe(401);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ping_counts").get()).toEqual({ n: 0 });
    expect(logs).toContainEqual({ level: "warn", message: "interaction rejected", fields: { reason: "invalid_signature" } });
  });

  it("rejects missing signature headers and stale timestamps", async () => {
    const { key, app } = await setup();
    const bare = new Request("https://bot.example.test/interactions", { method: "POST", body: "{}" });
    expect((await app.fetch(bare)).status).toBe(401);
    const stale = String(NOW_MS / 1000 - 301);
    expect((await app.fetch(await interactionRequest(key, pingCommand("1"), { timestamp: stale }))).status).toBe(401);
  });

  it("rejects interactions for another application", async () => {
    const { key, app } = await setup();
    const res = await app.fetch(await interactionRequest(key, { ...pingCommand("1"), application_id: "999" }));
    expect(res.status).toBe(403);
  });

  it("answers unknown commands without failing", async () => {
    const { key, app } = await setup();
    const body = { ...pingCommand("1"), data: { id: "4", name: "nope", type: 1 } };
    expect((await (await app.fetch(await interactionRequest(key, body))).json()).data.content).toBe("Unknown command.");
  });

  it("routes: 405 for a wrong method, 404 for unknown paths and for /gateway-events without Gateway", async () => {
    const { app } = await setup();
    const get = await app.fetch(new Request("https://bot.example.test/interactions"));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    expect((await app.fetch(new Request("https://bot.example.test/nope"))).status).toBe(404);
    expect((await app.fetch(new Request("https://bot.example.test/gateway-events", { method: "POST" }))).status).toBe(404);
  });
});
