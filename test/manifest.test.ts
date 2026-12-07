import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrationEntry, permissionsBitfield } from "discord-bot-kit";
import { buildConfigSchema } from "../src/config.js";
import { buildRequirements } from "../src/requirements.js";
import { configSchemaChecks, newAjv, readJson, requirementsChecks } from "./fixtures/spec/helpers.mjs";

const root = new URL("../", import.meta.url);
const ajv = newAjv();
const validateRequirements = ajv.compile(readJson("spec/schemas/requirements/v1.json"));
const validateConfigSchema = ajv.compile(readJson("spec/schemas/config-schema/v1.json"));

async function migrations() {
  const names = readdirSync(new URL("migrations/", root)).filter((f) => f.endsWith(".sql")).sort();
  return Promise.all(names.map((n) => migrationEntry(`migrations/${n}`, readFileSync(new URL(`migrations/${n}`, root), "utf8"))));
}

describe.each([{ gateway: true }, { gateway: false }])("generated files, gateway=$gateway", (features) => {
  it("requirements.json and config.schema.json pass the spec schemas and deployer checks", async () => {
    const req = buildRequirements({ version: "1.2.3", migrations: await migrations(), features });
    const cfg = buildConfigSchema(features);
    expect(validateRequirements(req), ajv.errorsText(validateRequirements.errors)).toBe(true);
    expect(validateConfigSchema(cfg), ajv.errorsText(validateConfigSchema.errors)).toBe(true);
    expect(configSchemaChecks(cfg)).toEqual([]);
    expect(requirementsChecks(req, cfg)).toEqual([]);
  });
});

describe("requirements content", () => {
  it("lists the migrations with the spec's checksum rule", async () => {
    const req = buildRequirements({ version: "1.2.3", migrations: await migrations(), features: { gateway: true } });
    const listed = req.sql!.migrations;
    expect(listed.map((m) => m.name)).toContain("0001_init.sql");
    for (const m of listed) {
      const content = readFileSync(new URL(m.path, root), "utf8").replace(/\r\n/g, "\n");
      expect(m.sha256).toBe(createHash("sha256").update(content).digest("hex"));
    }
  });

  it("with Gateway: bot user with minimal permissions, queue, schedule, mention-only filter", async () => {
    const req = buildRequirements({ version: "1.2.3", migrations: [], features: { gateway: true } });
    expect(req.discord?.install.guild).toEqual({
      scopes: ["bot", "applications.commands"],
      permissions: ["VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY"],
    });
    expect(permissionsBitfield(req.discord!.install.guild!.permissions!)).toBe(String(1024 + 2048 + 65536));
    expect(req.discord?.install.user).toEqual({ scopes: ["applications.commands"] });
    expect(req.gateway).toEqual({ protocol: 1, events: ["MESSAGE_CREATE"], intents: 512, filter: { reasons: ["mention"] } });
    expect(req.queue && req.schedule).toBeTruthy();
    expect(req.http.routes.map((r) => r.role)).toEqual(["discord-interactions", "gateway-events"]);
  });

  it("without Gateway: slash commands only, no bot user, no queue", async () => {
    const req = buildRequirements({ version: "1.2.3", migrations: [], features: { gateway: false } });
    expect(req.discord?.install.guild).toEqual({ scopes: ["applications.commands"] });
    expect(req.gateway ?? req.queue ?? req.schedule).toBeUndefined();
    expect(req.http.routes.map((r) => r.path)).toEqual(["/interactions"]);
    expect(JSON.stringify(buildConfigSchema({ gateway: false }))).not.toContain("gateway.public_keys");
  });
});
