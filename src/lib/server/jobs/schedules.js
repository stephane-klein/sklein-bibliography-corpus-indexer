export const SCHEDULES = [
    // Records yesterday's anonymous activity totals for /stats.
    {
        name: "stats.daily",
        kind: "stats.daily",
        cron: "15 0 * * *",
        timezone: "Europe/Paris",
        payload: {},
    },
    // Refreshes model prices from models.dev and LiteLLM.
    {
        name: "pricing.refresh",
        kind: "pricing.refresh",
        cron: "30 3 * * *",
        timezone: "Europe/Paris",
        payload: {},
    },
];
