import { redirect } from "@sveltejs/kit";

export const trailingSlash = "ignore";

export function GET() {
    throw redirect(302, "/my/password");
}
