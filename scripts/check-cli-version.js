#!/usr/bin/env node
// Fails when an unpushed change touches the published CLI package without a
// version bump. The base is the last pushed main bookmark, so several unpushed
// commits can share one bump.
import { execFileSync } from "node:child_process";

const BASE_REV = "main@origin";
const CLI_PACKAGE_PREFIX = "packages/cli/";
const CLI_PACKAGE_JSON = "packages/cli/package.json";

const targetRev = process.argv[2] ?? "@-";

const fail = (message) => {
    console.error(message);
    process.exit(1);
};

const runJj = (args) => execFileSync("jj", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

const readVersion = (rev) => {
    let source;

    try {
        source = runJj(["file", "show", "-r", rev, CLI_PACKAGE_JSON]);
    } catch (error) {
        fail(`Cannot read ${CLI_PACKAGE_JSON} at ${rev}: ${error.message}`);
    }

    try {
        const version = JSON.parse(source).version;

        if (typeof version !== "string") {
            throw new Error("missing version field");
        }

        return version;
    } catch (error) {
        fail(`Cannot parse ${CLI_PACKAGE_JSON} at ${rev}: ${error.message}`);
    }
};

const parseVersion = (version, rev) => {
    const match = /^(\d+)\.(\d+)\.(\d+)/u.exec(version);

    if (!match) {
        fail(`Unsupported version "${version}" at ${rev}`);
    }

    return match.slice(1).map(Number);
};

let changedFiles;

try {
    const output = runJj(["diff", "--from", BASE_REV, "--to", targetRev, "--name-only"]);
    changedFiles = output.split("\n").filter(Boolean);
} catch (error) {
    fail(`Cannot compare ${targetRev} with ${BASE_REV}: ${error.message}`);
}

if (!changedFiles.some((path) => path.startsWith(CLI_PACKAGE_PREFIX))) {
    process.exit(0);
}

const baseVersion = readVersion(BASE_REV);
const targetVersion = readVersion(targetRev);
const [baseMajor, baseMinor, basePatch] = parseVersion(baseVersion, BASE_REV);
const [targetMajor, targetMinor, targetPatch] = parseVersion(targetVersion, targetRev);
const isNewer =
    targetMajor > baseMajor ||
    (targetMajor === baseMajor && (targetMinor > baseMinor || (targetMinor === baseMinor && targetPatch > basePatch)));

if (!isNewer) {
    fail(
        `The CLI package changed since ${BASE_REV}, but ${CLI_PACKAGE_JSON} stays at ${targetVersion} ` +
            `(currently ${baseVersion} at ${BASE_REV}). Bump the CLI version before pushing.`,
    );
}
