# API Request Schemas

Request-body validation schemas for every resource of the public REST API live in
`src/lib/server/api-schemas/`. They are written with valibot.

The schema is the source of truth. The route handler validates the body with
`safeParse`; `src/routes/(api)/api/v1/openapi.json/+server.js` derives the
OpenAPI request body with `toJsonSchema`. Do not repeat the fields in the OpenAPI
route.

## Rules

- Import a schema with `#lib/server/api-schemas/<name>.js`.
- A schema module is pure: no database, no `process.env`, no `node:` import.
- Name the file after the resource, for example `content-node.js` or `user.js`.
- Test the schema under `test/`; `pnpm test` runs the tests.
- A route that accepts a request body validates it with `safeParse` before
  writing.

The OpenAPI synchronization rule is in
[`AGENTS.md`](../../AGENTS.md#openapi-spec-sync).
