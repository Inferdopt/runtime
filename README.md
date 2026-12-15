# inferdopt runtime

The runtime runs the business apps that inferdopt builds: their screens, their data and every connection they make to the outside. Each organization gets one runtime and one PostgreSQL database.

This is our main repository for the runtime, and we develop it here in the open. The code is moving over from our private monorepo piece by piece. [ROADMAP.md](ROADMAP.md) shows what is here and what comes next.

## What lives where

| | Where | License |
|---|---|---|
| Runtime: apps, data, the door to the outside | this repository | AGPL-3.0 |
| Running it yourself | [self-host](https://github.com/inferdopt/self-host) | Apache-2.0 |
| Building apps (the Factory), our cloud | private, at inferdopt | – |

Your apps and your data never depend on the private part. The runtime keeps running without it.

## Questions, bugs, security

- Use issues for bugs and questions. We answer every one ourselves.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).
