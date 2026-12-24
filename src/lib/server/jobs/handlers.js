import { setTimeout as sleep } from "node:timers/promises";

import { reindexBm25 } from "#lib/server/bm25-reindex.js";
import { sendMail } from "#lib/server/email/mailer.js";
import { runEmbeddingsBatchJob, runEmbeddingsFinalizeJob } from "#lib/server/imports/embeddings-stage.js";
import { runMarkdownCleanFileJob, runMarkdownCleanFinalizeJob } from "#lib/server/imports/markdown-clean-stage.js";
import { runImportStage } from "#lib/server/imports/stage-runner.js";
import { refreshModelPrices } from "#lib/server/model-prices.js";
import { sql } from "#lib/server/pg.js";

function readEmailMessage(payload) {
    const { to, subject, text, html } = payload ?? {};

    if (typeof to !== "string" || to.trim() === "") {
        throw new Error("payload.to must be a non-empty string");
    }

    if (typeof subject !== "string" || subject.trim() === "") {
        throw new Error("payload.subject must be a non-empty string");
    }

    if (typeof text !== "string" || text === "") {
        throw new Error("payload.text must be a non-empty string");
    }

    if (html !== undefined && typeof html !== "string") {
        throw new Error("payload.html must be a string when present");
    }

    return { to, subject, text, ...(html === undefined ? {} : { html }) };
}

function readInvitationId(payload) {
    const invitationId = payload?.invitationId;

    if (typeof invitationId !== "string" || !/^\d+$/.test(invitationId)) {
        throw new Error("payload.invitationId must be a numeric string");
    }

    return invitationId;
}

async function emailSend(_payload, { transientPayload }) {
    const info = await sendMail(readEmailMessage(transientPayload));
    return { messageId: info.messageId };
}

async function emailInvitation(payload, { transientPayload }) {
    const message = readEmailMessage(transientPayload);
    const invitationId = readInvitationId(payload);
    const info = await sendMail(message);

    await sql`
        INSERT INTO invitation_email_sends (invitation_id, recipient)
        VALUES (${invitationId}::bigint, ${message.to})
    `;

    return { messageId: info.messageId };
}

async function emailInviterNotification(payload, { transientPayload }) {
    const message = readEmailMessage(transientPayload);
    const invitationId = readInvitationId(payload);
    const info = await sendMail(message);

    await sql`
        UPDATE invitations
        SET inviter_notified_at = now()
        WHERE id = ${invitationId}::bigint
    `;

    return { messageId: info.messageId };
}

// Example handler used by test/jobs/db.js. Real handlers are added here.
async function demoWait(payload, { signal, workerId }) {
    const seconds = Number(payload?.seconds ?? 0);

    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) {
        throw new Error("payload.seconds must be a number between 0 and 60");
    }

    await sleep(seconds * 1000, undefined, { signal });

    return { waitedSeconds: seconds, workerId };
}

// Writes the anonymous active account totals for yesterday (Europe/Paris).
// The upsert on the day column makes the handler safe to replay.
async function statsDaily() {
    const [row] = await sql.unsafe(
        `SELECT upsert_site_daily_stats(
            _day => ((now() AT TIME ZONE 'Europe/Paris')::date - 1)
        ) AS doc`,
    );

    return row.doc;
}

// Refreshes model_prices from models.dev and LiteLLM. The upsert keeps manual
// rows, so replaying the job cannot change a seeded price.
async function pricingRefresh(_payload, { signal }) {
    return await refreshModelPrices({ signal });
}

async function bm25Reindex() {
    return await reindexBm25();
}

export const JOB_RETRY_POLICIES = {
    "bm25.reindex": { baseSeconds: 60, maxSeconds: 60 },
};

export const JOB_HANDLERS = {
    "demo.wait": demoWait,
    "stats.daily": statsDaily,
    "pricing.refresh": pricingRefresh,
    "bm25.reindex": bm25Reindex,
    "import.stage": runImportStage,
    "import.markdown_clean.file": runMarkdownCleanFileJob,
    "import.markdown_clean.finalize": runMarkdownCleanFinalizeJob,
    "import.embeddings.batch": runEmbeddingsBatchJob,
    "import.embeddings.finalize": runEmbeddingsFinalizeJob,
    "email.send": emailSend,
    "email.invitation": emailInvitation,
    "email.inviter_notification": emailInviterNotification,
};
