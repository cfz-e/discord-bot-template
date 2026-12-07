/**
 * Template switch. `true`: the bot also replies when someone @-mentions it, which needs Gateway events
 * (delivered by the deployment platform's forwarder), a bot user in the server, a job queue and a
 * schedule. `false`: a bot that only answers slash commands.
 *
 * requirements.json, config.schema.json and the routes all follow this constant.
 */
export const GATEWAY_ENABLED: boolean = true;

export interface Features {
  gateway: boolean;
}

export const FEATURES: Features = { gateway: GATEWAY_ENABLED };
