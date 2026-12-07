import { bytesToHex, interactionUser, reply, type Interaction } from "discord-bot-kit";
import type { Context } from "./context.js";

const keyCache = new Map<string, Promise<CryptoKey>>();

function hmacKey(base64Key: string): Promise<CryptoKey> {
  let k = keyCache.get(base64Key);
  if (!k) {
    const raw = Uint8Array.from(atob(base64Key), (c) => c.charCodeAt(0));
    k = crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(base64Key, k);
  }
  return k;
}

/** Opaque per-user key: HMAC-SHA-256(storage.userIdKey, user id). The database never sees raw user ids. */
export async function userKey(ctx: Context, userId: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(ctx.config.storage.userIdKey), new TextEncoder().encode(userId));
  return bytesToHex(new Uint8Array(sig));
}

/** /ping: counts the caller's pings in the demo table and answers with an ephemeral message. */
export async function handlePing(interaction: Interaction, ctx: Context): Promise<Response> {
  const user = interactionUser(interaction);
  if (!user) return reply("Pong!", { ephemeral: true });
  const { rows } = await ctx.sql.execute(
    `INSERT INTO ping_counts (user_key, count, last_ping_at) VALUES (?, 1, ?)
     ON CONFLICT (user_key) DO UPDATE SET count = count + 1, last_ping_at = excluded.last_ping_at
     RETURNING count`,
    [await userKey(ctx, user.id), ctx.now()],
  );
  const count = Number(rows[0]?.count ?? 1);
  return reply(`Pong! You have pinged me ${count} time${count === 1 ? "" : "s"}.`, { ephemeral: true });
}
