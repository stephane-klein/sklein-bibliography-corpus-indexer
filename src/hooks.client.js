import * as Sentry from "@sentry/sveltekit";
import { PUBLIC_GIT_HASH, PUBLIC_RUSTRAK_DSN, PUBLIC_RUSTRAK_ENVIRONMENT } from "$app/env/public";

import { Locale } from "#lib/client/locale.svelte.js";
import { buildRustrakInitOptions, RUSTRAK_TUNNEL_PATH } from "#lib/shared/rustrak.js";

const rustrakOptions = buildRustrakInitOptions({
    dsn: PUBLIC_RUSTRAK_DSN,
    environment: PUBLIC_RUSTRAK_ENVIRONMENT,
    release: PUBLIC_GIT_HASH,
    tunnel: RUSTRAK_TUNNEL_PATH,
    service: "webapp",
    runtime: "browser",
});

if (rustrakOptions) {
    Sentry.init(rustrakOptions);
}

export const handleError = Sentry.handleErrorWithSentry();

export const init = () => {
    new Locale();
};
