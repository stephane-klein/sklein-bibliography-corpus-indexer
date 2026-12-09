import adapter from "@sveltejs/adapter-node";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import { sveltekit } from "@sveltejs/kit/vite";
import { svelteDevtools } from "@sveltejs/vite-devtools-svelte";
import UnoCSS from "unocss/vite";

// `trustedOrigins: ["*"]` disables SvelteKit's CSRF origin check. SvelteKit
// resolves the wildcard at build time, so this variable only matters for
// `vite build` — `vite preview` serves an already-built bundle.
const trustAllOrigins = process.env.CSRF_TRUSTED_ORIGINS === "*";

// Pitchfork sets `DEVTOOLS_ALLOWED_ORIGINS` in `pitchfork.toml` with the proxy
// URL. The comma split keeps room for another origin later.
const devtoolsAllowedOrigins = (process.env.DEVTOOLS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

/** @type {import('vite').UserConfig} */
const config = {
    devtools: {
        apply: "serve",
        allowedOrigins: devtoolsAllowedOrigins,
    },
    plugins: [
        UnoCSS(),
        svelteDevtools(),
        sveltekit({
            adapter: adapter(),
            csrf: { trustedOrigins: trustAllOrigins ? ["*"] : [] },
            csp: {
                mode: "auto",
                directives: {
                    "default-src": ["self"],
                    "script-src": ["self"],
                    "style-src": ["self", "unsafe-inline"],
                    "img-src": ["self", "https:", "data:"],
                    "font-src": ["self"],
                    "connect-src": ["self", "ws:", "wss:"],
                    "object-src": ["none"],
                    "base-uri": ["none"],
                    "frame-ancestors": ["none"],
                    "form-action": ["self"],
                },
            },
        }),
        paraglideVitePlugin({
            project: "./project.inlang",
            outdir: "./src/lib/paraglide",
            strategy: ["baseLocale"],
        }),
    ],
    server: { host: "0.0.0.0", allowedHosts: true },
};

export default config;
