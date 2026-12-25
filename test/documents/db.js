import assert from "node:assert/strict";
import test from "node:test";

import { generateId } from "../../src/lib/server/auth/index.js";

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };

class Rollback extends Error {}

async function withRollback(callback) {
    if (!hasDatabase) return;

    try {
        await sql.begin(async (tx) => {
            await callback(tx);
            throw new Rollback();
        });
    } catch (error) {
        if (!(error instanceof Rollback)) throw error;
    }
}

async function documentsList(tx, { titleWords, verification }) {
    const [row] = await tx.unsafe(
        `SELECT get_documents_page_data(
            _q => NULL,
            _author_words => NULL,
            _author_names => NULL,
            _title_words => $1::text[],
            _kind => '',
            _content => 'all',
            _verification => $2::text,
            _embedding_model => 'voyage-4',
            _page => 1,
            _page_size => 20
        ) AS data`,
        [titleWords, verification],
    );

    return row.data;
}

test.after(async () => {
    await sql?.end({ timeout: 5 });
});

test("the documents list filters verified and unverified nodes", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const suffix = generateId();
        const token = `zzverify${suffix.replaceAll(/[^a-z0-9]/g, "").slice(0, 10)}`;
        const userId = generateId();
        const hash = `sha256:${"a".repeat(64)}`;

        await tx`
                INSERT INTO users (id, email, display_name)
                VALUES (${userId}, ${`${userId}@example.com`}, 'Document Owner')
            `;

        const [verified] = await tx`
                INSERT INTO hierarchical_content_nodes (
                    slug,
                    title,
                    content,
                    markdown_source_file,
                    markdown_source_file_hash,
                    markdown_source_file_estimate_token_count,
                    owner_user_id,
                    verified_at,
                    verified_by_user_id
                )
                VALUES (
                    ${`zz-verify-${suffix}-a`},
                    ${`${token} verified`},
                    'body',
                    ${`test/zz-verify-${suffix}-a.md`},
                    ${hash},
                    1,
                    ${userId},
                    now(),
                    ${userId}
                )
                RETURNING nanoid
            `;
        const [unverified] = await tx`
                INSERT INTO hierarchical_content_nodes (
                    slug,
                    title,
                    content,
                    markdown_source_file,
                    markdown_source_file_hash,
                    markdown_source_file_estimate_token_count,
                    owner_user_id
                )
                VALUES (
                    ${`zz-verify-${suffix}-b`},
                    ${`${token} unverified`},
                    'body',
                    ${`test/zz-verify-${suffix}-b.md`},
                    ${hash},
                    1,
                    ${userId}
                )
                RETURNING nanoid
            `;

        const verifiedPage = await documentsList(tx, {
            titleWords: [token],
            verification: "verified",
        });
        assert.equal(verifiedPage.total, 1);
        assert.equal(verifiedPage.documents[0].nanoid, verified.nanoid);
        assert.equal(verifiedPage.documents[0].verified, true);
        assert.equal(verifiedPage.documents[0].verification_state, "verified");

        const unverifiedPage = await documentsList(tx, {
            titleWords: [token],
            verification: "unverified",
        });
        assert.equal(unverifiedPage.total, 1);
        assert.equal(unverifiedPage.documents[0].nanoid, unverified.nanoid);
        assert.equal(unverifiedPage.documents[0].verified, false);
        assert.equal(unverifiedPage.documents[0].verification_state, "unverified");

        const allPage = await documentsList(tx, {
            titleWords: [token],
            verification: "all",
        });
        assert.equal(allPage.total, 2);
    });
});

