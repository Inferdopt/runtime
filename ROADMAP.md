# Roadmap

## Where we are

inferdopt builds business apps for companies and runs them in our cloud. Each company gets its own runtime and its own database. The runtime is the part that runs the apps: screens, data, permissions and connections to other systems.

Today the runtime still depends on the inferdopt platform. It asks the platform which apps to run, and it uses the platform for sign-in and for every connection to the outside, such as mail, AI models and web search. So the apps can't run without us yet.

## Where we are going

A company can take its apps and its data and run them itself, or have its IT partner run them, on a server, a VM or Kubernetes, without inferdopt. Our cloud and a self-hosted installation use the same runtime.

How the pieces fit together:

- **inferdopt platform** (private): where apps are designed and built and where our cloud is managed. It decides which apps a company runs, who can use them, and which outside systems they may reach.
- **runtime** (this repository): runs the apps. It gets everything it needs from one description of the installation and asks nothing else at runtime.
- **The description** is a versioned file. In our cloud the platform writes it. If you run the runtime yourself, it comes with your export.

## Steps

In order. Each step has an issue where we post progress.

1. **Describe an installation in one file** ([#1](https://github.com/Inferdopt/runtime/issues/1)). Which apps run, who can sign in with which role, and which outside systems each app may use. All of it goes into one versioned file instead of separate calls to the platform.
   *Done when* a runtime starts from that file alone.

2. **Keep working without the platform** ([#2](https://github.com/Inferdopt/runtime/issues/2)). Sign-in, permissions, documents and outgoing connections keep working while the platform can't be reached.
   *Done when* we switch the platform off in a test and the apps keep working.

3. **One list of everything an app talks to** ([#3](https://github.com/Inferdopt/runtime/issues/3)). Every outgoing connection is declared in one list per app and passes through one gate in the runtime: mail, AI model, web search, reading documents, and systems such as Lexware or Outlook. Your IT can see and restrict at a glance what an app talks to.

4. **Sign in with your own identity provider** ([#4](https://github.com/Inferdopt/runtime/issues/4)). Any OIDC provider, for example Microsoft Entra ID, Google or Keycloak.

5. **Security review** ([#5](https://github.com/Inferdopt/runtime/issues/5)). Before the code is public, we review sign-in, permissions, the separation between companies and the gate for outgoing connections. The same runtime serves our cloud customers, so this comes before publishing.

6. **The code moves here** ([#6](https://github.com/Inferdopt/runtime/issues/6)). The runtime, the SDK for writing apps and the UI kit. From then on we develop here in the open. Every release comes with tests, a signed container image and a list of all included packages (SBOM).

7. **Run it yourself** ([#7](https://github.com/Inferdopt/runtime/issues/7)). An export from our cloud contains the apps, the data, and the people with their roles. It starts with `docker compose up` from [self-host](https://github.com/Inferdopt/self-host).

8. **Contributions** ([#8](https://github.com/Inferdopt/runtime/issues/8)). We welcome pull requests once a contributor license agreement (CLA) is in place.

## Questions

Open an issue. We answer every one ourselves.
