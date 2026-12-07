// Build-time entry point (scripts/build.mjs): everything needed to generate the two JSON files.
// Not part of the published bundle.
export { buildConfigSchema } from "./config.js";
export { buildRequirements } from "./requirements.js";
export { migrationEntry } from "discord-bot-kit";
