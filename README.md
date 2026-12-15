# inferdopt runtime

The runtime runs the business apps that inferdopt builds: their screens, their data, their permissions and every connection to other systems. Each company gets its own runtime and its own PostgreSQL database.

Our goal: you can run your apps and your data without us, yourself or with your IT partner. We aren't there yet. Today the runtime still relies on the inferdopt platform. [ROADMAP.md](ROADMAP.md) shows the steps that remove that dependency.

We develop the runtime here in the open. The code is moving over from our private repository piece by piece.

## What lives where

| | Where | License |
|---|---|---|
| Runtime: runs the apps | this repository | AGPL-3.0 |
| Running it yourself | [self-host](https://github.com/Inferdopt/self-host) | Apache-2.0 |
| Designing and building apps, our cloud | private, at inferdopt | – |

## Questions, bugs, security

- Open an issue for bugs and questions. We answer every one ourselves.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).
