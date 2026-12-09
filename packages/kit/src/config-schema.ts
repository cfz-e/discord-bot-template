/**
 * Helpers for config-schema v1 (discord-bot-spec `spec/config-schema/v1.md`): build the bot's
 * `config.schema.json` from code, and validate a configuration against the same object at run time,
 * so the published schema and the bot's own validation cannot drift apart.
 */

export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

export type PlatformFilledSource =
  | "discord.application.id"
  | "discord.application.verify_key"
  | "discord.bot_token"
  | "discord.oauth.redirect_uri"
  | "deployment.public_url"
  | "gateway.public_keys";

export type GenerateKind = "random-32" | "versioned-key-32";

/** The subset of JSON Schema that {@link validateConfig} understands. */
export interface JsonSchema {
  $schema?: string;
  title?: string;
  description?: string;
  type?: "object" | "array" | "string" | "integer" | "number" | "boolean";
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  enum?: (string | number | boolean | null)[];
  const?: string | number | boolean | null;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  examples?: unknown[];
  "x-secret"?: true;
  "x-generate"?: GenerateKind;
  "x-platform-filled"?: PlatformFilledSource;
  /** Feature switch (§9): only on a boolean with a boolean default, never with the other x- annotations. */
  "x-toggle"?: true;
}

export const PATTERNS = {
  /** Discord snowflake: 1–20 decimal digits, not all zeros. */
  snowflake: "^(?=[0-9]*[1-9])[0-9]{1,20}$",
  /** 32 bytes as lowercase hex (Ed25519 public keys). */
  hex32: "^[0-9a-f]{64}$",
  /** 32 bytes as standard base64 with padding (x-generate random-32). */
  base64Of32: "^[A-Za-z0-9+/]{43}=$",
  httpsOrigin: "^https://[^/]+$",
} as const;

/** Marks a field as secret (§3). */
export function secret<S extends JsonSchema>(schema: S): S & { "x-secret": true } {
  return { ...schema, "x-secret": true };
}

/** A secret the deployer generates (§4). */
export function generated<S extends JsonSchema>(kind: GenerateKind, schema: S): S & { "x-secret": true; "x-generate": GenerateKind } {
  return { ...schema, "x-secret": true, "x-generate": kind };
}

/** A value the deployer fills from a well-known source (§5). `discord.bot_token` is also marked secret. */
export function platformFilled<S extends JsonSchema>(source: PlatformFilledSource, schema: S): S & { "x-platform-filled": PlatformFilledSource } {
  return { ...schema, "x-platform-filled": source, ...(source === "discord.bot_token" ? { "x-secret": true as const } : {}) };
}

export interface ConfigIssue {
  /** JSON Pointer of the failing value, e.g. "/discord/publicKey". */
  path: string;
  /** The JSON Schema keyword that failed. Never contains the value. */
  keyword: string;
}

const ANNOTATIONS = new Set(["$schema", "title", "description", "default", "examples", "x-secret", "x-generate", "x-platform-filled", "x-toggle"]);
const KNOWN = new Set([
  ...ANNOTATIONS, "type", "properties", "required", "additionalProperties", "items", "minItems", "maxItems",
  "uniqueItems", "minLength", "maxLength", "pattern", "enum", "const", "minimum", "maximum",
]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const regexCache = new Map<string, RegExp>();
const regex = (p: string) => {
  let r = regexCache.get(p);
  if (!r) regexCache.set(p, (r = new RegExp(p, "u")));
  return r;
};
const pointer = (base: string, key: string | number) => `${base}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;

function typeOk(type: NonNullable<JsonSchema["type"]>, v: unknown): boolean {
  switch (type) {
    case "object": return isObject(v);
    case "array": return Array.isArray(v);
    case "string": return typeof v === "string";
    case "integer": return typeof v === "number" && Number.isInteger(v);
    case "number": return typeof v === "number" && Number.isFinite(v);
    case "boolean": return typeof v === "boolean";
  }
}

/**
 * `x-toggle` (§9) does not change validation, but the subschema that carries it has to be a boolean
 * with a boolean default and none of the other x- annotations. A schema that breaks this is a mistake
 * in the bot, so it throws like an unsupported keyword instead of being reported as a config issue.
 */
function checkToggle(schema: JsonSchema): void {
  if (!Object.hasOwn(schema, "x-toggle")) return;
  const ok = schema["x-toggle"] === true && schema.type === "boolean" && typeof schema.default === "boolean" &&
    !["x-secret", "x-generate", "x-platform-filled"].some((k) => Object.hasOwn(schema, k));
  if (!ok) throw new Error("validateConfig: x-toggle must be true, on a boolean with a boolean default, without x-secret, x-generate or x-platform-filled");
}

/**
 * Validates `value` against `schema` (the subset of JSON Schema in {@link JsonSchema}; any other
 * keyword throws, so an unsupported rule can never be skipped silently). Issues carry only the
 * location and keyword, never values, so they are safe to log even for secrets.
 */
export function validateConfig(schema: JsonSchema, value: unknown, path = ""): ConfigIssue[] {
  for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error(`validateConfig: unsupported keyword ${k}`);
  checkToggle(schema);
  const issues: ConfigIssue[] = [];
  const fail = (keyword: string, at = path) => issues.push({ path: at || "/", keyword });

  if (schema.type && !typeOk(schema.type, value)) {
    fail("type");
    return issues;
  }
  if (schema.const !== undefined && value !== schema.const) fail("const");
  if (schema.enum && !schema.enum.some((e) => e === value)) fail("enum");

  if (typeof value === "string") {
    const len = [...value].length;
    if (schema.minLength !== undefined && len < schema.minLength) fail("minLength");
    if (schema.maxLength !== undefined && len > schema.maxLength) fail("maxLength");
    if (schema.pattern !== undefined && !regex(schema.pattern).test(value)) fail("pattern");
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) fail("minimum");
    if (schema.maximum !== undefined && value > schema.maximum) fail("maximum");
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail("minItems");
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail("maxItems");
    if (schema.uniqueItems) {
      const seen = value.map((v) => JSON.stringify(v));
      if (new Set(seen).size !== seen.length) fail("uniqueItems");
    }
    if (schema.items) value.forEach((v, i) => issues.push(...validateConfig(schema.items!, v, pointer(path, i))));
  }
  if (isObject(value)) {
    // Own properties only: names such as "constructor", "toString" or "__proto__" exist on every object
    // through the prototype chain and must neither satisfy `required` nor pass as a declared property.
    for (const r of schema.required ?? []) if (!Object.hasOwn(value, r)) fail("required", pointer(path, r));
    for (const [k, v] of Object.entries(value)) {
      const sub = schema.properties && Object.hasOwn(schema.properties, k) ? schema.properties[k] : undefined;
      if (sub) issues.push(...validateConfig(sub, v, pointer(path, k)));
      else if (schema.additionalProperties === false) fail("additionalProperties", pointer(path, k));
      else if (isObject(schema.additionalProperties)) issues.push(...validateConfig(schema.additionalProperties, v, pointer(path, k)));
    }
  }
  return issues;
}

/** Thrown by a bot's createApp for an invalid configuration. The message lists locations only. */
export class ConfigError extends Error {
  readonly issues: ConfigIssue[];
  constructor(issues: ConfigIssue[]) {
    super(`invalid configuration: ${issues.map((i) => `${i.path} (${i.keyword})`).join(", ")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}
