import { fail, redirect } from "@sveltejs/kit";
import { getLocale } from "#lib/paraglide/runtime.js";
import { SESSION_COOKIE_NAME, invalidateSession } from "#lib/server/auth/index.js";
import { planConsentSubmission } from "#lib/server/consent/plan.js";
import { getUserConsentsPageData, insertConsentAnswers } from "#lib/server/consent/store.js";

async function readPageData(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(303, "/login");
    }

    const locale = event.locals.effectiveLocale ?? getLocale();
    const data = await getUserConsentsPageData(user.id, locale);

    return { user, data };
}

export async function load(event) {
    const { data } = await readPageData(event);

    return {
        consents: data.consents,
        history: data.history,
        consentsFingerprint: data.consentsFingerprint,
    };
}

export const actions = {
    validate: async (event) => {
        const { user, data } = await readPageData(event);
        const form = await event.request.formData();
        const rawConsentId = form.get("consent_id");
        const consentId = typeof rawConsentId === "string" ? rawConsentId : null;
        const rawAnswer = form.get("answer");
        const answer = typeof rawAnswer === "string" ? rawAnswer : null;

        if (form.get("consents_fingerprint") !== data.consentsFingerprint) {
            return fail(409, { consentId, answer, errorKey: "config_changed" });
        }

        const consent = data.consents.find((item) => item.id === consentId);

        if (!consent) {
            return fail(400, { consentId, answer, errorKey: "config_changed" });
        }

        if (answer === null || answer === "") {
            return fail(400, { consentId, answer, errorKey: "required_missing" });
        }

        const plan = planConsentSubmission({
            consents: [consent],
            answers: { [consentId]: answer },
            configRevision: data.revision,
        });

        if (plan.inserts.length > 0) {
            await insertConsentAnswers(user.id, plan.inserts);
        }

        if (plan.blockingRefusal) {
            const sessionId = event.cookies.get(SESSION_COOKIE_NAME);

            if (sessionId) {
                await invalidateSession(sessionId);
            }

            event.cookies.delete(SESSION_COOKIE_NAME, { path: "/" });
            throw redirect(303, "/consent/refused");
        }

        if (plan.errors.length > 0) {
            return fail(400, { consentId, answer, errorKey: plan.errors[0].reason });
        }

        return { saved: true, consentId };
    },
};
