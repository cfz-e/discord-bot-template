import { describe, expect, it } from "vitest";
import {
  ConfigError,
  DiscordHttpError,
  createDiscordRest,
  generated,
  migrationEntry,
  permissionsBitfield,
  platformFilled,
  registerCommands,
  secret,
  validateConfig,
  type JsonSchema,
} from "../src/index.js";

const TOKEN = "test-token-not-a-real-token";

function fakeFetch(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return response();
  }) as typeof fetch;
  return { calls, impl };
}

describe("registerCommands", () => {
  it("bulk-overwrites global commands", async () => {
    const { calls, impl } = fakeFetch(() => new Response(JSON.stringify([{ id: "1" }]), { status: 200 }));
    const commands = [{ name: "ping", description: "Ping" }];
    expect(await registerCommands({ applicationId: "100", botToken: TOKEN, commands, fetch: impl })).toBe(1);
    expect(calls[0]!.url).toBe("https://discord.com/api/v10/applications/100/commands");
    expect(calls[0]!.init.method).toBe("PUT");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(commands);
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bot ${TOKEN}`);
  });

  it("registers in one guild, and validates ids before calling Discord", async () => {
    const { calls, impl } = fakeFetch(() => new Response("[]", { status: 200 }));
    await registerCommands({ applicationId: "100", guildId: "200", botToken: TOKEN, commands: [], fetch: impl });
    expect(calls[0]!.url).toBe("https://discord.com/api/v10/applications/100/guilds/200/commands");
    await expect(registerCommands({ applicationId: "../x", botToken: TOKEN, commands: [], fetch: impl })).rejects.toThrow("snowflake");
    expect(calls).toHaveLength(1);
  });

  it("errors carry the status and no token or ids", async () => {
    const { impl } = fakeFetch(() => new Response("{}", { status: 403 }));
    const err = await registerCommands({ applicationId: "123456789012", botToken: TOKEN, commands: [], fetch: impl }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DiscordHttpError);
    expect((err as DiscordHttpError).status).toBe(403);
    expect((err as Error).message).toBe("Discord PUT /applications/:id/commands failed with HTTP 403");
    expect((err as DiscordHttpError).retryAfterSeconds).toBeUndefined();
  });

  it("429 and 5xx set retryAfterSeconds, capped", async () => {
    const rest429 = createDiscordRest({ botToken: TOKEN, maxRetryAfterSeconds: 30, fetch: fakeFetch(() => new Response("", { status: 429, headers: { "retry-after": "2.5" } })).impl });
    await expect(rest429.request("GET", "/x")).rejects.toMatchObject({ retryAfterSeconds: 3 });
    const rest503 = createDiscordRest({ botToken: TOKEN, maxRetryAfterSeconds: 30, fetch: fakeFetch(() => new Response("", { status: 503, headers: { "retry-after": "999" } })).impl });
    await expect(rest503.request("GET", "/x")).rejects.toMatchObject({ retryAfterSeconds: 30 });
  });
});

describe("requirements helpers", () => {
  it("permissionsBitfield ORs the bits and returns a decimal string", () => {
    expect(permissionsBitfield([])).toBe("0");
    expect(permissionsBitfield(["VIEW_CHANNEL", "SEND_MESSAGES"])).toBe("3072");
    // Same example as discord-bot-spec examples/requirements.json.
    expect(permissionsBitfield(["VIEW_CHANNEL", "SEND_MESSAGES", "SEND_MESSAGES_IN_THREADS", "CREATE_PUBLIC_THREADS", "READ_MESSAGE_HISTORY", "ADD_REACTIONS"])).toBe("309237713984");
    expect(permissionsBitfield(["BYPASS_SLOWMODE"])).toBe((2n ** 52n).toString());
    expect(() => permissionsBitfield(["NOPE" as never])).toThrow("unknown Discord permission");
  });

  it("migrationEntry hashes after CRLF → LF and checks the path", async () => {
    const lf = await migrationEntry("migrations/0001_init.sql", "CREATE TABLE t (x);\n");
    const crlf = await migrationEntry("migrations/0001_init.sql", "CREATE TABLE t (x);\r\n");
    expect(lf).toEqual(crlf);
    expect(lf.name).toBe("0001_init.sql");
    expect(lf.sha256).toMatch(/^[0-9a-f]{64}$/);
    await expect(migrationEntry("../0001_x.sql", "")).rejects.toThrow();
    await expect(migrationEntry("migrations/init.sql", "")).rejects.toThrow();
  });
});

describe("config schema helpers", () => {
  it("annotation helpers add the config-schema v1 keywords", () => {
    expect(secret({ type: "string" })).toEqual({ type: "string", "x-secret": true });
    expect(generated("random-32", { type: "string" })).toEqual({ type: "string", "x-secret": true, "x-generate": "random-32" });
    expect(platformFilled("deployment.public_url", { type: "string" })).toEqual({ type: "string", "x-platform-filled": "deployment.public_url" });
    expect(platformFilled("discord.bot_token", { type: "string" })).toEqual({ type: "string", "x-platform-filled": "discord.bot_token", "x-secret": true });
  });

  const schema: JsonSchema = {
    type: "object",
    required: ["a", "list"],
    additionalProperties: false,
    properties: {
      a: secret({ type: "string", pattern: "^[a-z]+$", minLength: 2 }),
      n: { type: "integer", minimum: 1, maximum: 5 },
      e: { enum: ["x", "y"] },
      list: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string" } },
      map: { type: "object", additionalProperties: { type: "boolean" } },
    },
  };

  it("validateConfig accepts valid values and reports location + keyword only", () => {
    expect(validateConfig(schema, { a: "ok", n: 3, e: "x", list: ["1"], map: { k: true } })).toEqual([]);
    const issues = validateConfig(schema, { a: "SECRET-VALUE", n: 1.5, e: "z", list: ["1", "1"], map: { k: 1 }, extra: 1 });
    expect(issues).toEqual([
      { path: "/a", keyword: "pattern" },
      { path: "/n", keyword: "type" },
      { path: "/e", keyword: "enum" },
      { path: "/list", keyword: "uniqueItems" },
      { path: "/map/k", keyword: "type" },
      { path: "/extra", keyword: "additionalProperties" },
    ]);
    expect(validateConfig(schema, {})).toEqual([
      { path: "/a", keyword: "required" },
      { path: "/list", keyword: "required" },
    ]);
    expect(new ConfigError(issues).message).not.toContain("SECRET-VALUE");
  });

  it("validateConfig refuses keywords it does not implement instead of skipping them", () => {
    expect(() => validateConfig({ type: "string", format: "uri" } as JsonSchema, "x")).toThrow("unsupported keyword format");
  });
});
