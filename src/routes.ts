import type { Route } from "discord-bot-kit";
import type { Features } from "./features.js";

/** Every HTTP route the bot serves. Used by the router in app.ts and published in requirements.json. */
export function routes(features: Features): Route[] {
  return [
    { path: "/interactions", methods: ["POST"], role: "discord-interactions" },
    ...(features.gateway ? [{ path: "/gateway-events", methods: ["POST"], role: "gateway-events" } satisfies Route] : []),
  ];
}
