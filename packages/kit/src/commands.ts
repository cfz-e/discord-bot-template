import { createDiscordRest } from "./rest.js";

/** Application command types and option types (https://discord.com/developers/docs/interactions/application-commands). */
export const ApplicationCommandType = { CHAT_INPUT: 1, USER: 2, MESSAGE: 3 } as const;
export const ApplicationCommandOptionType = {
  SUB_COMMAND: 1,
  SUB_COMMAND_GROUP: 2,
  STRING: 3,
  INTEGER: 4,
  BOOLEAN: 5,
  USER: 6,
  CHANNEL: 7,
  ROLE: 8,
  MENTIONABLE: 9,
  NUMBER: 10,
  ATTACHMENT: 11,
} as const;
/** Where a command can be installed: 0 = guild install, 1 = user install. */
export const IntegrationType = { GUILD_INSTALL: 0, USER_INSTALL: 1 } as const;
/** Where a command can be used: 0 = guild, 1 = DM with the bot, 2 = private channels (user installs). */
export const InteractionContextType = { GUILD: 0, BOT_DM: 1, PRIVATE_CHANNEL: 2 } as const;

export interface ApplicationCommandOption {
  type: (typeof ApplicationCommandOptionType)[keyof typeof ApplicationCommandOptionType];
  name: string;
  description: string;
  required?: boolean;
  choices?: { name: string; value: string | number }[];
  options?: ApplicationCommandOption[];
  [k: string]: unknown;
}

export interface ApplicationCommand {
  name: string;
  description: string;
  type?: (typeof ApplicationCommandType)[keyof typeof ApplicationCommandType];
  options?: ApplicationCommandOption[];
  integration_types?: (typeof IntegrationType)[keyof typeof IntegrationType][];
  contexts?: (typeof InteractionContextType)[keyof typeof InteractionContextType][];
  /** Permission bitfield as a decimal string, or null for everyone. */
  default_member_permissions?: string | null;
  nsfw?: boolean;
  name_localizations?: Record<string, string>;
  description_localizations?: Record<string, string>;
}

export interface RegisterCommandsOptions {
  applicationId: string;
  botToken: string;
  commands: readonly ApplicationCommand[];
  /** Register in one guild only (updates instantly; good for development). Omit for global commands. */
  guildId?: string;
  fetch?: typeof fetch;
}

const SNOWFLAKE_RE = /^\d{1,20}$/;

/**
 * Overwrites the application's commands with `commands` (Discord "bulk overwrite": commands missing
 * from the list are deleted). Returns the number of commands Discord now has.
 */
export async function registerCommands(opts: RegisterCommandsOptions): Promise<number> {
  if (!SNOWFLAKE_RE.test(opts.applicationId)) throw new Error("applicationId must be a snowflake");
  if (opts.guildId !== undefined && !SNOWFLAKE_RE.test(opts.guildId)) throw new Error("guildId must be a snowflake");
  const rest = createDiscordRest({ botToken: opts.botToken, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  const path = opts.guildId
    ? `/applications/${opts.applicationId}/guilds/${opts.guildId}/commands`
    : `/applications/${opts.applicationId}/commands`;
  const result = await rest.request<unknown[]>("PUT", path, opts.commands);
  return Array.isArray(result) ? result.length : 0;
}
