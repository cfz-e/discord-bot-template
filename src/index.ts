// Package entry point (js-module v1 §2): `createApp` is what runtimes use. The other exports serve the
// command-registration script.
export { createApp } from "./app.js";
export { COMMANDS } from "./commands.js";
export { registerCommands } from "discord-bot-kit";
