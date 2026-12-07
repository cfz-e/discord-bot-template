// Checks the build output the way a deployer would: both JSON files against the discord-bot-spec
// schemas and deployer checks (copied into test/fixtures/spec/), the bundle exports createApp, and every
// migration listed is present with the right checksum.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { configSchemaChecks, newAjv, readJson, requirementsChecks } from "../test/fixtures/spec/helpers.mjs";

const root = new URL("../", import.meta.url);
const dist = (f) => JSON.parse(readFileSync(new URL(`dist/${f}`, root), "utf8"));
const errors = [];

const req = dist("requirements.json");
const cfg = dist("config.schema.json");
const ajv = newAjv();
for (const [name, schemaPath, doc] of [
  ["requirements.json", "spec/schemas/requirements/v1.json", req],
  ["config.schema.json", "spec/schemas/config-schema/v1.json", cfg],
]) {
  const validate = ajv.compile(readJson(schemaPath));
  if (!validate(doc)) errors.push(`${name}: ${ajv.errorsText(validate.errors)}`);
}
errors.push(...configSchemaChecks(cfg).map((e) => `config.schema.json: ${e}`));
errors.push(...requirementsChecks(req, cfg).map((e) => `requirements.json: ${e}`));

for (const m of req.sql?.migrations ?? []) {
  const content = readFileSync(new URL(m.path, root), "utf8").replace(/\r\n/g, "\n");
  if (createHash("sha256").update(content, "utf8").digest("hex") !== m.sha256) errors.push(`${m.path}: sha256 mismatch`);
}

const mod = await import(new URL("dist/bundle.mjs", root).href);
if (typeof mod.createApp !== "function") errors.push("dist/bundle.mjs does not export createApp");

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("dist/ ok: bundle.mjs, requirements.json, config.schema.json");
