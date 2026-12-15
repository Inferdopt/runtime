# Roadmap

Ordered by dependency. Each step is tracked as an issue.

1. **Contract.** The runtime reads a versioned spec (apps, connections, people and roles, settings) and reports status. The spec comes from inferdopt's control plane or from a file.
2. **No runtime calls to the control plane.** Login, rights, files and the door to the outside all work without it. The test is simple: switch off the control plane and the apps keep running.
3. **One `outside:` list per app.** Every outbound connection (mail, AI, web, files, connectors) is declared in one place and goes through the door.
4. **Login via OIDC**, for example Microsoft Entra ID.
5. **Security review.** Login, rights, the separation between organizations and the door get reviewed before any code is public. The same runtime serves our cloud customers, so this gate comes first.
6. **Code lands here.** The runtime, the SDK and the UI kit, with CI, signed images and an SBOM per release.
7. **Standalone mode.** An export (spec plus data) runs with `docker compose up` from [self-host](https://github.com/inferdopt/self-host).
8. **Contributions.** External pull requests are welcome once a CLA is in place.
