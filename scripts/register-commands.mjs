// Registers the bot's slash commands with Discord (bulk overwrite). Run after `npm run build`.
// Deployment platforms may do this for you; this script is for running it by hand.
//
//   DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... [DISCORD_GUILD_ID=...] npm run register-commands
//
// The token is read from the environment only; it is never printed or written anywhere.
import { COMMANDS, registerCommands } from "../dist/bundle.mjs";

const { DISCORD_APPLICATION_ID: applicationId, DISCORD_BOT_TOKEN: botToken, DISCORD_GUILD_ID: guildId } = process.env;
if (!applicationId || !botToken) {
  console.error("Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN (and optionally DISCORD_GUILD_ID).");
  process.exit(1);
}
const count = await registerCommands({ applicationId, botToken, commands: COMMANDS, ...(guildId ? { guildId } : {}) });
console.log(`registered ${count} command(s) ${guildId ? `in guild ${guildId}` : "globally"}`);
