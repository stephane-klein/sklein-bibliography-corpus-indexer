import adapter from "@sveltejs/adapter-node";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import { sentrySvelteKit } from "@sentry/sveltekit/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { svelteDevtools } from "@sveltejs/vite-devtools-svelte";
import UnoCSS from "unocss/vite";

// Pitchfork sets `DEVTOOLS_ALLOWED_ORIGINS` in `pitchfork.toml` with the proxy
// URL. The comma split keeps room for another origin later.
const devtoolsAllowedOrigins = (process.env.DEVTOOLS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

// SvelteKit's built-in CSRF origin check cannot express the exception the OAuth
// token endpoint needs: ChatGPT posts a form without an Origin header. The
// application runs an explicit check in src/hooks.server.js instead. Keep the
// built-in check disabled so both checks do not conflict.
/** @type {import('vite').UserConfig} */
const config = {
    devtools: {
        apply: "serve",
        allowedOrigins: devtoolsAllowedOrigins,
    },
    plugins: [
        sentrySvelteKit({
            telemetry: false,
            sourcemaps: {
                upload: false,
                delete: false,
            },
        }),
        UnoCSS(),
        svelteDevtools(),
        sveltekit({
            adapter: adapter(),
            csrf: { trustedOrigins: ["*"] },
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
            experimental: { remoteFunctions: true },
            compilerOptions: { experimental: { async: true } },
        }),
        paraglideVitePlugin({
            project: "./project.inlang",
            outdir: "./src/lib/paraglide",
            // Paraglide 3.3+ writes virtual modules on `vite build` and physical
            // locale modules on `vite dev`. A build running beside the dev server
            // would overwrite messages.js with an import the dev server cannot
            // resolve. Pin both commands to the same physical layout.
            outputStructure: "locale-modules",
            emitTsDeclarations: true,
            strategy: ["baseLocale"],
        }),
    ],
    server: {
        host: "0.0.0.0",
        allowedHosts: true,
        watch: { ignored: ["**/instances/**"] },
        fs: {
            deny: [
                ".env",
                ".env.*",
                "*.{crt,pem,key,p12,pfx,cer,der}",
                ".npmrc",
                ".yarnrc.yml",
                "**/.git/**",
                "**/instances/**",
            ],
        },
    },
};

export default config;
