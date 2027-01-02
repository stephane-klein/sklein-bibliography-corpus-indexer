import { toJsonSchema } from "@valibot/to-json-schema";
import { apiTokenSyncSchema } from "#lib/server/api-schemas/api-token.js";
import { collectionSyncSchema } from "#lib/server/api-schemas/collection.js";
import { contentChunkStartSecondsSchema, contentChunkSyncSchema } from "#lib/server/api-schemas/content-chunk.js";
import { contentNodeSyncSchema } from "#lib/server/api-schemas/content-node.js";
import { embeddingRequestSchema } from "#lib/server/api-schemas/embedding.js";
import {
    importAuthorsSchema,
    importCacheClearSchema,
    importPauseSchema,
    importRerunSchema,
    importYoutubeCreateSchema,
} from "#lib/server/api-schemas/import.js";
import { userFieldsSchema, userPatchSchema, userSyncUpsertSchema } from "#lib/server/api-schemas/user.js";

// Request-body schemas are derived from the valibot schemas that actually
// validate the handlers, so the OpenAPI contract can never drift from the code.
// `$schema` is JSON-Schema-only metadata and must not appear in an OpenAPI 3.0
// component. `annotate` overlays examples/descriptions (which toJsonSchema does
// not emit) and the accurate `required` arrays on top of the derived structure.
const stripSchemaMeta = ({ $schema: _schema, ...rest }) => rest;

const annotate = (base, { required, props }) => ({
    ...base,
    required,
    properties: Object.fromEntries(
        Object.entries(base.properties).map(([name, schema]) => [
            name,
            props[name] ? { ...schema, ...props[name] } : schema,
        ]),
    ),
});

const upsertAnnotations = {
    email: { description: "User email address", example: "user@example.com" },
    display_name: { description: "Display name", example: "John Doe" },
    password: {
        description: "Optional. Users without a password sign in via magic link or reset their password",
        format: "password",
        example: "s3cur3!",
    },
    oidc_issuer: { description: "OIDC issuer URL", example: "https://auth.example.com" },
    oidc_subject: { description: "OIDC subject identifier", example: "johndoe" },
};

const roleAnnotations = {
    is_active: { description: "Whether the account is active. Omitted keeps the stored value on update." },
    is_admin: {
        description:
            "Whether the account can moderate invitations and change invitation quotas (/admin/invitations and /admin/users). Omitted keeps the stored value on update.",
    },
    invitation_quota: {
        type: "integer",
        minimum: -1,
        description:
            "Active invitations allowed: -1 unlimited, 0 forbidden, N invitations. Omitted keeps the stored value on update.",
        example: 5,
    },
};

// The upsert paths (PUT and sync) unconditionally require email + display_name;
// the POST body also uses this schema but omits `required` because the OIDC
// branch makes those fields conditionally optional.
const userUpsertJson = annotate(stripSchemaMeta(toJsonSchema(userFieldsSchema)), {
    required: ["email", "display_name"],
    props: upsertAnnotations,
});
// POST shares the same fields as the upsert but must not mark fields required,
// because the OIDC branch accepts a user with only an OIDC pair.
const userCreateJson = { ...userUpsertJson, required: [] };
const userPatchJson = annotate(stripSchemaMeta(toJsonSchema(userPatchSchema)), {
    required: [],
    props: {
        ...upsertAnnotations,
        ...roleAnnotations,
    },
});

// The sync payload accepts the same fields as the single-user upsert plus a
// `tokens` object. The token structure comes from apiTokenSyncSchema, so the
// contract stays aligned with the handler validation.
const tokenSyncJson = stripSchemaMeta(toJsonSchema(apiTokenSyncSchema, { target: "openapi-3.0", errorMode: "ignore" }));
const tokenUpsertJson = tokenSyncJson.properties.upsert.items;

const adminTokenUpsertJson = {
    ...tokenUpsertJson,
    properties: {
        name: {
            ...tokenUpsertJson.properties.name,
            description: "Stable token name, unique per user.",
            example: "mcp-readonly",
        },
        token: {
            ...tokenUpsertJson.properties.token,
            description:
                "Raw token value (at least 32 characters). Omit it to let the server generate a value when the token is created.",
            example: "REPLACE_ME_ALICE_MCP_TOKEN_32_CHARS_MIN",
        },
        expires_at: {
            ...tokenUpsertJson.properties.expires_at,
            description:
                "Absolute expiration date. null means the token never expires; omit it to keep the current expiration.",
            example: "2027-06-01T00:00:00Z",
        },
    },
};

const adminTokenSyncJson = {
    ...tokenSyncJson,
    properties: {
        upsert: { ...tokenSyncJson.properties.upsert, items: adminTokenUpsertJson },
        delete: {
            ...tokenSyncJson.properties.delete,
            description: "Token names to delete for this user. Deleting an unknown name is a no-op.",
            example: ["old-token"],
        },
    },
};

const userSyncUpsertBase = annotate(
    stripSchemaMeta(toJsonSchema(userSyncUpsertSchema, { target: "openapi-3.0", errorMode: "ignore" })),
    {
        required: ["email", "display_name"],
        props: {
            ...upsertAnnotations,
            ...roleAnnotations,
            invited_by_email: {
                description:
                    "Optional. Email of the user who invited this account. Records an already-accepted invitation for the private invitation tree. Omitted keeps any recorded lineage; a different inviter than the recorded one is rejected with 409. The inviter must exist or be another upsert item.",
                example: "alice@example.com",
            },
        },
    },
);
const userSyncUpsertJson = {
    ...userSyncUpsertBase,
    properties: {
        ...userSyncUpsertBase.properties,
        tokens: { $ref: "#/components/schemas/AdminTokenSync" },
    },
};

