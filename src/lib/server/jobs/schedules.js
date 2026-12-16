export const SCHEDULES = [
    // Records yesterday's anonymous activity totals for /stats.
    {
        name: "stats.daily",
        kind: "stats.daily",
        cron: "15 0 * * *",
        timezone: "Europe/Paris",
        payload: {},
    },
];
