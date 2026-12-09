import { pagesCacheAge, register } from "#lib/server/metrics.js";
import { getPagesCacheAgeSeconds } from "#lib/server/pages.js";

export async function GET() {
    const age = getPagesCacheAgeSeconds();

    if (age !== null) {
        pagesCacheAge.set(age);
    }

    return new Response(await register.metrics(), {
        headers: { "Content-Type": register.contentType },
    });
}
