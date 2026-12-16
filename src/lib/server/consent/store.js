import { sql } from "#lib/server/pg.js";

// Database boundary of the consent subsystem. Every read calls one stored
// function returning one JSONB document. The answer insert is one statement;
// the configuration write and the activity update are stored functions because
// they combine several tables in one transaction.

export async function getStoredConsentConfig() {
    const [row] = await sql.unsafe(`SELECT get_consent_config() AS data`);
    return row.data;
}

export async function syncConsentConfig({ revision, fingerprint, document }) {
    const [row] = await sql.unsafe(
        `SELECT sync_consent_config(
            _revision => $1::timestamptz,
            _fingerprint => $2::text,
            _document => $3::text::jsonb
        ) AS data`,
        [revision, fingerprint, JSON.stringify(document)],
    );

    return row.data;
}

export async function getConsentGateState(userId, locale) {
    const [row] = await sql.unsafe(`SELECT get_consent_gate_state(_user_id => $1::text, _locale => $2::text) AS data`, [
        userId,
        locale,
    ]);

    return row.data;
}

export async function getConsentPageData(userId, locale) {
    const [row] = await sql.unsafe(`SELECT get_consent_page_data(_user_id => $1::text, _locale => $2::text) AS data`, [
        userId,
        locale,
    ]);

    return row.data;
}

export async function getUserConsentsPageData(userId, locale) {
    const [row] = await sql.unsafe(
        `SELECT get_user_consents_page_data(_user_id => $1::text, _locale => $2::text) AS data`,
        [userId, locale],
    );

    return row.data;
}

export async function getUserEffectiveConsent(userId, consentId, locale) {
    const [row] = await sql.unsafe(
        `SELECT get_user_effective_consent(
            _user_id => $1::text,
            _consent_id => $2::text,
            _locale => $3::text
        ) AS data`,
        [userId, consentId, locale],
    );

    return row.data;
}

// The visit gap splits presence visits. It is separate from the connection gap
// that drives the consent grace counter. The browser-session flag keeps API
// token requests out of the presence history.
const ACTIVITY_VISIT_GAP = "30 minutes";

export async function recordUserActivity(userId, connectionGapHours, browserSession) {
    const [row] = await sql.unsafe(
        `SELECT record_user_activity(
            _user_id => $1::text,
            _connection_gap => $2::interval,
            _visit_gap => $3::interval,
            _browser_session => $4::boolean
        ) AS data`,
        [userId, `${connectionGapHours} hours`, ACTIVITY_VISIT_GAP, browserSession],
    );

    return row.data;
}

// The welcome screen is a one-time onboarding step. The conditional update
// keeps the original completion date when a later visit reaches this function.
export async function completeConsentWelcome(userId) {
    await sql`
        UPDATE users
        SET consent_welcome_completed_at = now()
        WHERE id = ${userId}
          AND consent_welcome_completed_at IS NULL
    `;
}

export async function insertConsentAnswers(userId, inserts) {
    if (inserts.length === 0) {
        return;
    }

    const rows = inserts.map((insert) => ({
        statement_id: insert.statementId,
        statement_version: insert.statementVersion,
        statement_fingerprint: insert.statementFingerprint,
        config_revision: insert.configRevision,
        kind: insert.kind,
        accepted: insert.accepted,
        option_id: insert.optionId,
    }));

    await sql`
        INSERT INTO consent_answers (
            user_id,
            statement_id,
            statement_version,
            statement_fingerprint,
            config_revision,
            kind,
            accepted,
            option_id
        )
        SELECT
            ${userId},
            answer.statement_id,
            answer.statement_version,
            answer.statement_fingerprint,
            answer.config_revision,
            answer.kind,
            answer.accepted,
            answer.option_id
        FROM jsonb_to_recordset(${sql.json(rows)}) AS answer(
            statement_id text,
            statement_version integer,
            statement_fingerprint text,
            config_revision timestamptz,
            kind text,
            accepted boolean,
            option_id text
        )
    `;
}
