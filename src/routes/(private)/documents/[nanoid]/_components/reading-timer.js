const IDLE_LIMIT_MS = 5 * 60 * 1000;
const TICK_INTERVAL_MS = 15 * 1000;
const MAX_REPORT_SECONDS = 7200;
const INTERACTION_EVENTS = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"];

export function startReadingTimer(endpoint) {
    let accumulatedMs = 0;
    let activeSince = null;
    let lastActivityAt = Date.now();

    function isVisible() {
        return document.visibilityState === "visible";
    }

    function stopActive(now) {
        if (activeSince === null) {
            return;
        }

        const end = Math.min(now, lastActivityAt + IDLE_LIMIT_MS);
        accumulatedMs += Math.max(0, end - activeSince);
        activeSince = null;
    }

    function send(seconds, useBeacon) {
        const body = JSON.stringify({ seconds });

        if (useBeacon && typeof navigator.sendBeacon === "function") {
            const queued = navigator.sendBeacon(endpoint, new Blob([body], { type: "application/json" }));

            if (queued) {
                return;
            }
        }

        void fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            keepalive: true,
        }).catch(() => {});
    }

    function flush(useBeacon) {
        stopActive(Date.now());

        const seconds = Math.min(MAX_REPORT_SECONDS, Math.floor(accumulatedMs / 1000));
        accumulatedMs = 0;

        if (seconds >= 1) {
            send(seconds, useBeacon);
        }
    }

    function markInteraction() {
        lastActivityAt = Date.now();

        if (isVisible() && activeSince === null) {
            activeSince = Date.now();
        }
    }

    function handleVisibilityChange() {
        if (isVisible()) {
            markInteraction();
        } else {
            flush(true);
        }
    }

    function handlePageHide() {
        flush(true);
    }

    function tick() {
        const now = Date.now();

        if (!isVisible() || now - lastActivityAt > IDLE_LIMIT_MS) {
            stopActive(now);
            return;
        }

        if (activeSince === null) {
            activeSince = now;
        }
    }

    const listenerEntries = INTERACTION_EVENTS.map((name) => [name, markInteraction]);

    listenerEntries.forEach(([name, listener]) => window.addEventListener(name, listener, { passive: true }));
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    const interval = window.setInterval(tick, TICK_INTERVAL_MS);
    tick();

    return function stopReadingTimer() {
        listenerEntries.forEach(([name, listener]) => window.removeEventListener(name, listener));
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        window.removeEventListener("pagehide", handlePageHide);
        window.clearInterval(interval);
        flush(false);
    };
}
