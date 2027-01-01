const BULLET_MARKER = /^\s*[•●▪◦‣∙]\s*/u;

const ITEM_MARKER = /^\s*[•●▪◦‣∙–—-]\s*/u;
const NUMBER_MARKER = /^\s*\(?(\d{1,3})(?:\.\)|[.)])\s*/u;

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

function stripMarker(block, marker) {
    const textNode = firstTextNodeOf(block);

    if (textNode) textNode.textContent = textNode.textContent.replace(marker, "");
}

function replaceRunWithList(run, { tag = "ul", start = null, marker }) {
    const [first] = run;
    const parent = first.parentNode;
    const document = first.ownerDocument;
    const list = document.createElement(tag);

    if (start !== null) list.setAttribute("start", String(start));

    parent.insertBefore(list, first);

    for (const block of run) {
        stripMarker(block, marker);

        const item = document.createElement("li");

        while (block.firstChild) {
            item.appendChild(block.firstChild);
        }

        list.appendChild(item);
        parent.removeChild(block);
    }
}

// Changes neighbour blocks into one list. The list has numbers when the blocks start with
// numbers that follow each other. Other numbers stay in the text.
export function convertRunToList(run) {
    const numbers = run.map((block) => Number(NUMBER_MARKER.exec(firstTextNodeOf(block)?.textContent ?? "")?.[1]));
    const isNumbered = numbers.every((number, index) => number === numbers[0] + index);

    replaceRunWithList(
        run,
        isNumbered ? { tag: "ol", start: numbers[0], marker: NUMBER_MARKER } : { marker: ITEM_MARKER },
    );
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
        replaceRunWithList(run, { marker: BULLET_MARKER });
    }
}
