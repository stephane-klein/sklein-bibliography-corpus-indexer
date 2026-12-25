# Rustrak error tracking through official Sentry SDKs and a Helm hook

## Context

The homelab runs a Rustrak instance at `https://rustrak.sklein.internal`. It
accepts events from the official Sentry SDKs and stores projects declared in its
bootstrap file or created through its REST API. The instance is internal and
uses a private certificate authority. The public site
`corpus.stephane-klein.info` cannot reach it directly.

The application has two processes: a SvelteKit webapp that serves public pages
and an API, and a worker that runs PostgreSQL jobs. The Helm chart deploys both
processes from the same image.

The project must keep working without Rustrak, both in production and in local
development.

### Options considered

- **Self-hosted Sentry** is the reference implementation. It runs many
  services and needs several gigabytes of memory, which does not fit the small
  homelab cluster.
- **GlitchTip** is mature, MIT licensed and supported by a small company. It
  needs PostgreSQL and several containers, and its feature set duplicates more
  than this project needs.
- **Rustrak** is one Rust server on SQLite or PostgreSQL. It accepts the
  official Sentry SDKs, runs in one container and uses little memory. The
  homelab already runs Rustrak 0.40.2 on SQLite at
  `https://rustrak.sklein.internal`, so the integration adds no new service.

Rustrak is a young project, under AGPL-3.0 and mainly maintained by one author.
The project accepts those risks for a small internal error tracker. The scope
stays on error events: session replay, tracing, logs, metrics, feedback and
crons stay off. Session replay would record pages shown to public visitors and
needs a consent decision first. Rustrak's built-in MCP server and replay
feature exist but are not part of this change.

## Decision

### Scope and data policy

- Send errors only: server exceptions, browser exceptions and worker job
  failures. Do not enable traces, logs, metrics, replay, feedback or crons.
- Use one Rustrak project for the webapp and the worker. Use tags to separate
  them.
- Stay anonymous: turn off all Sentry data collection categories, scrub events
  in `beforeSend` and set `scrub_ip_addresses` on the Rustrak project. A per-user
  consent setting is left for a later change.
- Do not capture 4xx errors or validation errors.

### Transport and network

- The pods use the internal Kubernetes service
  `http://rustrak.rustrak.svc.cluster.local:8080`. This avoids distributing the
  homelab CA and avoids a dependency on the internal ingress.
- The browser uses the same-origin tunnel `POST /-/sentry-tunnel`. The route
  forwards to the internal service, validates the project DSN, limits the body
  size and rate and never captures its own errors.

### Provisioning and source maps

- The chart provisions the Rustrak project through a pre-install and pre-upgrade
  Helm hook Job. The Job calls the Rustrak API, writes the DSN to the Secret
  `<release>-rustrak-dsn` and uploads source maps from the application image.
- The API token is an existing Secret supplied by the instance repository. The
  homelab Rustrak repository declares no project for this application.
- The build keeps hidden source maps with debug IDs in a copy of the build tree
  outside `/app/build`. The served build has no `.map` files.
- A Rustrak failure during provisioning blocks the deployment. A source map
  upload failure does not block it.
- When `rustrak.enabled` is false, the chart injects no variable and creates no
  hook.

## Consequences

- The application works without Rustrak when the DSN is absent. If Rustrak is
  down, the SDK loses events in the background and requests still complete.
- With `rustrak.enabled` true, a Helm upgrade needs the Rustrak API to be
  reachable.
- The image contains `@sentry/cli` and the source maps, which makes it larger.
- The project name and slug appear in the instance values, not in the homelab
  Rustrak repository.
- Adding per-user error tracking later needs a new consent question and a
  decision in the SDK for each user. The anonymous scrubbing stays the default.
