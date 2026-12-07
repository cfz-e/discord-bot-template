import { ApplicationCommandType, IntegrationType, InteractionContextType, type ApplicationCommand } from "discord-bot-kit";

/** Slash commands of the bot. Register them with `npm run register-commands` (see README). */
export const COMMANDS = [
  {
    name: "ping",
    description: "Check that the bot is alive",
    type: ApplicationCommandType.CHAT_INPUT,
    integration_types: [IntegrationType.GUILD_INSTALL, IntegrationType.USER_INSTALL],
    contexts: [InteractionContextType.GUILD, InteractionContextType.BOT_DM, InteractionContextType.PRIVATE_CHANNEL],
  },
] as const satisfies readonly ApplicationCommand[];
