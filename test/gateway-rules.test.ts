import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { compileGatewayRules, gatewayRulesChecks, type BotFacts, type GatewayRule } from "discord-bot-spec/gateway-filter";
import { MENTION_RULE } from "../src/limits.js";
import { buildRequirements } from "../src/requirements.js";

// The gateway filter rules v1 vectors and reference evaluator come from the discord-bot-spec version
// package.json pins, so they always match the spec the build checks against.
const vectors = JSON.parse(
  readFileSync(createRequire(import.meta.url).resolve("discord-bot-spec/test-vectors/gateway-filter/v1.json"), "utf8"),
) as {
  bot: BotFacts;
  rule_sets: { name: string; rules: GatewayRule[]; cases: { name: string; t: string; d: unknown; expected: string | null; why: string }[] }[];
};

const gateway = buildRequirements({ version: "1.2.3", migrations: [], features: { gateway: true } }).gateway!;
const filter = compileGatewayRules(gateway.rules);
const example = vectors.rule_sets.find((s) => s.name === "example")!;

describe("the template's Gateway filter rules", () => {
  it("pass the deployer checks (names, CEL profile, tracking and intents)", () => {
    expect(gatewayRulesChecks(gateway)).toEqual([]);
  });

  // The spec's example rules start with a `mention` rule that is the same as the template's, so on the
  // spec's cases the template delivers exactly the events the example delivers as `mention`.
  for (const c of example.cases) {
    it(`[${example.name}] ${c.name}: ${c.expected === MENTION_RULE ? "delivered" : "not delivered"}`, () => {
      expect(filter.decide({ t: c.t, d: structuredClone(c.d), bot: vectors.bot })).toBe(c.expected === MENTION_RULE ? MENTION_RULE : null);
    });
  }

  it("the cases include user and role mentions, so both halves of the rule are exercised", () => {
    const mentions = example.cases.filter((c) => c.expected === MENTION_RULE);
    expect(mentions.some((c) => JSON.stringify(c.d).includes(vectors.bot.role_ids![0]!))).toBe(true);
    expect(mentions.length).toBeGreaterThanOrEqual(2);
  });

  it("does not deliver a DM that mentions the bot, nor events of other types", () => {
    const mention = example.cases.find((c) => c.expected === MENTION_RULE && c.t === "MESSAGE_CREATE")!;
    const { guild_id: _guild, ...dm } = mention.d as Record<string, unknown>;
    expect(filter.decide({ t: "MESSAGE_CREATE", d: dm, bot: vectors.bot })).toBeNull();
    expect(filter.decide({ t: "MESSAGE_UPDATE", d: { ...(mention.d as object), edited_timestamp: "2025-12-06T05:47:00.000000+00:00" }, bot: vectors.bot })).toBeNull();
    expect(filter.errors.size).toBe(0);
  });
});
