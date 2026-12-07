import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { bytesToHex, type Job, type Logger, type Ports, type SqlExecutor } from "discord-bot-kit";

const root = new URL("../", import.meta.url);

/** In-memory SQLite with the bot's migrations applied, exposed as the js-module `sql` port. */
export function sqliteWithMigrations(): { sql: SqlExecutor; db: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const f of readdirSync(new URL("migrations/", root)).filter((n) => n.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(`migrations/${f}`, root), "utf8"));
  }
  const sql: SqlExecutor = {
    async execute(text, params = []) {
      const stmt = db.prepare(text);
      // Statements that produce rows: reads, and writes with RETURNING (one row per changed row).
      if (/^\s*(SELECT|WITH)\b/i.test(text) || /\bRETURNING\b/i.test(text)) {
        const rows = (stmt.all(...(params as never[])) as Record<string, unknown>[]).map((r) => ({ ...r }));
        return { rows, changes: /\bRETURNING\b/i.test(text) ? rows.length : 0 };
      }
      const r = stmt.run(...(params as never[]));
      return { rows: [], changes: Number(r.changes) };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        for (const s of statements) db.prepare(s.sql).run(...((s.params ?? []) as never[]));
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return { sql, db };
}

export interface TestKey {
  publicKeyHex: string;
  sign(message: string): Promise<string>;
}

/** A fresh Ed25519 key pair for one test run (never a key from anywhere else). */
export async function newTestKey(): Promise<TestKey> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    publicKeyHex: bytesToHex(raw),
    async sign(message) {
      return bytesToHex(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(message))));
    },
  };
}

export function randomBase64Key(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}

export const APP_ID = "100000000000000001";
export const FAKE_BOT_TOKEN = "test-token-not-a-real-token";

export function testConfig(opts: { interactionsKey: string; gatewayKey?: string }): Record<string, unknown> {
  return {
    discord: { applicationId: APP_ID, publicKey: opts.interactionsKey, botToken: FAKE_BOT_TOKEN },
    storage: { userIdKey: randomBase64Key() },
    ...(opts.gatewayKey ? { gateway: { publicKeys: [opts.gatewayKey] } } : {}),
  };
}

export interface LogEntry {
  level: string;
  message: string;
  fields?: Record<string, unknown>;
}

export function testPorts(sql: SqlExecutor, nowMs: () => number, extra: Partial<Ports> = {}): { ports: Ports; jobs: Job[]; logs: LogEntry[] } {
  const jobs: Job[] = [];
  const logs: LogEntry[] = [];
  const logger: Logger = { log: (level, message, fields) => logs.push({ level, message, ...(fields ? { fields } : {}) }) };
  const ports: Ports = {
    sql,
    now: nowMs,
    logger,
    enqueue: async (job) => {
      jobs.push(structuredClone(job));
    },
    fetch: async () => {
      throw new Error("unexpected outbound fetch");
    },
    ...extra,
  };
  return { ports, jobs, logs };
}
