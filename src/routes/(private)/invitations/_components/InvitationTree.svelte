<script>
    import { m } from "#lib/paraglide/messages.js";

    let { nodes } = $props();

    function statusLabel(status) {
        if (status === "pending") return m.invitations_status_pending();
        if (status === "awaiting_moderation") return m.invitations_status_awaiting_moderation();
        if (status === "rejected") return m.invitations_status_rejected();
        if (status === "expired") return m.invitations_status_expired();
        if (status === "revoked") return m.invitations_status_revoked();
        return status;
    }

    function quotaLabel(quota) {
        if (quota === -1) return m.invitations_rights_unlimited();
        if (quota === 0) return m.invitations_rights_none();
        return m.invitations_rights_count({ count: quota });
    }

    function noteParts(node) {
        const parts = [];

        if (node.kind === "me") {
            parts.push(m.invitations_tree_you());
        } else if (node.kind === "parent") {
            parts.push(m.invitations_tree_invited_you());
        }

        if (node.kind === "invitation") {
            parts.push(statusLabel(node.status));

            if (node.quota != null) {
                parts.push(m.invitations_pending_rights({ rights: quotaLabel(node.quota) }));
            }

            return parts;
        }

        if (node.used != null && node.quota != null) {
            parts.push(m.invitations_sent({ count: node.used }));

            if (node.unlimited) {
                parts.push(m.invitations_remaining_unlimited());
            } else if (node.quota === 0) {
                parts.push(m.invitations_granted_none());
            } else {
                parts.push(m.invitations_remaining({ remaining: node.remaining, quota: node.quota }));
            }
        }

        return parts;
    }

    function noteClass(node) {
        if (node.kind !== "invitation") return "";
        return `tree-note-${node.status}`;
    }
</script>

{#snippet treeNode(node)}
    {@const parts = noteParts(node)}
    <li class="tree-item">
        <div class="tree-line">
            <span
                class="tree-name"
                class:tree-name-me={node.kind === "me"}
            >
                {node.label}
            </span>

            {#if parts.length > 0}
                <span class="tree-note {noteClass(node)}">({parts.join(" · ")})</span>
            {/if}
        </div>

        {#if node.children.length > 0}
            <ul class="tree-children">
                {#each node.children as child (child.node_key)}
                    {@render treeNode(child)}
                {/each}
            </ul>
        {/if}
    </li>
{/snippet}

{#if nodes.length === 0}
    <p class="text-sm text-gray-500 italic">{m.invitations_tree_empty()}</p>
{:else}
    <ul class="invitation-tree">
        {#each nodes as node (node.node_key)}
            {@render treeNode(node)}
        {/each}
    </ul>
{/if}

<style>
    .invitation-tree,
    .tree-children {
        list-style: none;
        margin: 0;
        padding: 0;
    }

    .invitation-tree {
        overflow-x: auto;
    }

    .tree-item {
        position: relative;
        padding: 0.12rem 0;
    }

    .tree-children {
        margin: 0 0 0 0.7rem;
        padding-left: 1rem;
        border-left: 1px solid #d1d5db;
    }

    .tree-children > .tree-item::before {
        content: "";
        position: absolute;
        left: -1rem;
        top: 0.8rem;
        width: 1rem;
        height: 1px;
        background: #d1d5db;
    }

    .tree-children > .tree-item:last-child::after {
        content: "";
        position: absolute;
        left: -1rem;
        top: 0.8rem;
        bottom: 0;
        width: 1px;
        background: #ffffff;
    }

    .tree-line {
        display: flex;
        align-items: baseline;
        column-gap: 0.4rem;
        line-height: 1.5;
        white-space: nowrap;
    }

    .tree-name {
        color: #111827;
        font-size: 0.875rem;
        font-weight: 500;
    }

    .tree-name-me {
        color: #1d4ed8;
        font-weight: 600;
    }

    .tree-note {
        color: #64748b;
        font-size: 0.75rem;
    }

    .tree-note-pending {
        color: #b45309;
    }

    .tree-note-awaiting_moderation {
        color: #b45309;
    }

    .tree-note-expired {
        color: #b91c1c;
    }

    .tree-note-rejected {
        color: #b91c1c;
    }

    .tree-note-revoked {
        color: #94a3b8;
    }
</style>
