import { setTimeout as sleep } from "node:timers/promises";

// Example handler used by test/jobs/db.js. Real handlers are added here.
async function demoWait(payload, { signal, workerId }) {
    const seconds = Number(payload?.seconds ?? 0);

    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) {
        throw new Error("payload.seconds must be a number between 0 and 60");
    }

    await sleep(seconds * 1000, undefined, { signal });

    return { waitedSeconds: seconds, workerId };
}

export const JOB_HANDLERS = {
    "demo.wait": demoWait,
};
