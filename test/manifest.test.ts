import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { permissionsBitfield } from "discord-bot-kit";
import { readMigrations, validateConfigSchema, validateRequirements } from "discord-bot-spec/tools";
import { buildConfigSchema } from "../src/config.js";
import { buildRequirements } from "../src/requirements.js";

const root = new URL("../", import.meta.url);

/** The same list the build passes in: discord-bot-spec reads migrations/ (requirements v1 §4). */
function migrations() {
  return readMigrations(fileURLToPath(root));
}

describe.each([{ gateway: true }, { gateway: false }])("generated files, gateway=$gateway", (features) => {
  it("requirements.json and config.schema.json pass the spec schemas and deployer checks", () => {
    const req = buildRequirements({ version: "1.2.3", migrations: migrations(), features });
    const cfg = buildConfigSchema(features);
    expect(validateConfigSchema(cfg)).toEqual([]);
    expect(validateRequirements(req, cfg)).toEqual([]);
  });
});

describe("requirements content", () => {
  it("lists the migrations with the spec's checksum rule", () => {
    const req = buildRequirements({ version: "1.2.3", migrations: migrations(), features: { gateway: true } });
    const listed = req.sql!.migrations;
    expect(listed.map((m) => m.name)).toContain("0001_init.sql");
    for (const m of listed) {
      const content = readFileSync(new URL(m.path, root), "utf8").replace(/\r\n/g, "\n");
      expect(m.sha256).toBe(createHash("sha256").update(content).digest("hex"));
    }
  });

  it("with Gateway: bot user with minimal permissions, queue, schedule, one mention rule", async () => {
    const req = buildRequirements({ version: "1.2.3", migrations: [], features: { gateway: true } });
    expect(req.discord?.install.guild).toEqual({
      scopes: ["bot", "applications.commands"],
      permissions: ["VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY"],
    });
    expect(permissionsBitfield(req.discord!.install.guild!.permissions!)).toBe(String(1024 + 2048 + 65536));
    expect(req.discord?.install.user).toEqual({ scopes: ["applications.commands"] });
    expect(req.gateway).toMatchObject({ protocol: 1, intents: 1 + 512 });
    expect(req.gateway?.rules.map((r) => [r.name, r.events])).toEqual([["mention", ["MESSAGE_CREATE"]]]);
    expect(req.gateway?.tracking).toBeUndefined();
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
