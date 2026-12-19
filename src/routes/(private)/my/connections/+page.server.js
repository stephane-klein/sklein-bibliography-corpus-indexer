import { redirect } from "@sveltejs/kit";

export const trailingSlash = "ignore";

export function load() {
    throw redirect(302, "/mcp/connections/");
}
