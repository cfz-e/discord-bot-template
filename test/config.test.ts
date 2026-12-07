import { describe, expect, it } from "vitest";
import { ConfigError } from "discord-bot-kit";
import { createApp } from "../src/app.js";
import { buildConfigSchema, parseConfig } from "../src/config.js";
import { Ajv2020 } from "ajv/dist/2020.js";
import { FAKE_BOT_TOKEN, newTestKey, sqliteWithMigrations, testConfig, testPorts } from "./support.js";

const schema = buildConfigSchema({ gateway: true });
// The bot's schema is validated as an ordinary JSON Schema; the x- annotations are not validation keywords.
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
for (const keyword of ["x-secret", "x-generate", "x-platform-filled"]) ajv.addKeyword(keyword);
const validate = ajv.compile(schema);

async function exampleConfig() {
  return testConfig({ interactionsKey: (await newTestKey()).publicKeyHex, gatewayKey: (await newTestKey()).publicKeyHex });
}

function accepts(cfg: unknown): { schema: boolean; bot: boolean } {
  let bot = true;
  try {
    parseConfig(cfg, { gateway: true });
  } catch {
    bot = false;
  }
  return { schema: validate(cfg), bot };
}

describe("configuration", () => {
  it("an example configuration passes the published schema and the bot's own validation", async () => {
    expect(accepts(await exampleConfig())).toEqual({ schema: true, bot: true });
  });

  it("applies defaults the schema documents", async () => {
    const cfg = parseConfig(await exampleConfig(), { gateway: true });
    expect(cfg.gateway?.toleranceSec).toBe(300);
  });

  const broken: Record<string, (c: any) => void> = {
    "toleranceSec 0": (c) => { c.gateway.toleranceSec = 0; },
    "toleranceSec not an integer": (c) => { c.gateway.toleranceSec = 1.5; },
    "upper-case public key": (c) => { c.discord.publicKey = c.discord.publicKey.toUpperCase(); },
    "application id of zeros": (c) => { c.discord.applicationId = "000"; },
    "missing bot token": (c) => { delete c.discord.botToken; },
    "empty bot token": (c) => { c.discord.botToken = ""; },
    "short user id key": (c) => { c.storage.userIdKey = "abc="; },
    "unknown field": (c) => { c.extra = true; },
    "no gateway keys": (c) => { c.gateway.publicKeys = []; },
    "duplicate gateway keys": (c) => { c.gateway.publicKeys.push(c.gateway.publicKeys[0]); },
  };
  for (const [name, mutate] of Object.entries(broken)) {
    it(`rejected by both: ${name}`, async () => {
      const cfg = await exampleConfig();
      mutate(cfg);
      expect(accepts(cfg)).toEqual({ schema: false, bot: false });
    });
  }

  it("the bot also rejects weak Ed25519 keys, which the schema cannot see", async () => {
    const cfg: any = await exampleConfig();
    cfg.discord.publicKey = "0".repeat(64);
    expect(accepts(cfg)).toEqual({ schema: true, bot: false });
  });

  it("createApp errors name fields, never values", async () => {
    const cfg: any = await exampleConfig();
    cfg.discord.publicKey = "nope";
    cfg.storage.userIdKey = FAKE_BOT_TOKEN;
    const { sql } = sqliteWithMigrations();
    let error: unknown;
    try {
      createApp(cfg, testPorts(sql, () => 0).ports, { gateway: true });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const message = (error as Error).message;
    expect(message).toContain("/discord/publicKey (pattern)");
    expect(message).toContain("/storage/userIdKey (pattern)");
    expect(message).not.toContain(FAKE_BOT_TOKEN);
    expect(message).not.toContain("nope");
  });
});
