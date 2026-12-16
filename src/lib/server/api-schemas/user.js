import { boolean, email, integer, minLength, minValue, number, object, optional, pipe, string } from "valibot";
import { apiTokenSyncSchema } from "#lib/server/api-schemas/api-token.js";

// Field-format rules shared by the admin user create/upsert endpoints and by the
// generated OpenAPI request schemas. The required/optional branching (OIDC pair
// present or not) and the cross-field "both oidc fields together" rule are
// business logic kept in the route handlers, not encoded here.
export const userFieldsSchema = object({
    email: optional(pipe(string(), email())),
    display_name: optional(pipe(string(), minLength(1))),
    password: optional(pipe(string(), minLength(8))),
    oidc_issuer: optional(string()),
    oidc_subject: optional(string()),
});

// The role fields shared by the admin PATCH endpoint and the bulk sync, so the
// two contracts cannot drift. The single-user create/update endpoints keep using
// userFieldsSchema and do not accept them.
const userRoleFields = {
    is_active: optional(boolean()),
    is_admin: optional(boolean()),
    invitation_quota: optional(pipe(number(), integer(), minValue(-1))),
};

// Only the bulk sync endpoint accepts tokens and an invitation lineage. The
// single-user create/update endpoints keep using userFieldsSchema, so a
// `tokens` or `invited_by_email` key sent there is still ignored rather than
// silently applied to another user.
export const userSyncUpsertSchema = object({
    ...userFieldsSchema.entries,
    ...userRoleFields,
    invited_by_email: optional(pipe(string(), email())),
    tokens: optional(apiTokenSyncSchema),
});

// Partial update (PATCH) of a single user: every field is optional.
export const userPatchSchema = object({
    email: optional(pipe(string(), email())),
    display_name: optional(pipe(string(), minLength(1))),
    password: optional(pipe(string(), minLength(8))),
    oidc_issuer: optional(string()),
    oidc_subject: optional(string()),
    ...userRoleFields,
});
