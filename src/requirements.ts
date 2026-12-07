import {
  GATEWAY_PROTOCOL_VERSION,
  GatewayIntents,
  IntegrationType,
  REQUIREMENTS_SCHEMA_URL,
  defineRequirements,
  type GuildInstall,
  type Migration,
  type Requirements,
} from "discord-bot-kit";
import { COMMANDS } from "./commands.js";
import { FEATURES, type Features } from "./features.js";
import { MAX_ENQUEUE_DELAY_SECONDS, MAX_JOB_PAYLOAD_BYTES, MIN_JOB_ATTEMPTS, MIN_JOB_MINUTES, SCHEDULE_CRON } from "./limits.js";
import { routes } from "./routes.js";

/**
 * requirements.json (requirements v1), built from the constants the code uses. The build script
 * (scripts/build.mjs) adds the version and the migration list, then writes dist/requirements.json.
 */
export function buildRequirements(opts: { version: string; migrations: Migration[]; features?: Features }): Requirements {
  const features = opts.features ?? FEATURES;
  const commandsSupportUserInstall = COMMANDS.some((c) => (c.integration_types as readonly number[]).includes(IntegrationType.USER_INSTALL));

  // Guild install: with Gateway the bot posts messages itself, so it needs a bot user and these
  // permissions (replying uses a message reference, which needs READ_MESSAGE_HISTORY). Without it,
  // slash commands alone need no bot user.
  const guild: GuildInstall = features.gateway
    ? { scopes: ["bot", "applications.commands"], permissions: ["VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY"] }
    : { scopes: ["applications.commands"] };

  return defineRequirements({
    $schema: REQUIREMENTS_SCHEMA_URL,
    v: 1,
    kind: "js-module",
    version: opts.version,
    http: { routes: routes(features) },
    sql: { dialect: "sqlite", batchAtomic: true, migrations: opts.migrations },
    ...(features.gateway
      ? {
          queue: {
            delivery: "at-least-once",
            maxDelaySeconds: MAX_ENQUEUE_DELAY_SECONDS,
            maxPayloadBytes: MAX_JOB_PAYLOAD_BYTES,
            minJobMinutes: MIN_JOB_MINUTES,
            minAttempts: MIN_JOB_ATTEMPTS,
          },
          schedule: { cron: SCHEDULE_CRON },
          gateway: {
            protocol: GATEWAY_PROTOCOL_VERSION,
            events: ["MESSAGE_CREATE"],
            // Messages that mention the bot carry their content without the privileged MESSAGE_CONTENT intent.
            intents: GatewayIntents.GUILD_MESSAGES,
            filter: { reasons: ["mention"] },
          },
        } as const
      : {}),
    discord: {
      install: {
        guild,
        ...(commandsSupportUserInstall ? { user: { scopes: ["applications.commands"] } } : {}),
      },
    },
  });
}
