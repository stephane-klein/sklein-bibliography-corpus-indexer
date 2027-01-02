import { safeParse } from "valibot";

import { importYoutubeCreateSchema } from "#lib/server/api-schemas/import.js";
import { createYoutubeImport } from "#lib/server/imports/create-youtube-import.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminActor } from "../../_helpers.js";

export async function POST(event) {
    const requestedAt = new Date();
    const actor = await requireAdminActor(event);
    if (actor.error) return actor.error;

    let body;

    try {
        body = await event.request.json();
    } catch {
        return problem(400, "Invalid JSON body", event.request.url);
    }

    const parsed = safeParse(importYoutubeCreateSchema, body);

    if (!parsed.success) {
        return problem(422, parsed.issues[0].message, event.request.url);
    }

    const created = await createYoutubeImport({
        url: parsed.output.url,
        ownerUserId: actor.user.id,
        pauseAtStage: parsed.output.pause_at ?? null,
        requestedAt,
        speakerAttribution: parsed.output.speaker_attribution,
    });

    if (!created.ok) return problem(created.status, created.detail, event.request.url);

    return Response.json(
        {
            data: created.data,
            _links: {
                self: { href: `/api/v1/admin/imports/${created.data.id}` },
                imports: { href: "/api/v1/admin/imports" },
            },
        },
        { status: 201 },
    );
}
