import { redirect } from "@sveltejs/kit";
import { getConsentConfig } from "#lib/server/consent/config.js";

export async function load(event) {
    if (!event.locals.user) {
        throw redirect(302, "/login");
    }

    const config = await getConsentConfig();
    const gate = event.locals.consentGate ?? null;
    const bannerSnoozed = Boolean(event.cookies.get("consent_banner_snoozed"));
    const consentBanner = gate && gate.pendingCount > 0 && !bannerSnoozed ? gate : null;

    return {
        consentBanner,
        bannerSnoozeMinutes: config.bannerSnoozeMinutes,
    };
}
