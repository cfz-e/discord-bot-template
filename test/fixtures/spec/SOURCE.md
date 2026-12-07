# Fixture source

Copied from discord-bot-spec (MIT), so the tests check this bot against the published rules without
depending on the spec repository at test time:

| File here | File in discord-bot-spec |
|---|---|
| `schemas/requirements/v1.json` | `schemas/requirements/v1.json` |
| `schemas/config-schema/v1.json` | `schemas/config-schema/v1.json` |
| `helpers.mjs` | `test/helpers.mjs` (reference implementation of the deployer checks) |

Source: branch `feat/install-info` (adds `discord.install`), based on commit `c796f14`. The branch was
not committed when these files were copied; replace this line with the commit hash once it is.

`helpers.d.mts` is not copied: it only declares types for `helpers.mjs`.

When the spec changes, copy the files again and update the source above.