// The runtime schema uses `check` actions that have no JSON Schema equivalent.
// `errorMode: "ignore"` keeps the structural schema and lets the handler enforce
// the path and hash formats.
const contentNodeSyncJson = stripSchemaMeta(
    toJsonSchema(contentNodeSyncSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);
const collectionSyncJson = stripSchemaMeta(
    toJsonSchema(collectionSyncSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);
const contentChunkSyncJson = stripSchemaMeta(
    toJsonSchema(contentChunkSyncSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);
const contentChunkStartSecondsJson = stripSchemaMeta(
    toJsonSchema(contentChunkStartSecondsSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);
const embeddingRequestJson = stripSchemaMeta(
    toJsonSchema(embeddingRequestSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);
const importYoutubeCreateJson = stripSchemaMeta(
    toJsonSchema(importYoutubeCreateSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);

const importAuthorsJson = stripSchemaMeta(
    toJsonSchema(importAuthorsSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);

const importPauseJson = stripSchemaMeta(
    toJsonSchema(importPauseSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);
const importRerunJson = stripSchemaMeta(
    toJsonSchema(importRerunSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);
const importCacheClearJson = stripSchemaMeta(
    toJsonSchema(importCacheClearSchema, { target: "openapi-3.0", errorMode: "ignore" }),
);

export function GET() {
    return Response.json({
        openapi: "3.0.0",
        info: {
            title: "Sklein Bibliography Corpus Indexer API",
            version: "1.0.0",
            description: "REST API for Sklein Bibliography Corpus Indexer",
        },
        servers: [{ url: "" }],
        paths: {
            "/api/v1/admin/consents": {
                put: {
                    summary: "Apply a consent configuration (admin)",
                    description:
                        "Validates the YAML file, merges the per-consent availability date, stores a new configuration version and notifies every application instance. The same content is idempotent.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/yaml": {
                                schema: {
                                    type: "string",
                                    description: "The consent YAML file",
                                },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Configuration applied or unchanged",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    changed: { type: "boolean" },
                                                    revision: { type: "string", format: "date-time" },
                                                    fingerprint: { type: "string" },
                                                    appliedAt: { type: "string", format: "date-time" },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        413: { $ref: "#/components/responses/PayloadTooLarge" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/users": {
                get: {
                    summary: "List users (admin)",
                    security: [{ adminBearer: [] }],
                    parameters: [
                        { name: "cursor", in: "query", schema: { type: "string" }, description: "Pagination cursor" },
                        { name: "page_size", in: "query", schema: { type: "integer", default: 20, maximum: 100 } },
                    ],
                    responses: {
                        200: {
                            description: "List of users",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "array",
                                                items: { $ref: "#/components/schemas/AdminUser" },
                                            },
                                            next_cursor: { type: "string", nullable: true },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
                post: {
                    summary: "Create a user (admin)",
                    description:
                        "email and display_name are required; password is optional (users without one sign in via magic link or reset their password)",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: userCreateJson,
                            },
                        },
                    },
                    responses: {
                        201: {
                            description: "User created",
                            headers: {
                                Location: {
                                    schema: { type: "string", format: "uri" },
                                    description: "URL of the created user",
                                },
                            },
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/AdminUser" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
                put: {
                    summary: "Upsert a user (admin, idempotent)",
                    description:
                        "Creates the user if no user with this email exists, otherwise fully replaces it. The email is the natural key.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/AdminUserUpsert" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "User created or updated",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/AdminUser" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/users/{id}": {
                get: {
                    summary: "Get a user (admin)",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
                    responses: {
                        200: {
                            description: "User details",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/AdminUser" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
                patch: {
                    summary: "Update a user (admin, partial)",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: userPatchJson,
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "User updated",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/AdminUser" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
                delete: {
                    summary: "Delete a user (admin)",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
                    responses: {
                        204: { description: "Deleted (no content)" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/invitations": {
                get: {
                    summary: "List invitations waiting for moderation (admin)",
                    security: [{ adminBearer: [] }],
                    parameters: [
                        { name: "page_size", in: "query", schema: { type: "integer", default: 50, maximum: 100 } },
                        { name: "offset", in: "query", schema: { type: "integer", default: 0, minimum: 0 } },
                    ],
                    responses: {
                        200: {
                            description: "Invitation moderation queue",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "array",
                                                items: { $ref: "#/components/schemas/AdminInvitation" },
                                            },
                                            total: { type: "integer" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/invitations/{id}/approve": {
                post: {
                    summary: "Approve one invitation (admin)",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
                    responses: {
                        200: {
                            description:
                                "Invitation approved; the invitation email and creator notification are queued",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    invitee_email_queued: { type: "boolean" },
                                                    inviter_notification_queued: { type: "boolean" },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/invitations/{id}/reject": {
                post: {
                    summary: "Reject one invitation (admin)",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
                    requestBody: {
                        required: false,
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        note: { type: "string", description: "Optional reason shown to the inviter" },
                                    },
                                },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Invitation rejected",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    id: { type: "integer" },
                                                    firstname: { type: "string" },
                                                    lastname: { type: "string" },
                                                    moderation_note: { type: "string", nullable: true },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/users/sync": {
                put: {
                    summary: "Bulk sync users and API tokens (admin, idempotent)",
                    description:
                        "Upserts the listed users (create or fully replace by email), applies the optional role fields, records declared invitation lineage, reconciles their API tokens and deletes the listed emails, all in a single atomic transaction. An omitted role field keeps the stored value. Deleting a non-existent email or token name is a no-op. Raw token values generated by the server are returned once in raw_tokens.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        upsert: {
                                            type: "array",
                                            items: { $ref: "#/components/schemas/AdminUserSyncUpsert" },
                                        },
                                        delete: {
                                            type: "array",
                                            items: {
                                                type: "object",
                                                required: ["email"],
                                                properties: {
                                                    email: {
                                                        type: "string",
                                                        format: "email",
                                                        example: "old@example.com",
                                                    },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Users synchronized",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/AdminUserSyncResult" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/hierarchical-content-nodes/nanoids": {
                get: {
                    summary: "List content node nanoids (admin)",
                    description:
                        "Returns the nanoid of every file-backed node and of every book root, ordered by id. The CLI uses it to write the existing nanoids back into the corpus sources.",
                    security: [{ adminBearer: [] }],
                    parameters: [
                        {
                            name: "cursor",
                            in: "query",
                            schema: { type: "integer" },
                            description: "Last id of the previous page",
                        },
                        {
                            name: "page_size",
                            in: "query",
                            schema: { type: "integer", default: 1000, maximum: 1000 },
                        },
                    ],
                    responses: {
                        200: {
                            description: "Page of content node nanoids",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "array",
                                                items: { $ref: "#/components/schemas/ContentNodeNanoid" },
                                            },
                                            next_cursor: { type: "integer", nullable: true },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/hierarchical-content-nodes/sync": {
                put: {
                    summary: "Upsert or prune content nodes (admin, idempotent)",
                    description:
                        "Upserts content nodes by slug and optionally deletes rows under a markdown path scope (prune.scope/prune.keep) or a slug scope (prune.scope_slug/prune.keep_slugs). Book imports send the whole tree, parent first, then prune its slug subtree. Structural nodes (work, part) have no markdown_source_file, an empty content and no hash. A node with derivative_kind is a derived node; sources lists its sources by slug or nanoid and replaces the previous link set. A source rename is resolved through markdown_source_file. An upsert item may carry an explicit nanoid; the sync keeps it across re-imports and also looks up an existing node by it, so a rename keeps the same /documents/<nanoid>/ link. Without a nanoid, the database generates one at insert time.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ContentNodeSyncRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Content nodes synchronized",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/ContentNodeSyncResult" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/collections/sync": {
                put: {
                    summary: "Upsert or delete user collections (admin, idempotent)",
                    description:
                        "Upserts collections by owner email and slug, or by nanoid. The body is a semantic HTML fragment imported by the CLI. The item list is replaced by the payload set. A collection is deleted only when it appears in the delete array. A delete target names the collection by nanoid alone, or by owner email and slug. The nanoid is immutable once created.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/CollectionSyncRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Collections synchronized",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/CollectionSyncResult" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/hierarchical-content-nodes/{slug}/source-files/{fileName}": {
                put: {
                    summary: "Upload an EPUB or PDF source file (admin, idempotent)",
                    description:
                        "Streams the request body to object storage and records the file metadata. The root book node is identified by its slug. Content-Length and X-Content-SHA256 are required. Sending the same checksum again is a no-op when the object is still present.",
                    security: [{ adminBearer: [] }],
                    parameters: [
                        {
                            name: "slug",
                            in: "path",
                            required: true,
                            schema: { type: "string" },
                            description: "Slug of the root book node",
                        },
                        {
                            name: "fileName",
                            in: "path",
                            required: true,
                            schema: { type: "string" },
                            description: "File name ending with .epub or .pdf",
                        },
                        {
                            name: "X-Content-SHA256",
                            in: "header",
                            required: true,
                            schema: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" },
                            description: "SHA-256 of the body, in sha256:<hex> format",
                        },
                    ],
                    requestBody: {
                        required: true,
                        content: {
                            "application/epub+zip": { schema: { type: "string", format: "binary" } },
                            "application/pdf": { schema: { type: "string", format: "binary" } },
                        },
                    },
                    responses: {
                        200: {
                            description: "Source file stored, or already up to date",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    file: { $ref: "#/components/schemas/SourceFile" },
                                                },
                                                required: ["file"],
                                            },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        503: { $ref: "#/components/responses/ServiceUnavailable" },
                    },
                },
            },
            "/api/v1/admin/hierarchical-content-nodes/reindex": {
                post: {
                    summary: "Rebuild the BM25 index (admin)",
                    description:
                        "Runs REINDEX INDEX CONCURRENTLY on the ParadeDB BM25 index. The import CLI calls it after inserts, updates or deletes so the mutable segment is converted into immutable segments. Reads and writes continue during the rebuild; on failure an invalid _ccnew index may be left behind.",
                    security: [{ adminBearer: [] }],
                    responses: {
                        200: {
                            description: "Index rebuilt",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/ContentNodeReindexResult" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/pages/cache/refresh": {
                post: {
                    summary: "Refresh the instance content cache (admin)",
                    description:
                        "Reads the pages bucket again and replaces the in-memory cache for pages and slideshows. The cache is also refreshed after 24 hours, or when the process restarts.",
                    security: [{ adminBearer: [] }],
                    responses: {
                        200: {
                            description: "Cache refreshed",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    page_count: { type: "integer" },
                                                    slideshow_count: { type: "integer" },
                                                    loaded_at: { type: "string", format: "date-time" },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        503: { $ref: "#/components/responses/ServiceUnavailable" },
                    },
                },
            },
            "/api/v1/admin/hierarchical-content-chunks/sync": {
                put: {
                    summary: "Sync chunk embeddings (admin, idempotent)",
                    description:
                        "Replaces all chunks of one Markdown document with the chunks and vectors from its sidecar. The document must already exist, and source_file_hash must match its imported hash.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ContentChunkSyncRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Chunks imported",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/ContentChunkSyncResult" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/hierarchical-content-chunks/start-seconds": {
                put: {
                    summary: "Upgrade chunk timecodes (admin, metadata only)",
                    description:
                        "Writes content_chunks.start_seconds for one imported Markdown document. The chunk text is checked after removing the leading timecode and normalizing whitespace. content, embeddings and sidecars are not changed.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ContentChunkStartSecondsRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Timecodes updated",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/ContentChunkStartSecondsResult" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/embeddings": {
                get: {
                    summary: "Get the embedding model configuration (admin)",
                    security: [{ adminBearer: [] }],
                    responses: {
                        200: {
                            description: "Configured embedding provider",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/EmbeddingInfo" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
                post: {
                    summary: "Generate embeddings for a batch of texts (admin)",
                    description:
                        "The model and dimension come from the server configuration. Set input_type to document for chunks and query for search queries. Vectors are returned in the same order as the input texts.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/EmbeddingRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Embeddings generated",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/EmbeddingResult" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                        502: { $ref: "#/components/responses/BadGateway" },
                    },
                },
            },
            "/api/v1/admin/imports": {
                get: {
                    summary: "List imports (admin)",
                    description:
                        "Returns one page of imports ordered by latest activity first, with their stage progress.",
                    security: [{ adminBearer: [] }],
                    parameters: [
                        {
                            name: "page_size",
                            in: "query",
                            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
                        },
                        {
                            name: "offset",
                            in: "query",
                            schema: { type: "integer", minimum: 0, default: 0 },
                        },
                    ],
                    responses: {
                        200: {
                            description: "Imports page",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "array",
                                                items: { $ref: "#/components/schemas/ImportSummary" },
                                            },
                                            total: { type: "integer", example: 1 },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data", "total"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                    },
                },
                post: {
                    summary: "Create an import from a streamed EPUB or PDF (admin)",
                    description:
                        "Streams the raw request body into imports/<import-id>/source/<file-name> in the imports bucket. Requires Content-Type matching the file extension, positive Content-Length up to 256 MiB, and X-Content-SHA256 (sha256:<hex>). The same SHA-256 already present in an active import or book source file is rejected with 409. The import and its five stages are created with the first metadata job unless paused before metadata. Optional max_documents and max_chunks_per_document parameters create an incomplete administrator test import. A PDF is refused with 503 when no language model key is configured, because a model reads its pages.",
                    security: [{ adminBearer: [] }],
                    parameters: [
                        { name: "file_name", in: "query", required: true, schema: { type: "string" } },
                        {
                            name: "max_documents",
                            in: "query",
                            schema: { type: "integer", minimum: 1 },
                            description: "Administrator test import: keep only the first N Markdown content documents.",
                        },
                        {
                            name: "max_chunks_per_document",
                            in: "query",
                            schema: { type: "integer", minimum: 1 },
                            description: "Administrator test import: keep at most N chunks per document.",
                        },
                        {
                            name: "pause_at",
                            in: "query",
                            schema: {
                                type: "string",
                                enum: ["metadata", "markdown", "chunks", "embeddings", "index"],
                            },
                        },
                        { name: "Content-Length", in: "header", required: true, schema: { type: "integer" } },
                        { name: "X-Content-SHA256", in: "header", required: true, schema: { type: "string" } },
                    ],
                    requestBody: {
                        required: true,
                        content: {
                            "application/epub+zip": { schema: { type: "string", format: "binary" } },
                            "application/pdf": { schema: { type: "string", format: "binary" } },
                        },
                    },
                    responses: {
                        201: {
                            description: "Import created",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/ImportSummary" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        411: { $ref: "#/components/responses/BadRequest" },
                        413: { $ref: "#/components/responses/PayloadTooLarge" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                        503: { $ref: "#/components/responses/ServiceUnavailable" },
                    },
                },
            },
            "/api/v1/admin/imports/youtube": {
                post: {
                    summary: "Create an import from a YouTube video (admin)",
                    description:
                        "Creates an import for one video and schedules its metadata stage. The pipeline reads the subtitles of the video, in French or in English, and a language model turns them into Markdown. A video that already has an import or a document in the corpus is refused with 409. The request does not call YouTube, so a video without subtitles fails later in the metadata stage.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ImportYoutubeCreateRequest" },
                            },
                        },
                    },
                    responses: {
                        201: {
                            description: "Import created",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/ImportSummary" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                        500: { $ref: "#/components/responses/InternalError" },
                        503: { $ref: "#/components/responses/ServiceUnavailable" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}": {
                get: {
                    summary: "Get one import with its stages and costs (admin)",
                    description:
                        "Returns the import record, its five stages ordered by position, cost totals and whether an active import.stage job exists.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: {
                        200: {
                            description: "Import detail",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { $ref: "#/components/schemas/ImportDetail" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/confirm": {
                post: {
                    summary: "Confirm a slug conflict and continue the import (admin)",
                    description:
                        "Confirms the readable title slug conflict of an import in waiting_confirmation, stores slug_confirmed_at and schedules the next handled stage.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: {
                        200: {
                            description: "Slug conflict confirmed",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    ok: { type: "boolean" },
                                                    confirmed: { type: "boolean" },
                                                    state: { type: "string" },
                                                    next_stage: { type: "string", nullable: true },
                                                    job_id: { type: "string", nullable: true },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/authors": {
                post: {
                    summary: "Confirm or correct the authors of a video import (admin)",
                    description:
                        "Stores the authors of a video import. An import that waits for its authors then continues, unless it also waits for a slug confirmation. A paused or finished import only stores them: the markdown stage uses them at its next run.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ImportAuthorsRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Authors confirmed",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    ok: { type: "boolean" },
                                                    authors: { type: "array", items: { type: "string" } },
                                                    state: { type: "string" },
                                                    next_stage: { type: "string", nullable: true },
                                                    job_id: { type: "string", nullable: true },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/pause": {
                post: {
                    summary: "Request a pause before a stage (admin)",
                    description:
                        "Stores imports.pause_at_stage for a pending stage. The pipeline stops before that stage; a pause on an already started stage is refused with 409.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ImportPauseRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Pause requested",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    ok: { type: "boolean" },
                                                    state: { type: "string" },
                                                    pause_at_stage: { type: "string" },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/resume": {
                post: {
                    summary: "Resume a paused import or cancel a pause request (admin)",
                    description:
                        "Clears pause_at_stage and pause_now_requested_at. A paused import resets an interrupted stage and schedules the next handled stage; a running import only cancels the pending pause request.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: {
                        200: {
                            description: "Import resumed",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { type: "object" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/pause-now": {
                post: {
                    summary: "Pause an import at its next checkpoint (admin)",
                    description:
                        "Sets pause_now_requested_at. A running stage stops at the next worker checkpoint and becomes paused without failing; when no stage is running the import pauses immediately. Resume restarts the interrupted stage with the cache.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: {
                        200: {
                            description: "Pause now requested",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    ok: { type: "boolean" },
                                                    state: { type: "string" },
                                                    pause_now_requested: { type: "boolean" },
                                                    has_running_stage: { type: "boolean" },
                                                    requested_at: { type: "string", format: "date-time" },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/cancel": {
                post: {
                    summary: "Cancel an active import permanently (admin)",
                    description:
                        "Sets state cancelled and finished_at, clears pause fields, cancels active batches, marks pending jobs failed and marks pending, running or paused stages and tasks skipped with reason import_cancelled. Running jobs stop at their next checkpoint. Cache, costs and history stay.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: {
                        200: {
                            description: "Import cancelled",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    ok: { type: "boolean" },
                                                    state: { type: "string" },
                                                    cancelled_at: { type: "string", format: "date-time" },
                                                    cancelled_batches: { type: "integer" },
                                                    stopped_jobs: { type: "integer" },
                                                    skipped_stages: { type: "integer" },
                                                    skipped_tasks: { type: "integer" },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/rerun": {
                post: {
                    summary: "Reset an import from a stage and enqueue it again (admin)",
                    description:
                        "Resets the chosen stage and later non-disabled stages to pending, clears results and errors, keeps cost_entries and cache artifacts, and schedules the next handled stage. Refused when an import.stage job is active or the chosen stage is disabled. A cancelled import can be restarted with a rerun once its running jobs have stopped.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ImportRerunRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Import rerun requested",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: { type: "object" },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                    },
                },
            },
            "/api/v1/admin/imports/{id}/cache/clear": {
                post: {
                    summary: "Delete cached import artifacts and optionally this import LLM responses (admin)",
                    description:
                        "Deletes the cache prefix of the chosen stage and the cached outputs of the later stages, or every stage cache prefix when all=true. The stage mode clears the chunks sidecars and the embeddings sidecars and binaries while keeping the content-addressed embeddings batches. The all mode also clears the embeddings batches and the index summary. llm=true also deletes cache/<source-sha256>/llm/ for this import. Old responses stored in the shared cache/llm/ folder are not deleted. The operation does not change the import state or enqueue a rerun. Refused while an import job is active.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/ImportCacheClearRequest" },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Import cache cleared or previewed",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    ok: { type: "boolean" },
                                                    import_id: { type: "string" },
                                                    stage: { type: "string", nullable: true },
                                                    all: { type: "boolean" },
                                                    llm: { type: "boolean" },
                                                    dry_run: { type: "boolean" },
                                                    stages: {
                                                        type: "array",
                                                        items: { type: "string" },
                                                    },
                                                    matched_stage_objects: { type: "integer" },
                                                    deleted_stage_objects: { type: "integer" },
                                                    matched_llm_entries: { type: "integer" },
                                                    deleted_llm_entries: { type: "integer" },
                                                    matched_objects: { type: "integer" },
                                                    deleted_objects: { type: "integer" },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        422: { $ref: "#/components/responses/Unprocessable" },
                    },
                },
            },
            "/api/v1/admin/imports/books/{nanoid}": {
                delete: {
                    summary: "Delete an imported book (admin)",
                    description:
                        "Deletes the root content node and its descendants, their chunks, the content_node_source_files rows, the final book folder and the source copy in RustFS. The import, stages, tasks, cache and cost history are kept; imports.root_deleted_at marks the deletion. Refused with 409 while an import.stage job is active or a stage is running.",
                    security: [{ adminBearer: [] }],
                    parameters: [{ name: "nanoid", in: "path", required: true, schema: { type: "string" } }],
                    responses: {
                        200: {
                            description: "Imported book deleted",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    ok: { type: "boolean" },
                                                    nanoid: { type: "string" },
                                                    root_slug: { type: "string" },
                                                    import_id: { type: "string" },
                                                    deleted_nodes: { type: "integer" },
                                                    deleted_chunks: { type: "integer" },
                                                    deleted_source_files: { type: "integer" },
                                                    deleted_final_objects: { type: "integer" },
                                                    deleted_source_objects: { type: "integer" },
                                                    deleted_at: { type: "string", format: "date-time" },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        404: { $ref: "#/components/responses/NotFound" },
                        409: { $ref: "#/components/responses/Conflict" },
                        503: { $ref: "#/components/responses/ServiceUnavailable" },
                    },
                },
            },
            "/api/v1/admin/model-prices/refresh": {
                post: {
                    summary: "Queue a model prices refresh (admin)",
                    description:
                        "Enqueues the pricing.refresh job, which updates list, batch and audio transcription prices from models.dev and LiteLLM. Rows with source = manual are never overwritten.",
                    security: [{ adminBearer: [] }],
                    responses: {
                        200: {
                            description: "Model prices refresh job queued",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    jobId: { type: "string", example: "42" },
                                                },
                                                required: ["jobId"],
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                        required: ["data"],
                                    },
                                },
                            },
                        },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/send-test-mail": {
                post: {
                    summary: "Send a test email with hardcoded subject and body (admin)",
                    description:
                        "Only the recipient address can be set — subject and text are hardcoded to prevent abuse. The email is queued as an email.send job and sent by the worker.",
                    security: [{ adminBearer: [] }],
                    requestBody: {
                        required: false,
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        to: {
                                            type: "string",
                                            format: "email",
                                            example: process.env.TEST_EMAIL_TO || "user@example.com",
                                        },
                                    },
                                },
                            },
                        },
                    },
                    responses: {
                        200: {
                            description: "Test email queued",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            data: {
                                                type: "object",
                                                properties: {
                                                    jobId: { type: "string", example: "42" },
                                                    to: { type: "string", format: "email" },
                                                    subject: { type: "string" },
                                                },
                                            },
                                            _links: { $ref: "#/components/schemas/Links" },
                                        },
                                    },
                                },
                            },
                        },
                        400: { $ref: "#/components/responses/BadRequest" },
                        401: { $ref: "#/components/responses/Unauthorized" },
                        500: { $ref: "#/components/responses/InternalError" },
                    },
                },
            },
            "/api/v1/admin/generate-error": {
                post: {
                    summary: "Generate a deliberate server error (admin)",
                    description:
                        "Throws an unexpected error to check the server logs and error tracking. The request always fails with HTTP 500 when the admin token is valid.",
                    security: [{ adminBearer: [] }],
                    responses: {
                        401: { $ref: "#/components/responses/Unauthorized" },
                        500: {
                            description: "Generated server error",
                            content: {
                                "application/json": {
                                    schema: {
                                        type: "object",
                                        properties: {
                                            message: { type: "string", example: "Internal Error" },
                                        },
                                        required: ["message"],
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
        components: {
            schemas: {
                Links: {
                    type: "object",
                    properties: {
                        self: {
                            type: "object",
                            properties: { href: { type: "string", format: "uri" } },
                        },
                        collection: {
                            type: "object",
                            properties: { href: { type: "string", format: "uri" } },
                        },
                    },
                },
                AdminUser: {
                    type: "object",
                    properties: {
                        id: { type: "string", example: "nano-id-abc123" },
                        email: { type: "string", format: "email", example: "user@example.com" },
                        display_name: { type: "string", example: "John Doe" },
                        oidc_issuer: { type: "string", nullable: true, example: "https://auth.example.com" },
                        oidc_subject: { type: "string", nullable: true, example: "johndoe" },
                        is_active: { type: "boolean", example: true },
                        is_admin: { type: "boolean", example: false },
                        invitation_quota: {
                            type: "integer",
                            minimum: -1,
                            example: 5,
                            description: "Active invitations allowed: -1 unlimited, 0 forbidden, N invitations",
                        },
                        created_at: { type: "string", format: "date-time", example: "2026-07-11T09:00:00+02:00" },
                        updated_at: { type: "string", format: "date-time", example: "2026-07-11T09:00:00+02:00" },
                    },
                },
                AdminInvitation: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 42 },
                        firstname: { type: "string", example: "Jane" },
                        lastname: { type: "string", example: "Doe" },
                        email: { type: "string", format: "email", nullable: true },
                        phone: { type: "string", nullable: true },
                        locale: { type: "string", nullable: true, example: "fr" },
                        granted_invitation_quota: { type: "integer", example: 5 },
                        email_requested: { type: "boolean", example: true },
                        moderator_message: { type: "string", nullable: true },
                        created_at: { type: "string", format: "date-time" },
                        moderation_expires_at: { type: "string", format: "date-time" },
                        inviter_display_name: { type: "string", example: "Alice Admin" },
                        inviter_email: { type: "string", format: "email" },
                    },
                },
                AdminUserUpsert: {
                    ...userUpsertJson,
                },
                AdminUserSyncUpsert: {
                    ...userSyncUpsertJson,
                },
                AdminTokenSync: {
                    ...adminTokenSyncJson,
                },
                AdminRawToken: {
                    type: "object",
                    required: ["email", "name", "token"],
                    properties: {
                        email: { type: "string", format: "email", example: "alice@example.com" },
                        name: { type: "string", example: "mcp-readonly" },
                        token: {
                            type: "string",
                            description:
                                "Raw token value. It is shown only in this response; store it now, it cannot be retrieved later.",
                            example: "VALUE_SHOWN_ONCE",
                        },
                    },
                },
                AdminTokenSyncResult: {
                    type: "object",
                    properties: {
                        created: { type: "integer", example: 1 },
                        updated: { type: "integer", example: 0 },
                        deleted: { type: "integer", example: 0 },
                        unchanged: { type: "integer", example: 2 },
                    },
                },
                UserPatch: {
                    ...userPatchJson,
                },
                AdminUserSyncResult: {
                    type: "object",
                    properties: {
                        created: { type: "integer", example: 1 },
                        updated: { type: "integer", example: 0 },
                        deleted: { type: "integer", example: 0 },
                        lineages: {
                            type: "object",
                            properties: {
                                created: { type: "integer", example: 1 },
                                unchanged: { type: "integer", example: 0 },
                            },
                        },
                        tokens: { $ref: "#/components/schemas/AdminTokenSyncResult" },
                        raw_tokens: {
                            type: "array",
                            items: { $ref: "#/components/schemas/AdminRawToken" },
                        },
                        users: {
                            type: "array",
                            items: { $ref: "#/components/schemas/AdminUser" },
                        },
                    },
                },
                ContentNodeSyncRequest: {
                    ...contentNodeSyncJson,
                },
                ContentNodeNanoid: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 42 },
                        nanoid: { type: "string", pattern: "^[0-9a-z]{10}$", example: "bnw8478hj0" },
                        slug: { type: "string", example: "wealth-of-nations" },
                        depth: { type: "integer", example: 0 },
                        markdown_source_file: {
                            type: "string",
                            nullable: true,
                            example:
                                "books/an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations-by-smith-and-garnier/markdown/1-short-account-of-the-life-and-writings-of-dr-adam-smith.md",
                        },
                    },
                    required: ["id", "nanoid", "slug", "depth", "markdown_source_file"],
                },
                ContentNodeSyncItem: {
                    type: "object",
                    properties: {
                        nanoid: { type: "string", pattern: "^[0-9a-z]{10}$", example: "a1b2c3d4e5" },
                        slug: {
                            type: "string",
                            example:
                                "mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9",
                        },
                        markdown_source_file: {
                            type: "string",
                            nullable: true,
                            example:
                                "books/an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations-by-smith-and-garnier/markdown/4-book-i-of-the-causes-of-improvement-in-the-productive-powers-of-labour-and-of-the-order-according/01-chap-i-of-the-division-of-labour.md",
                        },
                        action: {
                            type: "string",
                            enum: ["inserted", "updated", "unchanged"],
                        },
                    },
                    required: ["nanoid", "slug", "markdown_source_file", "action"],
                },
                CollectionSyncRequest: {
                    ...collectionSyncJson,
                },
                CollectionSyncCollection: {
                    type: "object",
                    properties: {
                        slug: { type: "string", example: "democratie-et-mathematiques" },
                        nanoid: {
                            type: "string",
                            pattern: "^[0-9a-z]{10}$",
                            nullable: true,
                            example: "a1b2c3d4e5",
                        },
                        draft: { type: "boolean", example: false },
                        visibility: { type: "string", enum: ["private", "shared", "public"] },
                        url: {
                            type: "string",
                            nullable: true,
                            example: "https://example.com/collections/a1b2c3d4e5/democratie-et-mathematiques/",
                        },
                        action: { type: "string", enum: ["created", "updated"] },
                    },
                    required: ["slug", "nanoid", "draft", "visibility", "url", "action"],
                },
                CollectionSyncResult: {
                    type: "object",
                    properties: {
                        dry_run: { type: "boolean", example: false },
                        created: { type: "integer", example: 1 },
                        updated: { type: "integer", example: 0 },
                        deleted: { type: "integer", example: 0 },
                        items_added: { type: "integer", example: 3 },
                        items_removed: { type: "integer", example: 1 },
                        collections: {
                            type: "array",
                            items: { $ref: "#/components/schemas/CollectionSyncCollection" },
                        },
                    },
                    required: [
                        "dry_run",
                        "created",
                        "updated",
                        "deleted",
                        "items_added",
                        "items_removed",
                        "collections",
                    ],
                },
                ContentNodeSyncResult: {
                    type: "object",
                    properties: {
                        dry_run: { type: "boolean", example: false },
                        inserted: { type: "integer", example: 1 },
                        updated: { type: "integer", example: 0 },
                        unchanged: { type: "integer", example: 0 },
                        deleted: { type: "integer", example: 0 },
                        items: {
                            type: "array",
                            items: { $ref: "#/components/schemas/ContentNodeSyncItem" },
                        },
                        deleted_paths: {
                            type: "array",
                            items: { type: "string" },
                        },
                        deleted_slugs: {
                            type: "array",
                            items: { type: "string" },
                        },
                    },
                    required: [
                        "dry_run",
                        "inserted",
                        "updated",
                        "unchanged",
                        "deleted",
                        "items",
                        "deleted_paths",
                        "deleted_slugs",
                    ],
                },
                ContentNodeReindexResult: {
                    type: "object",
                    properties: {
                        index: { type: "string", example: "idx_hierarchical_content_nodes_bm25" },
                        mutable: { type: "boolean", example: false },
                        num_docs: { type: "integer", example: 134 },
                        duration_ms: { type: "integer", example: 1200 },
                    },
                    required: ["index", "mutable", "num_docs", "duration_ms"],
                },
                SourceFile: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 1 },
                        object_key: { type: "string", example: "books/principles-of-political-economy/mill.epub" },
                        file_name: { type: "string", example: "mill.epub" },
                        content_type: { type: "string", enum: ["application/epub+zip", "application/pdf"] },
                        byte_size: { type: "integer", example: 2683121 },
                        sha256: {
                            type: "string",
                            pattern: "^sha256:[0-9a-f]{64}$",
                            example: "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
                        },
                        created_at: { type: "string", format: "date-time" },
                        updated_at: { type: "string", format: "date-time" },
                        uploaded: {
                            type: "boolean",
                            description: "false when the stored object already had the same checksum",
                        },
                    },
                    required: ["id", "object_key", "file_name", "content_type", "byte_size", "sha256", "uploaded"],
                },
                ContentChunkSyncRequest: {
                    ...contentChunkSyncJson,
                },
                ContentChunkSyncResult: {
                    type: "object",
                    properties: {
                        dry_run: { type: "boolean", example: false },
                        source_file: {
                            type: "string",
                            example:
                                "single-document-texts/mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9.fr.md",
                        },
                        deleted: { type: "integer", example: 34 },
                        inserted: { type: "integer", example: 34 },
                        chunks: { type: "integer", example: 34 },
                        unchanged: { type: "boolean", example: false },
                    },
                    required: ["dry_run", "source_file", "deleted", "inserted", "chunks", "unchanged"],
                },
                ContentChunkStartSecondsRequest: {
                    ...contentChunkStartSecondsJson,
                },
                ContentChunkStartSecondsResult: {
                    type: "object",
                    properties: {
                        source_file: {
                            type: "string",
                            example:
                                "single-document-texts/david-cayla/2019-06-19_les-origines-de-la-crise-economique-europeenne-de-2010-2013.fr.md",
                        },
                        requested: { type: "integer", example: 13 },
                        updated: { type: "integer", example: 13 },
                        unchanged: { type: "integer", example: 0 },
                    },
                    required: ["source_file", "requested", "updated", "unchanged"],
                },
                EmbeddingInfo: {
                    type: "object",
                    properties: {
                        provider: { type: "string", example: "voyage" },
                        model: { type: "string", example: "voyage-4" },
                        query_model: { type: "string", example: "voyage-4-lite" },
                        dimension: { type: "integer", example: 1024 },
                    },
                    required: ["provider", "model", "query_model", "dimension"],
                },
                EmbeddingRequest: {
                    ...embeddingRequestJson,
                },
                EmbeddingResult: {
                    type: "object",
                    properties: {
                        provider: { type: "string", example: "voyage" },
                        model: { type: "string", example: "voyage-4" },
                        query_model: { type: "string", example: "voyage-4-lite" },
                        dimension: { type: "integer", example: 1024 },
                        embeddings: {
                            type: "array",
                            items: {
                                type: "array",
                                items: { type: "number" },
                            },
                        },
                        usage: {
                            type: "object",
                            properties: {
                                tokens: { type: "integer", example: 1234 },
                                cost_usd: {
                                    type: "number",
                                    nullable: true,
                                    example: 0.00007404,
                                    description:
                                        "Estimated cost at list price in US dollars; null when the model has no configured price",
                                },
                                cost_basis: { type: "string", example: "list_price" },
                                price_per_million_tokens_usd: {
                                    type: "number",
                                    nullable: true,
                                    example: 0.06,
                                },
                            },
                            required: ["tokens", "cost_usd", "cost_basis", "price_per_million_tokens_usd"],
                        },
                    },
                    required: ["provider", "model", "query_model", "dimension", "embeddings", "usage"],
                },
                ImportSummary: {
                    type: "object",
                    properties: {
                        id: { type: "string", example: "1" },
                        owner_user_id: { type: "string", nullable: true },
                        source_file_name: { type: "string", nullable: true, example: "book.epub" },
                        source_content_type: { type: "string", nullable: true, example: "application/epub+zip" },
                        source_byte_size: { type: "integer", nullable: true, example: 972105 },
                        source_sha256: { type: "string" },
                        source_url: {
                            type: "string",
                            nullable: true,
                            example: "https://www.youtube.com/watch?v=ZKiqvj-qrK8",
                            description: "Set for a video. The file fields are then null.",
                        },
                        authors_confirmation_required: { type: "boolean" },
                        root_nanoid: { type: "string", example: "8sdwd15phu" },
                        title: { type: "string", nullable: true },
                        title_slug: { type: "string", nullable: true },
                        root_slug: { type: "string", nullable: true },
                        state: {
                            type: "string",
                            enum: [
                                "pending",
                                "running",
                                "waiting_confirmation",
                                "paused",
                                "succeeded",
                                "failed",
                                "cancelled",
                            ],
                        },
                        pause_at_stage: { type: "string", nullable: true },
                        max_documents: { type: "integer", nullable: true },
                        max_chunks_per_document: { type: "integer", nullable: true },
                        slug_conflict_root_nanoid: { type: "string", nullable: true },
                        slug_confirmed_at: { type: "string", format: "date-time", nullable: true },
                        root_deleted_at: { type: "string", format: "date-time", nullable: true },
                        last_error: { type: "string", nullable: true },
                        requested_at: { type: "string", format: "date-time" },
                        created_at: { type: "string", format: "date-time" },
                        last_activity_at: { type: "string", format: "date-time" },
                        started_at: { type: "string", format: "date-time", nullable: true },
                        finished_at: { type: "string", format: "date-time", nullable: true },
                        stages_done: { type: "integer", example: 1 },
                        stages_total: { type: "integer", example: 5 },
                    },
                },
                ImportStage: {
                    type: "object",
                    properties: {
                        id: { type: "string", example: "1" },
                        stage: { type: "string" },
                        position: { type: "integer" },
                        state: {
                            type: "string",
                            enum: ["pending", "running", "paused", "succeeded", "failed", "skipped"],
                        },
                        cache_key: { type: "string", nullable: true },
                        artifact_prefix: { type: "string", nullable: true },
                        result: { type: "object" },
                        tasks: { type: "array", items: { $ref: "#/components/schemas/ImportTask" } },
                        error: { type: "string", nullable: true },
                        started_at: { type: "string", format: "date-time", nullable: true },
                        finished_at: { type: "string", format: "date-time", nullable: true },
                        created_at: { type: "string", format: "date-time" },
                        updated_at: { type: "string", format: "date-time" },
                    },
                },
                ImportTask: {
                    type: "object",
                    properties: {
                        id: { type: "string", example: "1" },
                        parent_task_id: { type: "string", nullable: true },
                        position: { type: "integer" },
                        title: { type: "string" },
                        state: {
                            type: "string",
                            enum: ["pending", "running", "paused", "succeeded", "failed", "skipped"],
                        },
                        cache_key: { type: "string", nullable: true },
                        result: { type: "object" },
                        error: { type: "string", nullable: true },
                        started_at: { type: "string", format: "date-time", nullable: true },
                        finished_at: { type: "string", format: "date-time", nullable: true },
                        created_at: { type: "string", format: "date-time" },
                        updated_at: { type: "string", format: "date-time" },
                        children: { type: "array", items: { $ref: "#/components/schemas/ImportTask" } },
                    },
                },
                ImportYoutubeCreateRequest: {
                    ...importYoutubeCreateJson,
                },
                ImportAuthorsRequest: {
                    ...importAuthorsJson,
                },
                ImportPauseRequest: {
                    ...importPauseJson,
                },
                ImportRerunRequest: {
                    ...importRerunJson,
                },
                ImportCacheClearRequest: {
                    ...importCacheClearJson,
                },
                ImportDetail: {
                    type: "object",
                    properties: {
                        import: {
                            type: "object",
                            properties: {
                                id: { type: "string" },
                                owner_user_id: { type: "string", nullable: true },
                                source_file_name: { type: "string", nullable: true },
                                source_content_type: { type: "string", nullable: true },
                                source_byte_size: { type: "integer", nullable: true },
                                source_sha256: { type: "string" },
                                source_object_key: { type: "string", nullable: true },
                                source_url: { type: "string", nullable: true },
                                authors_confirmation_required: { type: "boolean" },
                                confirmed_authors: { type: "array", nullable: true, items: { type: "string" } },
                                speaker_attribution: {
                                    type: "string",
                                    nullable: true,
                                    enum: ["text", "none", null],
                                    description:
                                        "How a dialogue video gets the names of its speakers. text: a model deduces them from the transcript, and it can be wrong. null for an uploaded file.",
                                },
                                root_nanoid: { type: "string" },
                                title: { type: "string", nullable: true },
                                title_slug: { type: "string", nullable: true },
                                root_slug: { type: "string", nullable: true },
                                state: { type: "string" },
                                pause_at_stage: { type: "string", nullable: true },
                                pause_now_requested_at: { type: "string", format: "date-time", nullable: true },
                                max_documents: { type: "integer", nullable: true },
                                max_chunks_per_document: { type: "integer", nullable: true },
                                slug_conflict_root_nanoid: { type: "string", nullable: true },
                                slug_confirmed_at: { type: "string", format: "date-time", nullable: true },
                                root_deleted_at: { type: "string", format: "date-time", nullable: true },
                                last_error: { type: "string", nullable: true },
                                requested_at: { type: "string", format: "date-time" },
                                created_at: { type: "string", format: "date-time" },
                                started_at: { type: "string", format: "date-time", nullable: true },
                                finished_at: { type: "string", format: "date-time", nullable: true },
                            },
                        },
                        stages: { type: "array", items: { $ref: "#/components/schemas/ImportStage" } },
                        cost: {
                            type: "object",
                            properties: {
                                total_usd: { type: "number" },
                                entries: { type: "integer" },
                                has_unknown_amount: { type: "boolean" },
                                lines: {
                                    type: "array",
                                    items: {
                                        type: "object",
                                        properties: {
                                            id: { type: "string" },
                                            stage: { type: "string", nullable: true },
                                            provider: { type: "string" },
                                            model: { type: "string" },
                                            input_tokens: { type: "integer" },
                                            output_tokens: { type: "integer" },
                                            cached_input_tokens: { type: "integer" },
                                            audio_seconds: { type: "number" },
                                            billing_basis: { type: "string" },
                                            amount_usd: { type: "number", nullable: true },
                                            created_at: { type: "string", format: "date-time" },
                                        },
                                    },
                                },
                            },
                        },
                        has_book: { type: "boolean" },
                        has_active_job: { type: "boolean" },
                    },
                },
                ProblemDetail: {
                    type: "object",
                    properties: {
                        type: { type: "string", format: "uri", example: "about:blank" },
                        title: { type: "string" },
                        status: { type: "integer" },
                        detail: { type: "string" },
                        instance: { type: "string", format: "uri" },
                    },
                },
            },
            responses: {
                BadRequest: {
                    description: "Bad Request",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                Unauthorized: {
                    description: "Unauthorized",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                Forbidden: {
                    description: "Forbidden: the request is not allowed, or a mandatory consent is missing",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                PayloadTooLarge: {
                    description: "Payload Too Large",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                NotFound: {
                    description: "Not Found",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                Conflict: {
                    description: "Conflict",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                Unprocessable: {
                    description: "Unprocessable Entity",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                InternalError: {
                    description: "Internal Server Error",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                BadGateway: {
                    description: "Bad Gateway",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
                ServiceUnavailable: {
                    description: "Service Unavailable",
                    content: {
                        "application/problem+json": {
                            schema: { $ref: "#/components/schemas/ProblemDetail" },
                        },
                    },
                },
            },
            securitySchemes: {
                bearerAuth: {
                    type: "http",
                    scheme: "bearer",
                    description: "API token generated from /mcp/tokens or create-api-token CLI",
                },
                adminBearer: {
                    type: "http",
                    scheme: "bearer",
                    description:
                        "Super admin token set via SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN environment variable",
                },
            },
        },
    });
}
