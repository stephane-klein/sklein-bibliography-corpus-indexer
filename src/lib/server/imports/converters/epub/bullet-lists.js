const BULLET_MARKER = /^\s*[•●▪◦‣∙]\s*/u;

const isTextNode = (node) => node.nodeType === 3;

const isWhitespaceText = (node) => isTextNode(node) && node.textContent.trim() === "";

const textNodesOf = (node) =>
    isTextNode(node) ? [node] : Array.from(node.childNodes ?? []).flatMap((child) => textNodesOf(child));

const firstTextNodeOf = (node) => textNodesOf(node).find((textNode) => textNode.textContent.trim() !== "") ?? null;

const bulletTextNodeOf = (paragraph) => {
    const firstTextNode = firstTextNodeOf(paragraph);

    if (!firstTextNode || !BULLET_MARKER.test(firstTextNode.textContent)) {
        return null;
    }

    return firstTextNode;
};

const isBulletParagraph = (node) => node.nodeType === 1 && node.nodeName === "P" && bulletTextNodeOf(node) !== null;

function bulletRuns(parent, isExcluded) {
    const nodes = Array.from(parent.childNodes ?? []).filter((node) => !isWhitespaceText(node));
    const runs = [];
    let currentRun = [];

    for (const node of nodes) {
        if (isBulletParagraph(node) && !isExcluded(node)) {
            currentRun = [...currentRun, node];
            continue;
        }

        if (currentRun.length > 0) {
            runs.push(currentRun);
            currentRun = [];
        }
    }

    if (currentRun.length > 0) {
        runs.push(currentRun);
    }

    return runs.filter((run) => run.length >= 2);
}

function stripBulletMarker(paragraph) {
    const textNode = bulletTextNodeOf(paragraph);
    const match = textNode?.textContent.match(BULLET_MARKER);

    if (textNode && match) {
        textNode.textContent = textNode.textContent.slice(match[0].length);
    }
}

function replaceRunWithList(parent, run) {
    const document = parent.ownerDocument;
    const list = document.createElement("ul");

    for (const paragraph of run) {
        stripBulletMarker(paragraph);

        const item = document.createElement("li");

        while (paragraph.firstChild) {
            item.appendChild(paragraph.firstChild);
        }

        list.appendChild(item);
    }

    parent.insertBefore(list, run[0]);

    for (const paragraph of run) {
        parent.removeChild(paragraph);
    }
}

// Some EPUBs encode bullet lists as consecutive paragraphs whose text starts
// with a bullet glyph, for example "• item". Markdown has no such list marker,
// so the paragraphs would stay separate paragraphs. Turn this run into a real
// list before Turndown converts the DOM, while skipping semantic lists. isExcluded(node)
// keeps the paragraphs of the notes, which another step removes.
export function convertBulletParagraphsToLists(root, isExcluded = () => false) {
    if (!root || root.nodeName === "UL" || root.nodeName === "OL") {
        return;
    }

    for (const child of Array.from(root.children ?? [])) {
        convertBulletParagraphsToLists(child, isExcluded);
    }

    for (const run of bulletRuns(root, isExcluded)) {
        replaceRunWithList(root, run);
    }
}
