#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { parseConsentConfig } from "#lib/server/consent/config-parse.js";

const settings = JSON.parse(readFileSync(new URL("../project.inlang/settings.json", import.meta.url), "utf8"));

const argv = await yargs(hideBin(process.argv))
    .option("file", {
        type: "string",
        default: process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG,
        description: "YAML file to upload",
    })
    .option("url", {
        type: "string",
        default:
            process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL ?? process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN,
        description: "Application origin",
    })
    .option("token", {
        type: "string",
        default: process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN,
        description: "Admin token",
    })
    .parse();

if (!argv.file) {
    console.error("Missing --file or SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG");
    process.exit(1);
}

if (!argv.url) {
    console.error("Missing --url, SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL or SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN");
    process.exit(1);
}

if (!argv.token) {
    console.error("Missing --token or SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN");
    process.exit(1);
}

let raw;

try {
    raw = readFileSync(resolve(argv.file), "utf8");
} catch (error) {
    console.error(`Cannot read ${argv.file}: ${error.message}`);
    process.exit(1);
}

const parsed = parseConsentConfig(raw, { locales: settings.locales });

if (!parsed.ok) {
    console.error(`Invalid consent configuration: ${argv.file}`);
    for (const error of parsed.errors) {
        console.error(`- ${error.path}: ${error.message}`);
    }
    process.exit(1);
}

const target = new URL("/api/v1/admin/consents", argv.url);

let response;

try {
    response = await fetch(target, {
        method: "PUT",
        headers: {
            "content-type": "application/yaml",
            authorization: `Bearer ${argv.token}`,
        },
        body: raw,
    });
} catch (error) {
    console.error(`Cannot reach ${target}: ${error.message}`);
    process.exit(1);
}

const body = await response.json().catch(() => null);

if (!response.ok) {
    console.error(`Sync failed (${response.status}): ${body?.detail ?? "unknown error"}`);
    process.exit(1);
}

const data = body?.data;
console.log(
    `Consent configuration ${data?.changed ? "applied" : "unchanged"}: revision ${data?.revision}, fingerprint ${data?.fingerprint}`,
);
