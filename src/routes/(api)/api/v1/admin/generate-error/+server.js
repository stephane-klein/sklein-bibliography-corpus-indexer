import { throwGeneratedError } from "#lib/server/error-generation.js";
import { requireAdminToken } from "../_helpers.js";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    throwGeneratedError();
}
