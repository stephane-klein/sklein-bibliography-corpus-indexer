import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import {
    DryRunRollback,
    SyncError,
    syncContentNodes,
    validateContentNodeSyncRequest,
} from "#lib/server/content-node-sync-request.js";
import { requireAdminActor } from "../../_helpers.js";

export async function PUT(event) {
    const actor = await requireAdminActor(event);
    if (actor.error) return actor.error;

    let body;

    try {
        body = await event.request.json();
    } catch {
        return problem(400, "Invalid JSON body", event.request.url);
    }

    let request;

    try {
        request = validateContentNodeSyncRequest(body);
    } catch (err) {
        if (err instanceof SyncError) {
            return problem(err.status, err.detail, event.request.url);
        }
        throw err;
    }

    try {
        const result = await sql.begin((tx) => syncContentNodes(tx, { ...request, ownerUserId: actor.user.id }));

        return Response.json({
            data: result,
            _links: {
                self: { href: "/api/v1/admin/hierarchical-content-nodes/sync" },
            },
        });
    } catch (err) {
        if (err instanceof DryRunRollback) {
            return Response.json({
                data: err.result,
                _links: {
                    self: { href: "/api/v1/admin/hierarchical-content-nodes/sync" },
                },
            });
        }

        if (err instanceof SyncError) {
            return problem(err.status, err.detail, event.request.url);
        }

        if (err?.code === "23505" && err?.constraint === "hierarchical_content_nodes_nanoid_key") {
            return problem(409, "A content node with this nanoid already exists", event.request.url);
        }

        if (err?.code === "23505") {
            return problem(409, "A content node with this slug or source file already exists", event.request.url);
        }

        throw err;
    }
}
