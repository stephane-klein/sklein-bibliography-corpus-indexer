// The admin import live pages check the server every five seconds. The
// signature comparison skips rebuilding the page data when nothing changed.
export const IMPORT_POLL_INTERVAL_SECONDS = 5;
export const IMPORT_POLL_INTERVAL_MS = IMPORT_POLL_INTERVAL_SECONDS * 1000;
