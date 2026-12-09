import { AsyncLocalStorage } from "node:async_hooks";

const als = new AsyncLocalStorage();

export function runWithMetrics(fn) {
    return als.run({ calls: 0, totalMs: 0 }, fn);
}

export function recordCall(durationMs) {
    const store = als.getStore();

    if (!store) {
        return;
    }

    store.calls += 1;
    store.totalMs += durationMs;
}

export function summarize() {
    const store = als.getStore();

    if (!store || store.calls === 0) {
        return null;
    }

    return { count: store.calls, totalMs: store.totalMs };
}
