import { fail, redirect } from "@sveltejs/kit";
import { getLocale } from "#lib/paraglide/runtime.js";
import { SESSION_COOKIE_NAME, invalidateSession } from "#lib/server/auth/index.js";
import { planConsentSubmission, safeReturnTo } from "#lib/server/consent/plan.js";
import { getConsentPageData, insertConsentAnswers } from "#lib/server/consent/store.js";

export async function load(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(303, "/login");
    }

    const locale = event.locals.effectiveLocale ?? getLocale();
    const data = await getConsentPageData(user.id, locale);

    return {
        revision: data.revision,
        consentsFingerprint: data.consentsFingerprint,
        consents: data.consents,
        returnTo: safeReturnTo(event.url.searchParams.get("returnTo"), event.url.origin),
        changed: event.url.searchParams.get("changed") === "1",
    };
}

export const actions = {
    default: async (event) => {
        const user = event.locals.user;

        if (!user) {
            throw redirect(303, "/login");
        }

        const data = await event.request.formData();
        const locale = event.locals.effectiveLocale ?? getLocale();
        const returnTo = safeReturnTo(data.get("return_to"), event.url.origin);
        const current = await getConsentPageData(user.id, locale);

        // The token contains the consent versions only. A policy change keeps
        // the same token; a version change forces a reload before answering.
        if (data.get("consents_fingerprint") !== current.consentsFingerprint) {
            throw redirect(303, `/consent?returnTo=${encodeURIComponent(returnTo)}&changed=1`);
        }

        const answers = Object.fromEntries(
            current.consents
                .map((consent) => [consent.id, data.get(`consent.${consent.id}`)])
                .filter(([, value]) => typeof value === "string"),
        );
        const plan = planConsentSubmission({
            consents: current.consents,
            answers,
            configRevision: current.revision,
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
            return fail(400, { errorKey: "invalid_answers", errors: plan.errors, values: answers });
        }

        throw redirect(303, returnTo);
    },
};
