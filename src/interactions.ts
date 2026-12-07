import { InteractionType, pong, reply, textResponse, verifyInteractionRequest } from "discord-bot-kit";
import type { Context } from "./context.js";
import { handlePing } from "./ping.js";

/** POST /interactions: Discord's Interactions endpoint. */
export async function handleInteractionRequest(req: Request, ctx: Context): Promise<Response> {
  const verified = await verifyInteractionRequest(req, {
    publicKeyHex: ctx.config.discord.publicKey,
    nowSec: Math.floor(ctx.now() / 1000),
  });
  if (!verified.ok) {
    ctx.logger.log("warn", "interaction rejected", { reason: verified.reason });
    return textResponse(verified.status, "invalid request");
  }
  const interaction = verified.interaction;
  if (interaction.application_id !== ctx.config.discord.applicationId) return textResponse(403, "wrong application");

  switch (interaction.type) {
    case InteractionType.PING:
      return pong();
    case InteractionType.APPLICATION_COMMAND:
      switch (interaction.data?.name) {
        case "ping":
          return handlePing(interaction, ctx);
        default:
          return reply("Unknown command.", { ephemeral: true });
      }
    default:
      return textResponse(400, "unsupported interaction type");
  }
}
