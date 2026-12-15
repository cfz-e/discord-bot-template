# discord-bot-template

A minimal Discord bot that follows [discord-bot-spec](https://github.com/cfz-e/discord-bot-spec) v1 (`kind: "js-module"`). Use it as a starting point: click **Use this template** on GitHub, rename, write your commands, push a tag. The release workflow publishes the bot; a deployment platform that implements the spec runs it.

What you get:

- `/ping`: a slash command over Discord's Interactions endpoint (Ed25519 signature check, ephemeral reply, a counter in SQL).
- An optional Gateway example: when someone @-mentions the bot, it replies. The bot declares which events it wants as a filter rule in `requirements.json`; they arrive from the platform's forwarder as signed [gateway protocol v1](https://github.com/cfz-e/discord-bot-spec/blob/master/spec/gateway-protocol/v1.md) requests, are queued, and answered by a job, with deduplication by event id: the job records the id once the reply is sent, and sends the reply with a nonce so that Discord drops a repeat when a delivery is retried in between.
- A build that generates `dist/requirements.json` and `dist/config.schema.json` from the code, and a self-contained `dist/bundle.mjs`.
- `packages/kit/`: the helpers the bot uses, as an npm workspace package named `discord-bot-kit` (see [packages/kit/README.md](packages/kit/README.md)).

The bot uses Web standard APIs only (js-module v1 §1): no Node APIs, no environment variables, no files. Configuration arrives through `createApp(config, ports)`; SQL, the queue, the clock and the logger are ports the runtime provides.

## Layout

```
src/
  app.ts            createApp(config, ports) → fetch / handleJob / handleScheduled
  commands.ts       slash command definitions
  ping.ts           /ping
  interactions.ts   POST /interactions
  gateway.ts        POST /gateway-events, the mention-reply job, pruning of event ids
  config.ts         config.schema.json built from code, and the runtime validation that uses it
  requirements.ts   requirements.json built from code constants
  limits.ts         the constants requirements.json publishes (queue limits, cron)
  routes.ts         HTTP routes (router and requirements.json share them)
  features.ts       GATEWAY_ENABLED switch
migrations/         forward-only SQL migrations (SQLite)
packages/kit/       discord-bot-kit: reusable helpers (workspace package, own tests)
scripts/            build, dist check, command registration
test/               bot tests (spec schemas and checks come from the discord-bot-spec package)
```

## Create a new bot from this template

You need Node.js 22.13 or later and git: `npm install` fetches `discord-bot-spec` from GitHub at the commit pinned in `package.json`, so you also need read access to [cfz-e/discord-bot-spec](https://github.com/cfz-e/discord-bot-spec).

1. **Use this template** on GitHub (or copy the repository).
2. Rename before you install: `name` and `version` in `package.json` (the version is published in `requirements.json`). Then `npm install`, so that `package-lock.json` gets the new name too. This README explains the template; replace it with your bot's own.
3. Decide on Gateway events in `src/features.ts`:
   - `GATEWAY_ENABLED = true` (default): the bot reacts to messages that mention it. Needs a bot user in the server, a queue and a schedule; the generated files declare all of that.
   - `false`: slash commands only. `/gateway-events`, the queue, the schedule and the bot user disappear from the generated files. Keep `src/gateway.ts` and the `gateway_events` table: `src/app.ts` imports `src/gateway.ts`, and the tests run both modes, so deleting them breaks the typecheck, the build and the tests. With the switch off they are not used.
4. Write your features:
   - Commands: add them to `src/commands.ts` and handle them in `src/interactions.ts`. Answer within 3 seconds; for slow work return `deferReply()` and finish in a job. Finishing a deferred reply needs the interaction token, and js-module v1 forbids secrets such as tokens in job payloads: store the token in SQL (encrypted) and put only an id in the payload. The template has no example of this yet.
   - Gateway events: change `gateway.rules` and `intents` in `src/requirements.ts`, and the handling in `src/gateway.ts`. Each rule has a `name`, the `events` it applies to, and a `when` condition written in CEL ([gateway filter rules v1](https://github.com/cfz-e/discord-bot-spec/blob/master/spec/gateway-filter/v1.md)); the platform's forwarder delivers an event when a rule matches, with that rule's `name` as `reason`. Besides messages, rules can select members joining a server (`GUILD_MEMBER_ADD`, privileged `GUILD_MEMBERS` intent) and reactions (`MESSAGE_REACTION_ADD` / `MESSAGE_REACTION_REMOVE`, `GUILD_MESSAGE_REACTIONS` intent). Those events can arrive more than once with different ids, so handle them idempotently. Rules that need tracked threads or DM channels also declare `gateway.tracking`.
   - Database: add `migrations/NNNN_name.sql` files. Never edit a migration that was released; add a new one.
   - Configuration: add fields in `src/config.ts` with the kit helpers: `secret(...)`, `generated("random-32", ...)`, `platformFilled("discord.application.id", ...)`. The same schema validates the configuration at start-up.
   - Install information: `discord.install` in `src/requirements.ts`. List only the permissions your code needs; the platform turns them into an invite link.
   - Limits: if your jobs need more time, larger payloads or longer delays, change `src/limits.ts`; `requirements.json` follows.
5. `npm run check` (typecheck, tests, build). `dist/` now holds `bundle.mjs`, `requirements.json` and `config.schema.json`, already checked against the spec.

### Discord application

Create the application in the [Discord Developer Portal](https://discord.com/developers/applications) and give the bot token to the deployment platform; it fills the application ID, the Interactions public key and the Gateway signer keys itself (`x-platform-filled`), and generates `storage.userIdKey` (`x-generate`). With Gateway enabled, no privileged intent is needed: messages that mention the bot carry their content anyway.

discord-bot-spec v1 does not define how slash commands are registered, so register them yourself after a build. Put the token into the environment without typing it on a command line (it would end up in your shell history), for example from a password manager or with a prompt that does not echo:

```bash
read -rs DISCORD_BOT_TOKEN && export DISCORD_BOT_TOKEN
```

```bash
DISCORD_APPLICATION_ID=<id> DISCORD_GUILD_ID=<test guild, optional> npm run register-commands
```

```bash
unset DISCORD_BOT_TOKEN
```

Never write the token into a file in the repository.

## Release

```bash
npm version 0.2.0
```

```bash
git push --follow-tags
```

Pushing a `vX.Y.Z` tag runs `.github/workflows/release.yml`: it checks that the tag matches `package.json`, runs typecheck, tests and build, and creates a GitHub Release with:

| Asset | What it is |
|---|---|
| `<name>-<version>.tgz` | The package as `npm pack` produces it (js-module v1 §2): bundle, both JSON files, migrations |
| `bundle.mjs` | Self-contained ES module exporting `createApp` |
| `requirements.json` | What the bot needs: routes, SQL, queue, schedule, Gateway, install scopes and permissions |
| `config.schema.json` | The bot's configuration, with `x-secret` / `x-generate` / `x-platform-filled` |
| `SHA256SUMS` | Checksums of the files above |

The workflow **only publishes**. It never deploys and holds no deployment credentials. A version with a hyphen (`v1.0.0-rc.1`) is marked as a pre-release. `.github/workflows/ci.yml` runs the same checks on every push and pull request.

To publish to npm as well, remove `"private": true` from `package.json` and add an `npm publish` step; the package layout already follows js-module v1.

## Deployment

Deployment is the job of a platform that implements discord-bot-spec. Given a release, it reads `requirements.json` and `config.schema.json` without running the bot, provisions SQLite, the queue and the schedule, fills and validates the configuration, applies migrations, loads `bundle.mjs`, points the Discord Interactions URL at `/interactions`, delivers Gateway events to `/gateway-events`, and can build the invite link from `discord.install`. Nothing in this repository is specific to one platform.

There is no publicly available platform yet. To see your bot run, use the single-machine runtime in the specification repository, [`runtimes/node`](https://github.com/cfz-e/discord-bot-spec/tree/main/runtimes/node): it is the deployer, the runtime and the Gateway forwarder in one Node.js process. Its status is Draft and it is untested against the real Discord API. It runs from a checkout of the specification repository (it is not part of the `discord-bot-spec` package that `npm install` fetches) and needs Node.js `^22.16.0 || >=24`. Point it at an unpacked release `.tgz` (or the output of `npm pack`) and give it a public HTTPS URL, for example through a tunnel, for the Interactions endpoint; its README lists the options.

## Tests

`npm test` runs the bot tests and the kit tests:

- `test/ping.test.ts`: the `/ping` flow end to end through `app.fetch`, with real SQLite (`node:sqlite`, so Node 22.13 or later) and the real migrations; signature failures, wrong application, routing.
- `test/gateway.test.ts`: signed Gateway events, queueing, the reply job, deduplication, rate limits, pruning.
- `test/config.test.ts`: the configuration passes the published schema and the bot's own validation, and broken values are rejected by both.
- `test/manifest.test.ts`: the generated JSON files pass the spec's schemas and deployer checks, with and without Gateway.
- `test/gateway-rules.test.ts`: the Gateway filter rules pass the spec's checks, and the spec's reference evaluator delivers exactly the mentions among the spec's filter test vectors.
- `test/boundaries.test.ts`: the bot imports the kit only as `discord-bot-kit`, never by path.
- `packages/kit/test/`: verification against the spec's gateway protocol test vectors (including the session-based event ids of member and reaction events), Interactions verification, response helpers, command registration, requirements and config schema helpers.

The kit also has a boundary test: it may import only its own modules, never the bot or another package.

Keys used in tests are generated per run, except the published TEST ONLY key pair in the spec's test vectors.

## License

[MIT](LICENSE)
