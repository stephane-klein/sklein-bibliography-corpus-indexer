# API Request Schemas

This folder gathers the resource schemas used to validate the application's REST
API requests. The route validates the body with `safeParse`; the OpenAPI route
derives the body with `toJsonSchema`. The schema is the source of truth.

Import a schema with `#lib/server/api-schemas/<name>.js`. This folder is
server-only.

Full convention: [`docs/agents/api-schemas.md`](../../../../docs/agents/api-schemas.md).
