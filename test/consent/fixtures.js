import * as yaml from "js-yaml";
import { parseConsentConfig } from "../../src/lib/server/consent/config-parse.js";

export const LOCALES = ["en", "fr"];

export function validConfig() {
    return {
        revision: "2026-12-10T14:32:00Z",
        connection_gap_hours: 2,
        activity_throttle_minutes: 5,
        banner_snooze_minutes: 30,
        consents: [
            {
                id: "access_visibility",
                version: 1,
                kind: "single_choice",
                required: true,
                grace: { days: 7 },
                default: "none",
                title: { en: "Visibility", fr: "Visibilité" },
                description: { en: "Choose.", fr: "Choisissez." },
                options: [
                    { id: "precise", label: { en: "Precise", fr: "Précis" } },
                    { id: "none", label: { en: "Nothing", fr: "Rien" } },
                ],
            },
            {
                id: "charter",
                version: 1,
                kind: "boolean",
                required: true,
                refusal_blocks: true,
                grace: { connections: 5 },
                default: "refused",
                title: { en: "Charter", fr: "Charte" },
            },
            {
                id: "feedback",
                version: 1,
                kind: "single_choice",
                required: false,
                default: "none",
                title: { en: "Feedback", fr: "Avis" },
                options: [
                    { id: "none", label: { en: "Nothing", fr: "Rien" } },
                    { id: "good", label: { en: "Good", fr: "Bien" } },
                ],
            },
        ],
    };
}

export function parse(config, options = {}) {
    return parseConsentConfig(yaml.dump(config), { locales: LOCALES, ...options });
}

export function parsedFixture() {
    const result = parse(validConfig());

    if (!result.ok) {
        throw new Error(`Fixture is invalid: ${JSON.stringify(result.errors)}`);
    }

    return result.config;
}
