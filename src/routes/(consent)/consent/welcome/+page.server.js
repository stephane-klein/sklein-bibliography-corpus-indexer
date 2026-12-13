import { fail, redirect } from "@sveltejs/kit";
import { getLocale } from "#lib/paraglide/runtime.js";
import { SESSION_COOKIE_NAME, invalidateSession } from "#lib/server/auth/index.js";
import { planConsentSubmission } from "#lib/server/consent/plan.js";
import { completeConsentWelcome, getConsentPageData, insertConsentAnswers } from "#lib/server/consent/store.js";
import { safeReturnPath } from "#lib/shared/return-path.js";

async function readPageData(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(303, "/login");
    }

    const locale = event.locals.effectiveLocale ?? getLocale();
    const data = await getConsentPageData(user.id, locale);

    return { user, data, returnTo: safeReturnPath(event.url.searchParams.get("returnTo")) };
}

export async function load(event) {
    const { user, data, returnTo } = await readPageData(event);

    // A new account with no configured consent goes straight to the site. Close
    // the one-time step first, otherwise the welcome gate loops on it.
    if (data.consents.length === 0) {
        await completeConsentWelcome(user.id);
        throw redirect(303, returnTo);
    }

    return {
        revision: data.revision,
        consentsFingerprint: data.consentsFingerprint,
        consents: data.consents,
        returnTo,
        changed: event.url.searchParams.get("changed") === "1",
    };
}

export const actions = {
    default: async (event) => {
        const { user, data: current, returnTo: urlReturnTo } = await readPageData(event);
        const data = await event.request.formData();
        const returnTo = safeReturnPath(data.get("return_to") ?? urlReturnTo);

        // The token contains the consent versions only. A policy change keeps
        // the same token; a version change forces a reload before answering.
        if (data.get("consents_fingerprint") !== current.consentsFingerprint) {
            throw redirect(303, `/consent/welcome?returnTo=${encodeURIComponent(returnTo)}&changed=1`);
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
            requireAllRequired: true,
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

        await completeConsentWelcome(user.id);

        throw redirect(303, returnTo);
    },
};
