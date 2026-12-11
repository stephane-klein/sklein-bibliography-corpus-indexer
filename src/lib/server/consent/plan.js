// Pure decisions shared by the consent page, its action and the sync route.
// The database computes the state; this module turns the submitted form into
// insert rows and merges the runtime availability date at sync time.

const parseAnswer = (consent, raw) => {
    if (raw === undefined || raw === null || raw === "") {
        return { value: undefined };
    }

    if (typeof raw !== "string") {
        return { error: "invalid_answer" };
    }

    if (consent.kind === "boolean") {
        return raw === "accepted" || raw === "refused" ? { value: raw } : { error: "invalid_answer" };
    }

    return consent.options?.some((option) => option.id === raw) ? { value: raw } : { error: "invalid_option" };
};

// A pending or optional consent may be left unanswered. A mandatory consent may
// not. The welcome screen passes requireAllRequired to treat a required pending
// consent as mandatory. An answered consent is skipped when the submitted value
// is unchanged. A refusal of a blocking boolean is reported even when the row is
// unchanged, because the caller must end the session.
export function planConsentSubmission({ consents, answers, configRevision, requireAllRequired = false }) {
    const errors = [];
    const inserts = [];
    let blockingRefusal = false;

    for (const consent of consents) {
        const raw = answers[consent.id];
        const parsed = parseAnswer(consent, raw);

        if (parsed.error) {
            errors.push({ consentId: consent.id, reason: parsed.error });
            continue;
        }

        if (parsed.value === undefined) {
            const missingRequired =
                consent.state === "mandatory" ||
                (requireAllRequired && consent.required && consent.state === "pending");

            if (missingRequired) {
                errors.push({ consentId: consent.id, reason: "required_missing" });
            }
            continue;
        }

        if (consent.kind === "boolean" && consent.refusalBlocks && consent.required && parsed.value === "refused") {
            blockingRefusal = true;
        }

        if (consent.source === "answer" && consent.value === parsed.value) {
            continue;
        }

        inserts.push({
            statementId: consent.id,
            statementVersion: consent.version,
            statementFingerprint: consent.contentFingerprint,
            configRevision,
            kind: consent.kind,
            accepted: consent.kind === "boolean" ? parsed.value === "accepted" : null,
            optionId: consent.kind === "single_choice" ? parsed.value : null,
        });
    }

    return { errors, inserts, blockingRefusal };
}

// The grace starts at the first availability of the consent version. A config
// change without a version bump keeps the date; a new version or a new id takes
// the sync time. The revision and the content fingerprint do not move it.
export function mergeConsentAvailability(newConfig, currentDocument, now) {
    const at = new Date(now).toISOString();
    const current = new Map(
        (currentDocument?.consents ?? []).map((consent) => [
            `${consent.id}:${consent.version}`,
            consent.availableAt ?? null,
        ]),
    );

    return {
        ...newConfig,
        consents: newConfig.consents.map((consent) => ({
            ...consent,
            availableAt: current.get(`${consent.id}:${consent.version}`) ?? at,
        })),
    };
}

// Accepts a same-origin path only. A protocol-relative URL such as
// //evil.example resolves to another origin and is replaced by the home page.
export function safeReturnTo(raw, origin) {
    if (typeof raw !== "string" || raw === "") {
        return "/";
    }

    try {
        const url = new URL(raw, origin);

        if (url.origin !== origin) {
            return "/";
        }

        return `${url.pathname}${url.search}${url.hash}`;
    } catch {
        return "/";
    }
}
