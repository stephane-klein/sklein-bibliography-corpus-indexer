import * as v from "valibot";
import { redirect } from "@sveltejs/kit";
import { form } from "$app/server";

import { createYoutubeImport } from "#lib/server/imports/create-youtube-import.js";
import { requireAdminSession } from "#lib/server/imports/remote-session.js";
import { IMPORT_STAGES } from "#lib/shared/import-stages.js";

const youtubeImportSchema = v.object({
    url: v.pipe(v.string(), v.maxLength(2000)),
    pause_at: v.optional(v.picklist(["", ...IMPORT_STAGES])),
    has_speakers: v.optional(v.boolean(), false),
});

export const submitYoutubeImport = form(
    youtubeImportSchema,
    async ({ url, pause_at: pauseAt, has_speakers: hasSpeakers }) => {
        const user = requireAdminSession();
        const created = await createYoutubeImport({
            url,
            ownerUserId: user.id,
            pauseAtStage: pauseAt || null,
            requestedAt: new Date(),
            speakerAttribution: hasSpeakers ? "text" : "none",
        });

        if (!created.ok) {
            return {
                reason: created.reason,
                import_id: created.existingImport?.import_id ?? null,
                document: created.existingDocument
                    ? { nanoid: created.existingDocument.root_nanoid, title: created.existingDocument.title }
                    : null,
            };
        }

        redirect(303, `/admin/imports/${created.data.id}/`);
    },
);
