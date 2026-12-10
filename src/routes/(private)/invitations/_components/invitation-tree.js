// Turns the flat nodes returned by get_invitations_page_data() into the
// nested structure the recursive Svelte snippet renders. The SQL function
// already orders the nodes in preorder, so the children keep that order.
export function buildInvitationTree(nodes) {
    const childrenByParent = nodes.reduce((byParent, node) => {
        const siblings = byParent.get(node.parent_key) ?? [];
        siblings.push(node);
        byParent.set(node.parent_key, siblings);
        return byParent;
    }, new Map());

    const attach = (node) => ({
        ...node,
        children: (childrenByParent.get(node.node_key) ?? []).map((child) => attach(child)),
    });

    return (childrenByParent.get(null) ?? []).map((node) => attach(node));
}
