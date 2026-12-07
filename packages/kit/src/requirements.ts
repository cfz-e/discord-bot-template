/**
 * Types and helpers for requirements v1 (discord-bot-spec `spec/requirements/v1.md`). A bot builds
 * its requirements object from the constants its code uses, and its build writes it to
 * `dist/requirements.json`.
 */

import type { GatewayEventType } from "./gateway.js";

export const REQUIREMENTS_SCHEMA_URL = "https://cfz-e.github.io/discord-bot-spec/schemas/requirements/v1.json";

export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
export type RouteRole = "discord-interactions" | "gateway-events" | "discord-oauth-callback";

export interface Route {
  path: string;
  methods: HttpMethod[];
  role?: RouteRole;
}

export interface Migration {
  name: string;
  path: string;
  sha256: string;
}

export interface GuildInstall {
  scopes: ("bot" | "applications.commands")[];
  permissions?: PermissionName[];
}

export interface UserInstall {
  scopes: ["applications.commands"];
}

export interface Requirements {
  $schema?: string;
  v: 1;
  kind: "js-module";
  version?: string;
  http: { routes: Route[] };
  sql?: { dialect: "sqlite"; batchAtomic: true; migrations: Migration[] };
  queue?: { delivery: "at-least-once"; maxDelaySeconds: number; maxPayloadBytes: number; minJobMinutes: number; minAttempts: number };
  schedule?: { cron: string };
  gateway?: {
    protocol: 1;
    intents: number;
    /** 1–32 rules, in evaluation order: the first match decides `reason` (gateway filter rules v1 §2). */
    rules: GatewayRule[];
    tracking?: GatewayTracking;
  };
  discord?: { install: { guild?: GuildInstall; user?: UserInstall } };
  [extension: `x-${string}`]: unknown;
}

/**
 * One filter rule (gateway filter rules v1 §1). The forwarder delivers an event when `when`, a CEL
 * expression over `t`, `d` and `bot`, evaluates to `true`, and sends `name` as the event's `reason`.
 */
export interface GatewayRule {
  /** `^[a-z][a-z0-9_-]{0,31}$`, unique within the rules. */
  name: string;
  /** Event types the rule applies to (gateway protocol v1 §2), without duplicates. */
  events: GatewayEventType[];
  /** CEL expression in the profile of gateway filter rules v1 §3, at most 2048 UTF-8 bytes. */
  when: string;
}

/** State the forwarder keeps for the rules (gateway filter rules v1 §5); each entry for at least `days` (1–365). */
export interface GatewayTracking {
  /** Fills `bot.threads`. Needs the GUILDS intent. */
  threads?: { days: number };
  /** Fills `bot.dm_channels`. Needs the DIRECT_MESSAGES intent. */
  dmChannels?: { days: number };
}

/**
 * Discord permission flag names and bit positions. Discord's documentation
 * (https://discord.com/developers/docs/topics/permissions) is authoritative.
 */
export const PERMISSION_BITS = {
  CREATE_INSTANT_INVITE: 0, KICK_MEMBERS: 1, BAN_MEMBERS: 2, ADMINISTRATOR: 3, MANAGE_CHANNELS: 4,
  MANAGE_GUILD: 5, ADD_REACTIONS: 6, VIEW_AUDIT_LOG: 7, PRIORITY_SPEAKER: 8, STREAM: 9,
  VIEW_CHANNEL: 10, SEND_MESSAGES: 11, SEND_TTS_MESSAGES: 12, MANAGE_MESSAGES: 13, EMBED_LINKS: 14,
  ATTACH_FILES: 15, READ_MESSAGE_HISTORY: 16, MENTION_EVERYONE: 17, USE_EXTERNAL_EMOJIS: 18,
  VIEW_GUILD_INSIGHTS: 19, CONNECT: 20, SPEAK: 21, MUTE_MEMBERS: 22, DEAFEN_MEMBERS: 23,
  MOVE_MEMBERS: 24, USE_VAD: 25, CHANGE_NICKNAME: 26, MANAGE_NICKNAMES: 27, MANAGE_ROLES: 28,
  MANAGE_WEBHOOKS: 29, MANAGE_GUILD_EXPRESSIONS: 30, USE_APPLICATION_COMMANDS: 31,
  REQUEST_TO_SPEAK: 32, MANAGE_EVENTS: 33, MANAGE_THREADS: 34, CREATE_PUBLIC_THREADS: 35,
  CREATE_PRIVATE_THREADS: 36, USE_EXTERNAL_STICKERS: 37, SEND_MESSAGES_IN_THREADS: 38,
  USE_EMBEDDED_ACTIVITIES: 39, MODERATE_MEMBERS: 40, VIEW_CREATOR_MONETIZATION_ANALYTICS: 41,
  USE_SOUNDBOARD: 42, CREATE_GUILD_EXPRESSIONS: 43, CREATE_EVENTS: 44, USE_EXTERNAL_SOUNDS: 45,
  SEND_VOICE_MESSAGES: 46, SET_VOICE_CHANNEL_STATUS: 48, SEND_POLLS: 49, USE_EXTERNAL_APPS: 50,
  PIN_MESSAGES: 51, BYPASS_SLOWMODE: 52,
} as const;

export type PermissionName = keyof typeof PERMISSION_BITS;

/** Permissions bitfield as the decimal string Discord uses (requirements v1 §8.1). */
export function permissionsBitfield(names: readonly PermissionName[]): string {
  let bits = 0n;
  for (const name of names) {
    const bit = PERMISSION_BITS[name] as number | undefined;
    if (bit === undefined) throw new Error(`unknown Discord permission ${String(name)}`);
    bits |= 1n << BigInt(bit);
  }
  return bits.toString();
}

/** Gateway intent bits (https://discord.com/developers/docs/events/gateway#gateway-intents). */
export const GatewayIntents = {
  GUILDS: 1 << 0,
  GUILD_MEMBERS: 1 << 1,
  GUILD_MESSAGES: 1 << 9,
  GUILD_MESSAGE_REACTIONS: 1 << 10,
  DIRECT_MESSAGES: 1 << 12,
  DIRECT_MESSAGE_REACTIONS: 1 << 13,
  MESSAGE_CONTENT: 1 << 15,
} as const;

/** Identity function that type-checks a requirements object. */
export function defineRequirements<R extends Requirements>(r: R): R {
  return r;
}
