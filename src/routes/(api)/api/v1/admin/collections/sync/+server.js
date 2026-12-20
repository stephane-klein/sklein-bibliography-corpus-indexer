import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { SyncError, collectionKey, planCollectionSync, validateCollectionSync } from "#lib/server/collection-sync.js";
import { buildItemIndex, resolveCollectionItems } from "#lib/server/collection-items.js";
import { requireAdminToken } from "../../_helpers.js";

function collectionPath(nanoid, slug) {
    return `/collections/${nanoid}/${slug}/`;
}

function syncLinks() {
    return { self: { href: "/api/v1/admin/collections/sync" } };
}

export async function PUT(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    try {
        const { upsert, delete: deleteTargets, dryRun } = validateCollectionSync(await event.request.json());

        const emails = [
            ...new Set(
                [...upsert, ...deleteTargets]
                    .map((item) => item.owner_email)
                    .filter((email) => typeof email === "string"),
            ),
        ];
        const users = emails.length === 0 ? [] : await sql`SELECT id, email FROM users WHERE email IN ${sql(emails)}`;
        const userIdByEmail = new Map(users.map((row) => [row.email, row.id]));
        const missing = emails.filter((email) => !userIdByEmail.has(email));

        if (missing.length > 0) {
            throw new SyncError(422, `unknown owner email: ${missing.join(", ")}`);
        }

        const sharedEmails = [...new Set(upsert.flatMap((item) => item.shared_with))];
        const sharedUsers =
            sharedEmails.length === 0
                ? []
                : await sql`
                      SELECT id, lower(email) AS email
                        FROM users
                       WHERE lower(email) = ANY(${sharedEmails}::text[])
                  `;
        const userIdBySharedEmail = new Map(sharedUsers.map((row) => [row.email, row.id]));
        const unknownSharedEmails = sharedEmails.filter((email) => !userIdBySharedEmail.has(email));

        if (unknownSharedEmails.length > 0) {
            throw new SyncError(422, `unknown shared email: ${unknownSharedEmails.join(", ")}`);
        }

        // A config lists a node by slug or by nanoid. The stored reference is the
        // nanoid, which assign-nanoids pins in the source across a re-import.
        const references = [...new Set(upsert.flatMap((item) => item.items))];
        const itemRows =
            references.length === 0
                ? []
                : await sql`
                      SELECT slug, nanoid::text AS nanoid
                        FROM hierarchical_content_nodes
                       WHERE slug = ANY(${references})
                          OR nanoid::text = ANY(${references})
                  `;
        const itemIndex = buildItemIndex(itemRows);

        const upsertItems = upsert.map((item) => {
            const { nanoids, unknown, duplicates } = resolveCollectionItems(item.items, itemIndex);

            if (unknown.length > 0) {
                throw new SyncError(422, `unknown item reference in ${item.slug}: ${unknown.join(", ")}`);
            }

            if (duplicates.length > 0) {
                const pairs = duplicates.map(([first, second]) => `${first} and ${second}`).join(", ");

                throw new SyncError(422, `items of ${item.slug} resolve to the same node: ${pairs}`);
            }

            return {
                ...item,
                ownerUserId: userIdByEmail.get(item.owner_email),
                items: nanoids,
                sharedUserIds: item.shared_with.map((email) => userIdBySharedEmail.get(email)),
            };
        });
        const targets = deleteTargets.map((item) => ({
            ...item,
            ownerUserId: item.owner_email === undefined ? null : userIdByEmail.get(item.owner_email),
        }));
        const ownerIds = [
            ...new Set(
                [...upsertItems, ...targets]
                    .map((item) => item.ownerUserId)
                    .filter((ownerUserId) => ownerUserId !== null),
            ),
        ];
        const deleteNanoids = targets.flatMap((item) => (item.nanoid === undefined ? [] : [item.nanoid]));
        // A nanoid target carries no owner, so its row is loaded by nanoid. The
        // ANY form accepts an empty array, which happens when one side is unused.
        const existingCollections =
            ownerIds.length === 0 && deleteNanoids.length === 0
                ? []
                : await sql`
                      SELECT id, owner_user_id, slug, nanoid
                        FROM collections
                       WHERE owner_user_id = ANY(${ownerIds}::text[])
                          OR nanoid::text = ANY(${deleteNanoids}::text[])
                  `;
        const collectionIds = existingCollections.map((row) => row.id);
        const existingItems =
            collectionIds.length === 0
                ? []
                : await sql`
                      SELECT collection_id, node_nanoid::text AS node_nanoid
                        FROM collection_items
                       WHERE collection_id IN ${sql(collectionIds)}
                  `;
        const existingShares =
            collectionIds.length === 0
                ? []
                : await sql`
                      SELECT collection_id, user_id
                        FROM collection_shares
                       WHERE collection_id IN ${sql(collectionIds)}
                  `;
        const plan = planCollectionSync({
            upsertItems,
            deleteTargets: targets,
            existingCollections,
            existingItems,
            existingShares,
        });
        const updateByKey = new Map(plan.collectionUpdates.map((row) => [row.key, row]));
        const insertByKey = new Map(plan.collectionInserts.map((row) => [row.key, row]));

        if (dryRun) {
            return Response.json({
                data: {
                    dry_run: true,
                    created: plan.summary.created,
                    updated: plan.summary.updated,
                    deleted: plan.summary.deleted,
                    items_added: plan.summary.itemsAdded,
                    items_removed: plan.summary.itemsRemoved,
                    collections: upsertItems.map((item) => {
                        const key = collectionKey(item.ownerUserId, item.slug);
                        const update = updateByKey.get(key);
                        const insert = insertByKey.get(key);

                        return {
                            slug: item.slug,
                            nanoid: update?.nanoid ?? insert?.nanoid ?? null,
                            draft: item.draft,
                            visibility: item.visibility,
                            url: null,
                            action: update ? "updated" : "created",
                        };
                    }),
                },
                _links: syncLinks(),
            });
        }

        const data = await sql.begin(async (tx) => {
            const collectionWrites = [
                ...plan.collectionDeletes.map((row) => tx`DELETE FROM collections WHERE id = ${row.id}`),
                ...plan.collectionUpdates.map(
                    (row) => tx`
                    UPDATE collections
                       SET slug = ${row.slug},
                           title = ${row.title},
                           draft = ${row.draft},
                           visibility = ${row.visibility},
                           body_html = ${row.bodyHtml},
                           body_js = ${row.bodyJs}
                     WHERE id = ${row.id}
                `,
                ),
                ...plan.collectionInserts.map(
                    (row) => tx`
                    INSERT INTO collections (
                        owner_user_id,
                        slug,
                        nanoid,
                        title,
                        draft,
                        visibility,
                        body_html,
                        body_js
                    )
                    VALUES (
                        ${row.ownerUserId},
                        ${row.slug},
                        COALESCE(${row.nanoid}, generate_nanoid(10)),
                        ${row.title},
                        ${row.draft},
                        ${row.visibility},
                        ${row.bodyHtml},
                        ${row.bodyJs}
                    )
                    RETURNING id, nanoid, slug
                `,
                ),
            ];
            const writeResults = collectionWrites.length === 0 ? [] : await tx.batch(collectionWrites);
            const insertOffset = plan.collectionDeletes.length + plan.collectionUpdates.length;
            const insertResults = writeResults.slice(insertOffset);
            const insertedByKey = new Map(
                plan.collectionInserts.map((row, index) => [row.key, insertResults[index][0]]),
            );
            const itemInsertRows = plan.itemInserts.map((row) => ({
                collection_id: row.collectionId ?? insertedByKey.get(row.collectionKey).id,
                node_nanoid: row.nodeNanoid,
            }));
            const itemDeleteRows = plan.itemDeletes.map((row) => ({
                collection_id: row.collectionId,
                node_nanoid: row.nodeNanoid,
            }));

            if (itemDeleteRows.length > 0) {
                await tx`
                    DELETE FROM collection_items ci
                     USING jsonb_to_recordset(${tx.json(itemDeleteRows)}::jsonb)
                           AS x(collection_id bigint, node_nanoid text)
                     WHERE ci.collection_id = x.collection_id
                       AND ci.node_nanoid = x.node_nanoid
                `;
            }

            if (itemInsertRows.length > 0) {
                await tx`
                    INSERT INTO collection_items (
                        collection_id,
                        node_nanoid
                    )
                    SELECT x.collection_id, x.node_nanoid
                      FROM jsonb_to_recordset(${tx.json(itemInsertRows)}::jsonb)
                           AS x(collection_id bigint, node_nanoid text)
                    ON CONFLICT (collection_id, node_nanoid) DO NOTHING
                `;
            }

            const shareInsertRows = plan.shareInserts.map((row) => ({
                collection_id: row.collectionId ?? insertedByKey.get(row.collectionKey).id,
                user_id: row.userId,
            }));
            const shareDeleteRows = plan.shareDeletes.map((row) => ({
                collection_id: row.collectionId,
                user_id: row.userId,
            }));

            if (shareDeleteRows.length > 0) {
                await tx`
                    DELETE FROM collection_shares cs
                     USING jsonb_to_recordset(${tx.json(shareDeleteRows)}::jsonb)
                           AS x(collection_id bigint, user_id text)
                     WHERE cs.collection_id = x.collection_id
                       AND cs.user_id = x.user_id
                `;
            }

            if (shareInsertRows.length > 0) {
                await tx`
                    INSERT INTO collection_shares (
                        collection_id,
                        user_id
                    )
                    SELECT x.collection_id, x.user_id
                      FROM jsonb_to_recordset(${tx.json(shareInsertRows)}::jsonb)
                           AS x(collection_id bigint, user_id text)
                    ON CONFLICT (collection_id, user_id) DO NOTHING
                `;
            }

            const collections = upsertItems.map((item) => {
                const key = collectionKey(item.ownerUserId, item.slug);
                const update = updateByKey.get(key);

                if (update) {
                    return {
                        slug: update.slug,
                        nanoid: update.nanoid,
                        draft: update.draft,
                        visibility: update.visibility,
                        action: "updated",
                    };
                }

                const inserted = insertedByKey.get(key);

                return {
                    slug: inserted.slug,
                    nanoid: inserted.nanoid,
                    draft: item.draft,
                    visibility: item.visibility,
                    action: "created",
                };
            });

            return { summary: plan.summary, collections };
        });

        return Response.json({
            data: {
                dry_run: false,
                created: data.summary.created,
                updated: data.summary.updated,
                deleted: data.summary.deleted,
                items_added: data.summary.itemsAdded,
                items_removed: data.summary.itemsRemoved,
                collections: data.collections.map((row) => ({
                    ...row,
                    url: `${event.url.origin}${collectionPath(row.nanoid, row.slug)}`,
                })),
            },
            _links: syncLinks(),
        });
    } catch (error) {
        if (error instanceof SyncError) {
            return problem(error.status, error.detail, event.request.url);
        }

        if (error.code === "23505") {
            if (error.constraint_name === "collections_nanoid_key") {
                return problem(409, "a collection with this nanoid already exists", event.request.url);
            }

            if (error.constraint_name === "collections_owner_user_id_slug_key") {
                return problem(409, "this owner already has a collection with this slug", event.request.url);
            }

            return problem(409, "a collection with this slug or nanoid already exists", event.request.url);
        }

        if (error.code === "23514") {
            return problem(422, "a collection value violates a constraint", event.request.url);
        }

        throw error;
    }
}
