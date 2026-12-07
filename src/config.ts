import {
  ConfigError,
  DEFAULT_TOLERANCE_SEC,
  JSON_SCHEMA_DIALECT,
  PATTERNS,
  generated,
  isUsableEd25519PublicKeyHex,
  platformFilled,
  validateConfig,
  type JsonSchema,
} from "discord-bot-kit";
import { FEATURES, type Features } from "./features.js";

export interface Config {
  discord: { applicationId: string; publicKey: string; botToken: string };
  storage: { userIdKey: string };
  gateway?: { publicKeys: string[]; toleranceSec: number };
}

/**
 * config.schema.json, built from code. createApp validates the configuration against this same object
 * (see parseConfig), so the published schema and the bot's own checks cannot drift apart.
 */
export function buildConfigSchema(features: Features = FEATURES): JsonSchema {
  const properties: Record<string, JsonSchema> = {
    discord: {
      type: "object",
      required: ["applicationId", "publicKey", "botToken"],
      additionalProperties: false,
      properties: {
        applicationId: platformFilled("discord.application.id", { title: "Application ID", type: "string", pattern: PATTERNS.snowflake }),
        publicKey: platformFilled("discord.application.verify_key", { title: "Interactions public key", type: "string", pattern: PATTERNS.hex32 }),
        botToken: platformFilled("discord.bot_token", { title: "Bot token", type: "string", minLength: 1 }),
      },
    },
    storage: {
      type: "object",
      required: ["userIdKey"],
      additionalProperties: false,
      properties: {
        userIdKey: generated("random-32", {
          title: "User ID key",
          description: "HMAC-SHA-256 key that turns Discord user IDs into the opaque keys stored in the database.",
          type: "string",
          pattern: PATTERNS.base64Of32,
        }),
      },
    },
  };
  const required = ["discord", "storage"];
  if (features.gateway) {
    properties.gateway = {
      type: "object",
      required: ["publicKeys"],
      additionalProperties: false,
      properties: {
        publicKeys: platformFilled("gateway.public_keys", {
          title: "Gateway event signer public keys",
          type: "array",
          minItems: 1,
          maxItems: 8,
          uniqueItems: true,
          items: { type: "string", pattern: PATTERNS.hex32 },
        }),
        toleranceSec: {
          title: "Signature time window (seconds)",
          type: "integer",
          minimum: 1,
          maximum: 3600,
          default: DEFAULT_TOLERANCE_SEC,
        },
      },
    };
    required.push("gateway");
  }
  return {
    $schema: JSON_SCHEMA_DIALECT,
    title: "Bot configuration",
    type: "object",
    required,
    additionalProperties: false,
    properties,
  };
}

/** Validates the raw configuration and applies defaults. Throws ConfigError (field names only, no values). */
export function parseConfig(raw: unknown, features: Features = FEATURES): Config {
  const issues = validateConfig(buildConfigSchema(features), raw);
  const cfg = raw as {
    discord: Config["discord"];
    storage: Config["storage"];
    gateway?: { publicKeys: string[]; toleranceSec?: number };
  };
  if (issues.length === 0) {
    // Rules JSON Schema cannot express: weak Ed25519 keys would let anyone forge signatures.
    if (!isUsableEd25519PublicKeyHex(cfg.discord.publicKey)) issues.push({ path: "/discord/publicKey", keyword: "weak-key" });
    cfg.gateway?.publicKeys.forEach((k, i) => {
      if (!isUsableEd25519PublicKeyHex(k)) issues.push({ path: `/gateway/publicKeys/${i}`, keyword: "weak-key" });
    });
  }
  if (issues.length > 0) throw new ConfigError(issues);
  return {
    discord: { ...cfg.discord },
    storage: { ...cfg.storage },
    ...(cfg.gateway
      ? { gateway: { publicKeys: [...cfg.gateway.publicKeys], toleranceSec: cfg.gateway.toleranceSec ?? DEFAULT_TOLERANCE_SEC } }
      : {}),
  };
}
