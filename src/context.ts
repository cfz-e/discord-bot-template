import type { Logger, Ports, SqlExecutor } from "discord-bot-kit";
import type { Config } from "./config.js";

/** What handlers get: the parsed configuration and the ports, with required ones checked. */
export interface Context {
  config: Config;
  sql: SqlExecutor;
  enqueue: NonNullable<Ports["enqueue"]> | undefined;
  now: () => number;
  logger: Logger;
  fetch: typeof fetch;
}
