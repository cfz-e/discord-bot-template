// Checks the build output: discord-bot-spec's package check (exports, both JSON files against the
// spec schemas and deployer checks, migrations and their checksums), plus this template's own rule
// that the bundle exports createApp.
import { fileURLToPath } from "node:url";
import { checkPackage } from "discord-bot-spec/tools";

const root = new URL("../", import.meta.url);
const { errors } = checkPackage({ root: fileURLToPath(root) });

const mod = await import(new URL("dist/bundle.mjs", root).href);
if (typeof mod.createApp !== "function") errors.push("dist/bundle.mjs does not export createApp");

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("dist/ ok: bundle.mjs, requirements.json, config.schema.json");
