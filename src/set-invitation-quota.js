#!/usr/bin/env node
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { parseInvitationQuota } from "./lib/server/invitations.js";
import { logger } from "./lib/server/logger.js";
import { sql, waitForDb } from "./lib/server/pg.js";

const argv = yargs(hideBin(process.argv))
    .option("email", {
        type: "string",
        demandOption: true,
        description: "User email address",
    })
    .option("quota", {
        type: "string",
        demandOption: true,
        description: "Active invitations allowed: a number, or 'unlimited'",
    })
    .parse();

const quota = parseInvitationQuota(argv.quota);

if (!quota.ok) {
    logger.error({ value: argv.quota }, "Invalid invitation quota: use a number or 'unlimited'");
    process.exit(1);
}

await waitForDb();

const rows = await sql`
    UPDATE users
    SET invitation_quota = ${quota.value}
    WHERE email = ${argv.email}
    RETURNING id, email, invitation_quota
`;

if (rows.length === 0) {
    logger.error({ email: argv.email }, "User not found");
    await sql.end();
    process.exit(1);
}

logger.info({ email: rows[0].email, invitationQuota: rows[0].invitation_quota }, "Invitation quota updated");

await sql.end();
