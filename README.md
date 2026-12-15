# inferdopt runtime

The runtime runs the business apps that inferdopt builds: their screens, their data, their permissions and every connection to other systems. Each company gets its own runtime and its own PostgreSQL database.

Our goal: you can run your apps and your data without us, yourself or with your IT partner. We aren't there yet. Today the runtime still relies on the inferdopt platform. [ROADMAP.md](ROADMAP.md) shows the steps that remove that dependency.

We develop the runtime here in the open. The code is moving over from our private repository piece by piece.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-it-fits-dark.png">
  <img alt="The inferdopt platform (private) writes one file that describes an installation. The runtime (this repository) runs the apps from it, in our cloud, on your server or on Kubernetes, and reaches only the outside systems the file allows." src="docs/assets/how-it-fits-light.png">
</picture>

## What lives where

| | Where | License |
|---|---|---|
| Runtime: runs the apps | this repository | AGPL-3.0 |
| Running it yourself | [self-host](https://github.com/Inferdopt/self-host) | Apache-2.0 |
| Designing and building apps, our cloud | private, at inferdopt | – |

## Questions, bugs, security

- Ask and suggest in [Discussions](https://github.com/orgs/Inferdopt/discussions).
- Open an issue for bugs. We answer every one ourselves.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).
