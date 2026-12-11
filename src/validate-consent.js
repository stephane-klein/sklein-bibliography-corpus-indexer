#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseConsentConfig } from "#lib/server/consent/config-parse.js";

const file = process.argv[2];

if (!file) {
    console.error("Usage: pnpm consent:validate <file>");
    process.exit(1);
}

const settings = JSON.parse(readFileSync(new URL("../project.inlang/settings.json", import.meta.url), "utf8"));

let raw;

try {
    raw = readFileSync(resolve(file), "utf8");
} catch (error) {
    console.error(`Cannot read ${file}: ${error.message}`);
    process.exit(1);
}

const result = parseConsentConfig(raw, { locales: settings.locales });

if (!result.ok) {
    console.error(`Invalid consent configuration: ${file}`);
    for (const error of result.errors) {
        console.error(`- ${error.path}: ${error.message}`);
    }
    process.exit(1);
}

console.log(`Consent configuration is valid: ${file}`);
console.log(`  revision: ${result.config.revision ?? "(sync time)"}`);
console.log(`  consents: ${result.config.consents.length}`);