test("a book is partial when only some of its nodes are verified", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const suffix = generateId();
        const token = `zzpartial${suffix.replaceAll(/[^a-z0-9]/g, "").slice(0, 8)}`;
        const userId = generateId();
        const hash = `sha256:${"a".repeat(64)}`;

        await tx`
            INSERT INTO users (id, email, display_name)
            VALUES (${userId}, ${`${userId}@example.com`}, 'Document Owner')
        `;

        const [root] = await tx`
            INSERT INTO hierarchical_content_nodes (
                slug,
                title,
                content,
                markdown_source_file,
                markdown_source_file_hash,
                markdown_source_file_estimate_token_count,
                owner_user_id
            )
            VALUES (
                ${`zz-partial-${suffix}`},
                ${`${token} book`},
                'body',
                ${`test/zz-partial-${suffix}.md`},
                ${hash},
                1,
                ${userId}
            )
            RETURNING id, nanoid
        `;
        await tx`
            INSERT INTO hierarchical_content_nodes (
                slug,
                parent_id,
                depth,
                position,
                title,
                content,
                markdown_source_file,
                markdown_source_file_hash,
                markdown_source_file_estimate_token_count,
                owner_user_id,
                verified_at,
                verified_by_user_id
            )
            VALUES (
                ${`zz-partial-${suffix}/chapter`},
                ${root.id},
                1,
                0,
                ${`${token} chapter`},
                'body',
                ${`test/zz-partial-${suffix}-chapter.md`},
                ${hash},
                1,
                ${userId},
                now(),
                ${userId}
            )
        `;

        const partialPage = await documentsList(tx, {
            titleWords: [token],
            verification: "partial",
        });
        assert.equal(partialPage.total, 1);
        assert.equal(partialPage.documents[0].nanoid, root.nanoid);
        assert.equal(partialPage.documents[0].verified, false);
        assert.equal(partialPage.documents[0].verification_state, "partial");

        const verifiedPage = await documentsList(tx, {
            titleWords: [token],
            verification: "verified",
        });
        assert.equal(verifiedPage.total, 0);
    });
});

test("a verified root node covers every node in its subtree", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const suffix = generateId();
        const token = `zzroot${suffix.replaceAll(/[^a-z0-9]/g, "").slice(0, 8)}`;
        const userId = generateId();
        const hash = `sha256:${"a".repeat(64)}`;

        await tx`
            INSERT INTO users (id, email, display_name)
            VALUES (${userId}, ${`${userId}@example.com`}, 'Document Owner')
        `;

        const [root] = await tx`
            INSERT INTO hierarchical_content_nodes (
                slug,
                title,
                content,
                markdown_source_file,
                markdown_source_file_hash,
                markdown_source_file_estimate_token_count,
                owner_user_id,
                verified_at,
                verified_by_user_id
            )
            VALUES (
                ${`zz-root-${suffix}`},
                ${`${token} book`},
                'body',
                ${`test/zz-root-${suffix}.md`},
                ${hash},
                1,
                ${userId},
                now(),
                ${userId}
            )
            RETURNING id, nanoid
        `;
        const [chapter] = await tx`
            INSERT INTO hierarchical_content_nodes (
                slug,
                parent_id,
                depth,
                position,
                title,
                content,
                markdown_source_file,
                markdown_source_file_hash,
                markdown_source_file_estimate_token_count,
                owner_user_id
            )
            VALUES (
                ${`zz-root-${suffix}/chapter`},
                ${root.id},
                1,
                0,
                ${`${token} chapter`},
                'body',
                ${`test/zz-root-${suffix}-chapter.md`},
                ${hash},
                1,
                ${userId}
            )
            RETURNING id
        `;

        const verifiedPage = await documentsList(tx, {
            titleWords: [token],
            verification: "verified",
        });
        assert.equal(verifiedPage.total, 1);
        assert.equal(verifiedPage.documents[0].nanoid, root.nanoid);
        assert.equal(verifiedPage.documents[0].verified, true);
        assert.equal(verifiedPage.documents[0].verification_state, "verified");

        const partialPage = await documentsList(tx, {
            titleWords: [token],
            verification: "partial",
        });
        assert.equal(partialPage.total, 0);

        const [chapterState] = await tx`
            SELECT content_node_verification_state(${chapter.id}) AS state
        `;
        assert.equal(chapterState.state, "verified");
    });
});

test("documents_filter_sql adds the verification condition", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const [verified] = await tx`
                SELECT documents_filter_sql(NULL, NULL, NULL, '', 'all', 'verified', '''book''') AS filter
            `;
        assert.match(verified.filter, /content_node_verification_state\(n\.id\) = 'verified'/);

        const [partial] = await tx`
                SELECT documents_filter_sql(NULL, NULL, NULL, '', 'all', 'partial', '''book''') AS filter
            `;
        assert.match(partial.filter, /content_node_verification_state\(n\.id\) = 'partial'/);

        const [unverified] = await tx`
                SELECT documents_filter_sql(NULL, NULL, NULL, '', 'all', 'unverified', '''book''') AS filter
            `;
        assert.match(unverified.filter, /content_node_verification_state\(n\.id\) = 'unverified'/);
    });
});
