import { describe, expect, it } from "vitest";
import {
  ConfigError,
  DiscordHttpError,
  createDiscordRest,
  generated,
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

  it("429 and 5xx with a Retry-After header set retryAfterSeconds, capped", async () => {
    const rest429 = createDiscordRest({ botToken: TOKEN, maxRetryAfterSeconds: 30, fetch: fakeFetch(() => new Response("", { status: 429, headers: { "retry-after": "2.5" } })).impl });
    await expect(rest429.request("GET", "/x")).rejects.toMatchObject({ retryAfterSeconds: 3 });
    const rest503 = createDiscordRest({ botToken: TOKEN, maxRetryAfterSeconds: 30, fetch: fakeFetch(() => new Response("", { status: 503, headers: { "retry-after": "999" } })).impl });
    await expect(rest503.request("GET", "/x")).rejects.toMatchObject({ retryAfterSeconds: 30 });
  });

  /** The error a request rejects with; a request that succeeds fails the test. */
  const rejection = (request: Promise<unknown>): Promise<DiscordHttpError> =>
    request.then(
      () => {
        throw new Error("expected the request to fail");
      },
      (e: unknown) => e as DiscordHttpError,
    );

  const failing = (status: number, retryAfter?: string) =>
    rejection(
      createDiscordRest({
        botToken: TOKEN,
        maxRetryAfterSeconds: 30,
        fetch: fakeFetch(() => new Response("", { status, ...(retryAfter !== undefined ? { headers: { "retry-after": retryAfter } } : {}) })).impl,
      }).request("GET", "/x"),
    );

  it("a 5xx without a usable Retry-After header is an ordinary failure, not a delayed redelivery", async () => {
    for (const header of [undefined, "", "soon", "-1", "Wed, 21 Oct 2026 07:28:00 GMT"]) {
      const err = await failing(503, header);
      expect(err, String(header)).toBeInstanceOf(DiscordHttpError);
      expect(err.status).toBe(503);
      expect(err.retryAfterSeconds, String(header)).toBeUndefined();
    }
  });

  it("a 429 without a usable Retry-After header waits the default 5 seconds", async () => {
    for (const header of [undefined, "", "soon", "-1"]) {
      expect((await failing(429, header)).retryAfterSeconds, String(header)).toBe(5);
    }
  });

  it("Retry-After below one second is raised to 1, so a redelivery is never immediate", async () => {
    expect((await failing(429, "0")).retryAfterSeconds).toBe(1);
    expect((await failing(503, "0")).retryAfterSeconds).toBe(1);
    expect((await failing(429, "0.2")).retryAfterSeconds).toBe(1);
    expect((await failing(503, "12")).retryAfterSeconds).toBe(12);
  });

  it("error messages carry neither interaction tokens nor ids", async () => {
    const rest = createDiscordRest({ botToken: TOKEN, fetch: fakeFetch(() => new Response("{}", { status: 404 })).impl });
    const edit = await rejection(rest.request("PATCH", "/webhooks/123456789012345678/abc.DEF-token/messages/@original", {}));
    expect(edit.message).toBe("Discord PATCH /webhooks/:id/:token/messages/@original failed with HTTP 404");
    expect(edit.message).not.toContain("abc.DEF-token");
    expect(edit.message).not.toContain("123456789012345678");
    const callback = await rejection(rest.request("POST", "/interactions/123456789012345678/abc.DEF-token/callback?with_response=true", {}));
    expect(callback.message).toBe("Discord POST /interactions/:id/:token/callback?with_response=true failed with HTTP 404");
    // A webhook addressed without a token keeps its shape.
    const webhook = await rejection(rest.request("GET", "/webhooks/123456789012345678"));
    expect(webhook.message).toBe("Discord GET /webhooks/:id failed with HTTP 404");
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

  it("validateConfig looks at own properties only, never at names every object inherits", () => {
    const closed: JsonSchema = { type: "object", properties: { a: { type: "string" } }, additionalProperties: false };
    expect(validateConfig(closed, { a: "x", constructor: 1 })).toEqual([{ path: "/constructor", keyword: "additionalProperties" }]);
    expect(validateConfig(closed, { a: "x", toString: "y" })).toEqual([{ path: "/toString", keyword: "additionalProperties" }]);
    // JSON.parse creates an own property named __proto__, as a configuration read from JSON would have.
    expect(validateConfig(closed, JSON.parse('{"a":"x","__proto__":{"b":1}}'))).toEqual([{ path: "/__proto__", keyword: "additionalProperties" }]);
    expect(validateConfig({ type: "object", required: ["toString"] }, {})).toEqual([{ path: "/toString", keyword: "required" }]);
    expect(validateConfig({ type: "object", required: ["toString"] }, { toString: "own" })).toEqual([]);
    // Without additionalProperties: false, an undeclared key with an inherited name is simply not validated.
    expect(validateConfig({ type: "object", properties: { a: { type: "string" } } }, { constructor: 1 })).toEqual([]);
  });

  it("validateConfig accepts x-toggle on a boolean with a boolean default, and refuses it anywhere else", () => {
    const withSwitch = (sub: JsonSchema): JsonSchema => ({ type: "object", additionalProperties: false, properties: { deleteReply: sub } });
    const good: JsonSchema = { title: "Delete reply", type: "boolean", default: true, "x-toggle": true };
    expect(validateConfig(withSwitch(good), { deleteReply: false })).toEqual([]);
    expect(validateConfig(withSwitch(good), {})).toEqual([]);
    // It does not change validation: the value still has to be a boolean.
    expect(validateConfig(withSwitch(good), { deleteReply: "yes" })).toEqual([{ path: "/deleteReply", keyword: "type" }]);
    const bad: JsonSchema[] = [
      { type: "string", default: "on", "x-toggle": true },
      { type: "boolean", "x-toggle": true },
      { type: "boolean", default: "true", "x-toggle": true },
      { type: "boolean", default: true, "x-toggle": false } as unknown as JsonSchema,
      secret({ type: "boolean", default: true, "x-toggle": true }),
      platformFilled("deployment.public_url", { type: "boolean", default: true, "x-toggle": true }),
    ];
    for (const sub of bad) expect(() => validateConfig(withSwitch(sub), { deleteReply: true }), JSON.stringify(sub)).toThrow("x-toggle must be true");
  });
});
