import { Cron } from "croner";

const RETRY_BASE_SECONDS = 30;
const RETRY_MAX_SECONDS = 3600;

/**
 * Returns the next occurrence strictly after `now`.
 *
 * `previousRunAt` is the occurrence that is about to be enqueued. When it is
 * already in the past, the first occurrence after `now` is returned, so the
 * scheduler catches up once and then skips the occurrences it missed.
 */
export function nextScheduledRun(cronExpression, previousRunAt, now = new Date(), timezone = "UTC") {
    const cron = new Cron(cronExpression, { timezone, paused: true });
    const afterPrevious = cron.nextRun(previousRunAt);

    if (afterPrevious === null) return null;

    return afterPrevious > now ? afterPrevious : cron.nextRun(now);
}

export function nextRetryAt(
    attempts,
    now = new Date(),
    { baseSeconds = RETRY_BASE_SECONDS, maxSeconds = RETRY_MAX_SECONDS } = {},
) {
    const exponent = Math.max(0, attempts - 1);
    const delaySeconds = Math.min(baseSeconds * 2 ** exponent, maxSeconds);

    return new Date(now.getTime() + delaySeconds * 1000);
}
