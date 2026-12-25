#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";

function requiredEnv(name) {
    const value = process.env[name];

    if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`${name} is missing`);
    }

    return value.trim();
}

function normalizeBaseUrl(value) {
    return value.replace(/\/+$/u, "");
}

async function rustrakRequest({ baseUrl, token, pathname, method = "GET", body }) {
    const response = await fetch(`${baseUrl}${pathname}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();

    if (!response.ok) {
        throw new Error(`Rustrak ${method} ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }

    return text ? JSON.parse(text) : null;
}

async function ensureProject({ baseUrl, token, name, slug, platform }) {
    const list = await rustrakRequest({
        baseUrl,
        token,
        pathname: `/api/projects?query=${encodeURIComponent(slug)}&per_page=100`,
    });
    const items = Array.isArray(list?.items) ? list.items : [];
    let project = items.find((item) => item.slug === slug);

    if (!project) {
        project = await rustrakRequest({
            baseUrl,
            token,
            pathname: "/api/projects",
            method: "POST",
            body: { name, slug, platform },
        });
        console.log(`[rustrak-hook] Created project ${project.slug} (id ${project.id})`);
    }

    project = await rustrakRequest({
        baseUrl,
        token,
        pathname: `/api/projects/${project.id}`,
        method: "PATCH",
        body: {
            name,
            platform,
            scrub_ip_addresses: true,
        },
    });

    if (typeof project?.dsn !== "string" || project.dsn === "") {
        throw new Error(`Rustrak project ${slug} has no DSN; check the API token permissions`);
    }

    return project;
}

function kubernetesRequest({ method, pathname, body, contentType = "application/json" }) {
    const ca = fs.readFileSync("/var/run/secrets/kubernetes.io/serviceaccount/ca.crt");
    const token = fs.readFileSync("/var/run/secrets/kubernetes.io/serviceaccount/token", "utf8").trim();

    return new Promise((resolve, reject) => {
        const request = https.request(
            {
                hostname: "kubernetes.default.svc",
                port: 443,
                path: pathname,
                method,
                ca,
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: "application/json",
                    ...(body
                        ? {
                              "Content-Type": contentType,
                              "Content-Length": Buffer.byteLength(body),
                          }
                        : {}),
                },
            },
            (response) => {
                let data = "";
                response.setEncoding("utf8");
                response.on("data", (chunk) => {
                    data += chunk;
                });
                response.on("end", () => resolve({ status: response.statusCode, body: data }));
            },
        );

        request.setTimeout(15_000, () => request.destroy(new Error("Kubernetes API request timed out")));
        request.on("error", reject);

        if (body) {
            request.write(body);
        }

        request.end();
    });
}

async function ensureDsnSecret({ namespace, secretName, dsn }) {
    const namespacePart = encodeURIComponent(namespace);
    const namePart = encodeURIComponent(secretName);
    const secretPath = `/api/v1/namespaces/${namespacePart}/secrets/${namePart}`;
    const existing = await kubernetesRequest({ method: "GET", pathname: secretPath });

    if (existing.status === 200) {
        let current = null;

        try {
            const parsed = JSON.parse(existing.body);
            current = parsed?.data?.dsn ? Buffer.from(parsed.data.dsn, "base64").toString("utf8") : null;
        } catch {
            // Keep null so the Secret is patched with the current DSN.
        }

        if (current === dsn) {
            console.log(`[rustrak-hook] Secret ${secretName} is up to date`);
            return;
        }

        const patch = await kubernetesRequest({
            method: "PATCH",
            pathname: secretPath,
            contentType: "application/merge-patch+json",
            body: JSON.stringify({ stringData: { dsn } }),
        });

        if (patch.status < 200 || patch.status >= 300) {
            throw new Error(`Failed to update Secret ${secretName}: ${patch.status} ${patch.body.slice(0, 300)}`);
        }

        console.log(`[rustrak-hook] Updated Secret ${secretName}`);
        return;
    }

    if (existing.status !== 404) {
        throw new Error(`Failed to read Secret ${secretName}: ${existing.status} ${existing.body.slice(0, 300)}`);
    }

    const created = await kubernetesRequest({
        method: "POST",
        pathname: `/api/v1/namespaces/${namespacePart}/secrets`,
        body: JSON.stringify({
            apiVersion: "v1",
            kind: "Secret",
            metadata: {
                name: secretName,
                namespace,
                labels: {
                    "app.kubernetes.io/managed-by": "sklein-bibliography-corpus-indexer-rustrak-hook",
                },
            },
            stringData: { dsn },
        }),
    });

    if (created.status !== 201 && created.status !== 200) {
        throw new Error(`Failed to create Secret ${secretName}: ${created.status} ${created.body.slice(0, 300)}`);
    }

    console.log(`[rustrak-hook] Created Secret ${secretName}`);
}

function uploadSourceMaps({ baseUrl, token, projectSlug }) {
    const root = process.env.RUSTRAK_SOURCEMAP_ROOT || "/app/sourcemaps/build";
    const directories = ["client", "server"]
        .map((name) => path.join(root, name))
        .filter((directory) => fs.existsSync(directory));

    if (directories.length === 0) {
        console.warn(`[rustrak-hook] No source map directory under ${root}; skipping upload`);
        return;
    }

    for (const directory of directories) {
        try {
            const result = spawnSync("sentry-cli", ["sourcemaps", "upload", directory], {
                env: {
                    ...process.env,
                    SENTRY_URL: normalizeBaseUrl(baseUrl),
                    SENTRY_AUTH_TOKEN: token,
                    SENTRY_ORG: "anything",
                    SENTRY_PROJECT: projectSlug,
                    SENTRY_LOG_LEVEL: process.env.SENTRY_LOG_LEVEL || "warn",
                    HOME: process.env.HOME || "/tmp",
                },
                encoding: "utf8",
                timeout: 120_000,
            });

            if (result.error) {
                console.warn(`[rustrak-hook] Source map upload failed for ${directory}: ${result.error.message}`);
                continue;
            }

            if (result.status !== 0) {
                const details = `${result.stderr ?? ""}${result.stdout ?? ""}`.trim().slice(-500);
                console.warn(
                    `[rustrak-hook] Source map upload for ${directory} failed with status ${result.status}: ${details}`,
                );
                continue;
            }

            console.log(`[rustrak-hook] Uploaded source maps from ${directory}`);
        } catch (error) {
            console.warn(`[rustrak-hook] Source map upload failed for ${directory}: ${error.message}`);
        }
    }
}

async function main() {
    const baseUrl = normalizeBaseUrl(requiredEnv("RUSTRAK_INTERNAL_URL"));
    const token = requiredEnv("RUSTRAK_API_TOKEN");
    const name = requiredEnv("RUSTRAK_PROJECT_NAME");
    const slug = requiredEnv("RUSTRAK_PROJECT_SLUG");
    const platform = process.env.RUSTRAK_PROJECT_PLATFORM || "javascript-sveltekit";
    const namespace = requiredEnv("KUBERNETES_NAMESPACE");
    const secretName = requiredEnv("RUSTRAK_DSN_SECRET_NAME");

    const project = await ensureProject({ baseUrl, token, name, slug, platform });
    await ensureDsnSecret({ namespace, secretName, dsn: project.dsn });

    uploadSourceMaps({ baseUrl, token, projectSlug: project.slug });
}

main().catch((error) => {
    console.error(`[rustrak-hook] ${error.message}`);
    process.exit(1);
});
