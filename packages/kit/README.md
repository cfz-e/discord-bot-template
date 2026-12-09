# discord-bot-kit

Small helpers for Discord bots that follow [discord-bot-spec](https://github.com/cfz-e/discord-bot-spec) v1. Web standard APIs only, so the code can be bundled into a js-module bot. No dependencies.

> **Status.** The kit currently travels **with the template**: every bot created from the template gets its own copy in `packages/kit/`, an npm workspace package (`"private": true`). Once several bots use it, the kit will be extracted into its own repository and published to npm, so that a fix (for example in signature verification) reaches every bot through a dependency update instead of by hand.

## Rules that keep the extraction trivial

- The bot imports the kit **only by package name**: `import { verifyInteractionRequest } from "discord-bot-kit"`, never `../packages/kit/...`. The root `package.json` depends on `"discord-bot-kit": "*"`, which npm resolves to this workspace. (`test/boundaries.test.ts` in the bot enforces this.)
- The kit imports **only its own modules** (`./x.js`): never the bot, never another package, and it has no dependencies. (`test/boundary.test.ts` enforces this.)
- The bot's build bundles the kit into `dist/bundle.mjs`, so deployers never see the difference.

## Extracting the kit later

1. Move `packages/kit/` to its own repository (with `git subtree split --prefix=packages/kit` to keep history, or as a plain copy).
2. There: add a build that emits JavaScript and `.d.ts` (for example `tsc` to `dist/`), point `exports` at the build output (`{ "types": "./dist/index.d.ts", "import": "./dist/index.js" }`), remove `"private": true`, and publish (for example under an npm scope).
3. In each bot: delete `packages/kit/`, remove `"workspaces"` from `package.json`, change the dependency from `"discord-bot-kit": "*"` to the published version (with the scope, if any, in both the dependency and `import` lines; a scope is the only reason bot code would change), and run `npm install`.
4. The bot's tests, build and bundle stay as they are: esbuild bundles the published package exactly as it bundled the workspace.

Until then, keep changes here generic and covered by `test/`, so the extraction is a copy.

## Contents

| Module | Provides | Spec |
|---|---|---|
| `ed25519.ts` | `verifyEd25519` (signature over `timestamp + raw body`, optional time window), `isUsableEd25519PublicKeyHex` (rejects small-order and non-canonical keys) | gateway protocol v1 §1.1 |
| `interactions.ts` | `verifyInteractionRequest(req, { publicKeyHex })`, `pong()`, `reply()`, `deferReply()`, `interactionUser()`, interaction and response type constants | Discord Interactions |
| `gateway.ts` | `verifyGatewayRequest(req, opts)`: signature, time window, version, `app_id`, event id in one call; `checkGatewayEventId` (recomputes content-based ids, checks the form `{app_id}:{type}:{session}:{seq}` of the session-based ids of `GUILD_MEMBER_ADD` and the reaction events), `deriveGatewayEventId` (content-based types only); `GATEWAY_EVENT_TYPES`, `GATEWAY_SESSION_EVENT_TYPES` | gateway protocol v1 §2–§4 |
| `commands.ts` | `registerCommands({ applicationId, botToken, commands, guildId? })` (bulk overwrite), command types | Discord application commands |
| `rest.ts` | `createDiscordRest({ botToken })`; errors carry `status` and, for 429 (Retry-After, or 5 seconds without one) and for 5xx that send Retry-After, `retryAfterSeconds` of at least 1 (js-module delayed redelivery). A 5xx without the header carries none, so it counts as an ordinary failed delivery. Error messages name the route without ids or interaction tokens | js-module v1 §3.2 |
| `requirements.ts` | `Requirements` type (with `GatewayRule` and `GatewayTracking` for `gateway.rules` / `gateway.tracking`), `defineRequirements`, `PERMISSION_BITS` / `permissionsBitfield`, `GatewayIntents` | requirements v1, gateway filter rules v1 §1, §5 |
| `config-schema.ts` | `secret()`, `generated()`, `platformFilled()`, `PATTERNS`, and `validateConfig(schema, value)`: validates with the same schema object that is published, reporting location + keyword only (never values) | config-schema v1 |
| `js-module.ts` | `Ports` (with the optional `renderPage` port and `RenderedPage`), `App` (`fetch(req, ctx?)` with `RequestContext` for `ctx.waitUntil`), `Job`, `SqlExecutor`, `Logger` types | js-module v1 §3–§4 |
| `http.ts` | `json()`, `textResponse()`, `readBody()` (size-limited raw bytes), `parseJsonBytes()` | |

`validateConfig` implements a subset of JSON Schema (`type`, `properties`, `required`, `additionalProperties`, `items`, length, range, `pattern`, `enum`, `const`, `uniqueItems`). It throws on any other keyword, so a rule can never be skipped silently. Property names are matched as own properties only, so a key such as `constructor` or `__proto__` is an additional property like any other. The annotations `x-secret`, `x-generate`, `x-platform-filled` and `x-toggle` do not change validation; an `x-toggle` (config-schema v1 §9) that is not `true` on a boolean with a boolean default, or that is combined with one of the other three, throws when the field is validated.

## Tests

```bash
npm test -w discord-bot-kit
```

`test/gateway-vectors.test.ts` runs the gateway protocol v1 conformance vectors, copied unchanged from the spec into `test/fixtures/` (see `test/fixtures/SOURCE.md`). The key pair in that file is published and TEST ONLY.

## License

MIT, as the repository.
