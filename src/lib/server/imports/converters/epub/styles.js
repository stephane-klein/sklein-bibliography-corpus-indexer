const NOMINAL_WIDTH_PX = 600;
const ROOT_FONT_SIZE_PX = 16;
const BLOCK_TAGS = new Set([
    "ADDRESS",
    "ARTICLE",
    "ASIDE",
    "BLOCKQUOTE",
    "BODY",
    "DD",
    "DIV",
    "DL",
    "DT",
    "FIGCAPTION",
    "FIGURE",
    "FOOTER",
    "FORM",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HEADER",
    "HR",
    "LI",
    "MAIN",
    "NAV",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "TABLE",
    "TBODY",
    "TD",
    "TFOOT",
    "TH",
    "THEAD",
    "TR",
    "UL",
]);

const FONT_SIZE_KEYWORDS = new Map([
    ["xx-small", 9.6],
    ["x-small", 12],
    ["small", 14.2222],
    ["medium", 16],
    ["large", 19.2],
    ["x-large", 24],
    ["xx-large", 32],
]);

const PSEUDO_ELEMENTS = new Set(["before", "after", "first-line", "first-letter", "selection", "placeholder"]);
const SUPPORTED_PSEUDO_CLASSES = new Set([
    "first-child",
    "last-child",
    "first-of-type",
    "last-of-type",
    "only-child",
    "root",
    "not",
]);

const DEFAULT_STYLE = Object.freeze({
    display: "block",
    marginTop: 0,
    marginRight: 0,
    marginBottom: 0,
    marginLeft: 0,
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    fontSize: ROOT_FONT_SIZE_PX,
    fontStyle: "normal",
    fontWeight: 400,
    textAlign: "left",
    textIndent: 0,
    letterSpacing: 0,
    textTransform: "none",
    pageBreakAfter: "auto",
    pageBreakBefore: "auto",
    hasBox: false,
});

const splitTopLevel = (text, delimiter) => {
    const parts = [];
    let start = 0;
    let quote = null;
    let parentheses = 0;
    let brackets = 0;

    for (let index = 0; index < text.length; index++) {
        const character = text[index];

        if (quote) {
            if (character === "\\") {
                index++;
            } else if (character === quote) {
                quote = null;
            }
            continue;
        }

        if (character === '"' || character === "'") {
            quote = character;
            continue;
        }

        if (character === "(") parentheses++;
        else if (character === ")") parentheses = Math.max(0, parentheses - 1);
        else if (character === "[") brackets++;
        else if (character === "]") brackets = Math.max(0, brackets - 1);
        else if (character === delimiter && parentheses === 0 && brackets === 0) {
            parts.push(text.slice(start, index));
            start = index + 1;
        }
    }

    parts.push(text.slice(start));
    return parts;
};

const splitFirstTopLevel = (text, delimiter) => {
    const index = splitTopLevel(text, delimiter)[0].length;

    if (index >= text.length) return [text, ""];

    return [text.slice(0, index), text.slice(index + 1)];
};

export const stripCssComments = (css) => {
    let output = "";
    let quote = null;

    for (let index = 0; index < css.length; index++) {
        const character = css[index];

        if (quote) {
            output += character;
            if (character === "\\") {
                index++;
                if (index < css.length) output += css[index];
            } else if (character === quote) {
                quote = null;
            }
            continue;
        }

        if (character === '"' || character === "'") {
            quote = character;
            output += character;
            continue;
        }

        if (character === "/" && css[index + 1] === "*") {
            const end = css.indexOf("*/", index + 2);
            if (end < 0) break;
            index = end + 1;
            output += " ";
            continue;
        }

        output += character;
    }

    return output;
};

export const parseCssDeclarations = (text) => {
    const declarations = [];

    for (const raw of splitTopLevel(stripCssComments(text), ";")) {
        const trimmed = raw.trim();
        if (trimmed === "") continue;

        const [rawProperty, rawValue] = splitFirstTopLevel(trimmed, ":");
        const property = rawProperty.trim().toLowerCase();
        let value = rawValue.trim();

        if (property === "" || value === "") continue;

        const important = /\s*!important\s*$/i.test(value);
        if (important) value = value.replace(/\s*!important\s*$/i, "").trim();

        if (value !== "") declarations.push({ property, value, important });
    }

    return declarations;
};

const findClosingBrace = (text, openIndex) => {
    let depth = 0;
    let quote = null;

    for (let index = openIndex; index < text.length; index++) {
        const character = text[index];

        if (quote) {
            if (character === "\\") index++;
            else if (character === quote) quote = null;
            continue;
        }

        if (character === '"' || character === "'") {
            quote = character;
            continue;
        }

        if (character === "{") depth++;
        else if (character === "}") {
            depth--;
            if (depth === 0) return index;
        }
    }

    return -1;
};

const findPreludeEnd = (text, start, end) => {
    let quote = null;
    let parentheses = 0;
    let brackets = 0;

    for (let index = start; index < end; index++) {
        const character = text[index];

        if (quote) {
            if (character === "\\") index++;
            else if (character === quote) quote = null;
            continue;
        }

        if (character === '"' || character === "'") {
            quote = character;
            continue;
        }

        if (character === "(") parentheses++;
        else if (character === ")") parentheses = Math.max(0, parentheses - 1);
        else if (character === "[") brackets++;
        else if (character === "]") brackets = Math.max(0, brackets - 1);
        else if (parentheses === 0 && brackets === 0 && (character === "{" || character === ";")) {
            return { index, character };
        }
    }

    return { index: -1, character: null };
};

const skipAtRule = (prelude) =>
    /^@(?:font-face|page|keyframes|-[a-z]+-keyframes|import|charset|namespace)\b/i.test(prelude);
const mediaRuleApplies = (prelude) => {
    if (!/^@media\b/i.test(prelude)) return true;

    const query = prelude.slice("@media".length).toLowerCase();
    if (/\bprint\b/.test(query) && !/\bscreen\b/.test(query)) return false;

    return true;
};

const parseStyleBlock = (text, start, end, rules) => {
    let index = start;

    while (index < end) {
        while (index < end && /\s/.test(text[index])) index++;
        if (index >= end) break;

        const found = findPreludeEnd(text, index, end);
        if (found.index < 0) break;

        const prelude = text.slice(index, found.index).trim();
        if (found.character === ";") {
            index = found.index + 1;
            continue;
        }

        const closing = findClosingBrace(text, found.index);
        if (closing < 0 || closing > end) break;

        const body = text.slice(found.index + 1, closing);
        index = closing + 1;

        if (prelude.startsWith("@")) {
            const name = prelude.split(/\s+/)[0].toLowerCase();
            if (name === "@media" && mediaRuleApplies(prelude)) {
                parseStyleBlock(text, found.index + 1, closing, rules);
            } else if (!skipAtRule(prelude) && (name === "@supports" || name === "@layer" || name === "@container")) {
                parseStyleBlock(text, found.index + 1, closing, rules);
            }
            continue;
        }

        const declarations = parseCssDeclarations(body);
        if (declarations.length === 0) continue;

        for (const selectorText of splitTopLevel(prelude, ",")) {
            const selector = parseSelector(selectorText.trim());
            if (selector) rules.push({ selector, declarations });
        }
    }
};

const parseStylesheetText = (css) => {
    const rules = [];
    const text = stripCssComments(css);

    parseStyleBlock(text, 0, text.length, rules);

    return rules;
};

const readIdentifier = (text, start) => {
    let index = start;

    while (index < text.length && /[A-Za-z0-9_-]/.test(text[index])) index++;

    return { value: text.slice(start, index), end: index };
};

const parseAttributeCondition = (text) => {
    const trimmed = text.trim();
    if (trimmed === "") return null;

    let name = trimmed;
    let operator = null;
    let value = null;
    const operatorMatch = trimmed.match(/^([^\s~|^$*=]+)\s*([~|^$*]?=)\s*(.*)$/);

    if (operatorMatch) {
        name = operatorMatch[1];
        operator = operatorMatch[2];
        value = operatorMatch[3].trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }
    }

    return { name: name.toLowerCase(), operator, value };
};

const parseCompound = (text) => {
    const compound = {
        tag: null,
        ids: [],
        classes: [],
        attributes: [],
        pseudoClasses: [],
        pseudoElement: false,
        unsupported: false,
    };
    let index = 0;

    while (index < text.length) {
        const character = text[index];

        if (character === ".") {
            const identifier = readIdentifier(text, index + 1);
            if (identifier.value === "") return null;
            compound.classes.push(identifier.value);
            index = identifier.end;
            continue;
        }

        if (character === "#") {
            const identifier = readIdentifier(text, index + 1);
            if (identifier.value === "") return null;
            compound.ids.push(identifier.value);
            index = identifier.end;
            continue;
        }

        if (character === "[") {
            let end = index + 1;
            let quote = null;
            while (end < text.length) {
                const current = text[end];
                if (quote) {
                    if (current === "\\") end++;
                    else if (current === quote) quote = null;
                } else if (current === '"' || current === "'") {
                    quote = current;
                } else if (current === "]") {
                    break;
                }
                end++;
            }
            if (end >= text.length) return null;
            const condition = parseAttributeCondition(text.slice(index + 1, end));
            if (!condition) return null;
            compound.attributes.push(condition);
            index = end + 1;
            continue;
        }

        if (character === ":") {
            const isPseudoElement = text[index + 1] === ":";
            index += isPseudoElement ? 2 : 1;
            const identifier = readIdentifier(text, index);
            const name = identifier.value.toLowerCase();
            if (name === "") return null;
            index = identifier.end;
            let args = null;
            if (text[index] === "(") {
                let depth = 1;
                let end = index + 1;
                let quote = null;
                while (end < text.length && depth > 0) {
                    const current = text[end];
                    if (quote) {
                        if (current === "\\") end++;
                        else if (current === quote) quote = null;
                    } else if (current === '"' || current === "'") {
                        quote = current;
                    } else if (current === "(") {
                        depth++;
                    } else if (current === ")") {
                        depth--;
                    }
                    end++;
                }
                if (depth !== 0) return null;
                args = text.slice(index + 1, end - 1).trim();
                index = end;
            }
            if (isPseudoElement || PSEUDO_ELEMENTS.has(name)) {
                compound.pseudoElement = true;
                continue;
            }
            if (!SUPPORTED_PSEUDO_CLASSES.has(name)) {
                compound.unsupported = true;
                continue;
            }
            if (name === "not") {
                const inner = args ? parseSelector(args) : null;
                if (!inner || inner.length !== 1 || inner[0].segments.length !== 1) {
                    compound.unsupported = true;
                    continue;
                }
                compound.pseudoClasses.push({ name, compound: inner[0].segments[0].compound });
                continue;
            }
            compound.pseudoClasses.push({ name });
            continue;
        }

        if (character === "*") {
            index++;
            continue;
        }

        if (character === "|") {
            index++;
            continue;
        }

        if (index === 0) {
            const identifier = readIdentifier(text, 0);
            if (identifier.value === "") return null;
            compound.tag = identifier.value.toLowerCase();
            index = identifier.end;
            continue;
        }

        return null;
    }

    if (
        compound.tag === null &&
        compound.ids.length === 0 &&
        compound.classes.length === 0 &&
        compound.attributes.length === 0 &&
        compound.pseudoClasses.length === 0 &&
        !compound.pseudoElement
    ) {
        return null;
    }

    return compound;
};

const parseSelectorTokens = (text) => {
    const tokens = [];
    let index = 0;
    let pendingCombinator = null;

    while (index < text.length) {
        let sawWhitespace = false;

        while (index < text.length && /\s/.test(text[index])) {
            sawWhitespace = true;
            index++;
        }

        if (index >= text.length) break;

        if (">+~".includes(text[index])) {
            const combinator = text[index];
            const last = tokens[tokens.length - 1];
            if (last?.type === "combinator") tokens[tokens.length - 1] = { type: "combinator", value: combinator };
            else if (last?.type === "compound") tokens.push({ type: "combinator", value: combinator });
            else return null;
            index++;
            pendingCombinator = null;
            continue;
        }

        if (sawWhitespace && tokens.length > 0 && tokens[tokens.length - 1]?.type === "compound") {
            pendingCombinator = " ";
        }

        const start = index;
        let quote = null;
        let brackets = 0;
        let parentheses = 0;

        while (index < text.length) {
            const character = text[index];

            if (quote) {
                if (character === "\\") index++;
                else if (character === quote) quote = null;
            } else if (character === '"' || character === "'") {
                quote = character;
            } else if (character === "[") {
                brackets++;
            } else if (character === "]") {
                brackets = Math.max(0, brackets - 1);
            } else if (character === "(") {
                parentheses++;
            } else if (character === ")") {
                parentheses = Math.max(0, parentheses - 1);
            } else if (brackets === 0 && parentheses === 0 && (/\s/.test(character) || ">+~".includes(character))) {
                break;
            }
            index++;
        }

        if (index === start) return null;

        const compound = parseCompound(text.slice(start, index));
        if (!compound) return null;

        if (pendingCombinator !== null && tokens.length > 0 && tokens[tokens.length - 1]?.type === "compound") {
            tokens.push({ type: "combinator", value: pendingCombinator });
        }
        pendingCombinator = null;

        tokens.push({ type: "compound", compound });
    }

    return tokens;
};

const specificityOf = (compound) =>
    compound.ids.length * 100 +
    (compound.classes.length + compound.attributes.length + compound.pseudoClasses.length) * 10 +
    (compound.tag ? 1 : 0);

export const parseSelector = (text) => {
    const tokens = parseSelectorTokens(text);
    if (!tokens || tokens.length === 0) return null;
    if (tokens[0].type !== "compound" || tokens[tokens.length - 1].type !== "compound") return null;

    const segments = [];
    let pendingCombinator = null;
    let specificity = 0;

    for (const token of tokens) {
        if (token.type === "combinator") {
            pendingCombinator = token.value;
            continue;
        }

        if (token.compound.pseudoElement) return null;
        if (token.compound.unsupported) return null;

        specificity += specificityOf(token.compound);
        segments.push({
            combinator: pendingCombinator,
            compound: token.compound,
        });
        pendingCombinator = null;
    }

    if (segments.length === 0 || segments[0].combinator !== null) return null;

    return { text: text.trim(), segments, specificity };
};

const parentElementOf = (element) => {
    const parent = element.parentNode;
    if (parent && parent.nodeType === 1) return parent;

    return null;
};

const previousElementOf = (element) => {
    let sibling = element.previousSibling;

    while (sibling) {
        if (sibling.nodeType === 1) return sibling;
        sibling = sibling.previousSibling;
    }

    return null;
};

const nextElementOf = (element) => {
    let sibling = element.nextSibling;

    while (sibling) {
        if (sibling.nodeType === 1) return sibling;
        sibling = sibling.nextSibling;
    }

    return null;
};

const attributeMatches = (element, condition) => {
    const value = element.getAttribute(condition.name);

    if (value === null) return false;
    if (condition.operator === null) return true;
    if (condition.value === null) return false;

    if (condition.operator === "=") return value === condition.value;
    if (condition.operator === "~=") return value.split(/\s+/).includes(condition.value);
    if (condition.operator === "|=") return value === condition.value || value.startsWith(`${condition.value}-`);
    if (condition.operator === "^=") return value.startsWith(condition.value);
    if (condition.operator === "$=") return value.endsWith(condition.value);
    if (condition.operator === "*=") return value.includes(condition.value);

    return false;
};

const pseudoClassMatches = (element, pseudo) => {
    if (pseudo.name === "root") return element.nodeName === "HTML";
    if (pseudo.name === "not") return !compoundMatches(element, pseudo.compound);
    if (pseudo.name === "first-child") return previousElementOf(element) === null;
    if (pseudo.name === "last-child") return nextElementOf(element) === null;
    if (pseudo.name === "only-child") return previousElementOf(element) === null && nextElementOf(element) === null;

    if (pseudo.name === "first-of-type" || pseudo.name === "last-of-type") {
        const sameType = (sibling) => sibling.nodeType === 1 && sibling.nodeName === element.nodeName;

        if (pseudo.name === "first-of-type") {
            let sibling = element.previousSibling;
            while (sibling) {
                if (sameType(sibling)) return false;
                sibling = sibling.previousSibling;
            }
            return true;
        }

        let sibling = element.nextSibling;
        while (sibling) {
            if (sameType(sibling)) return false;
            sibling = sibling.nextSibling;
        }
        return true;
    }

    return false;
};

const compoundMatches = (element, compound) => {
    if (compound.tag && compound.tag !== element.nodeName.toLowerCase()) return false;

    if (compound.ids.length > 0) {
        const id = element.getAttribute("id");
        if (!compound.ids.every((expected) => id === expected)) return false;
    }

    if (compound.classes.length > 0) {
        const classes = (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
        if (!compound.classes.every((expected) => classes.includes(expected))) return false;
    }

    if (!compound.attributes.every((condition) => attributeMatches(element, condition))) return false;
    if (!compound.pseudoClasses.every((pseudo) => pseudoClassMatches(element, pseudo))) return false;

    return true;
};

const selectorMatchesAt = (element, selector, index) => {
    const segment = selector.segments[index];

    if (!compoundMatches(element, segment.compound)) return false;
    if (index === 0) return true;

    const combinator = segment.combinator;
    const previousIndex = index - 1;

    if (combinator === ">") {
        const parent = parentElementOf(element);
        return parent ? selectorMatchesAt(parent, selector, previousIndex) : false;
    }

    if (combinator === " ") {
        let ancestor = parentElementOf(element);
        while (ancestor) {
            if (selectorMatchesAt(ancestor, selector, previousIndex)) return true;
            ancestor = parentElementOf(ancestor);
        }
        return false;
    }

    if (combinator === "+") {
        const previous = previousElementOf(element);
        return previous ? selectorMatchesAt(previous, selector, previousIndex) : false;
    }

    if (combinator === "~") {
        let previous = previousElementOf(element);
        while (previous) {
            if (selectorMatchesAt(previous, selector, previousIndex)) return true;
            previous = previousElementOf(previous);
        }
        return false;
    }

    return false;
};

export const selectorMatches = (element, selector) =>
    selectorMatchesAt(element, selector, selector.segments.length - 1);

export const parseStyleSheets = (cssTexts) => {
    const rules = [];
    let order = 0;

    for (const css of cssTexts) {
        if (typeof css !== "string" || css.trim() === "") continue;

        for (const rule of parseStylesheetText(css)) {
            rules.push({ ...rule, order: order++ });
        }
    }

    return rules;
};

const expandShorthand = (property, value) => {
    if (property === "margin" || property === "padding") {
        const tokens = [];
        let current = "";
        let quote = null;
        let parentheses = 0;

        for (const character of value.trim()) {
            if (quote) {
                current += character;
                if (character === quote) quote = null;
                continue;
            }
            if (character === '"' || character === "'") {
                quote = character;
                current += character;
            } else if (character === "(") {
                parentheses++;
                current += character;
            } else if (character === ")") {
                parentheses = Math.max(0, parentheses - 1);
                current += character;
            } else if (/\s/.test(character) && parentheses === 0) {
                if (current !== "") {
                    tokens.push(current);
                    current = "";
                }
            } else {
                current += character;
            }
        }
        if (current !== "") tokens.push(current);

        if (tokens.length === 0 || tokens.length > 4) return [];

        const [top, right = top, bottom = top, left = right] = tokens;

        return [
            [`${property}-top`, top],
            [`${property}-right`, right],
            [`${property}-bottom`, bottom],
            [`${property}-left`, left],
        ];
    }

    if (property === "font") {
        const expansions = [];
        const tokens = value.trim().split(/\s+/);
        const sizeIndex = tokens.findIndex(
            (token) => /^(?:\d|\.|[a-z]+\d|[a-z]+$)/i.test(token) && isFontSizeToken(token),
        );

        if (sizeIndex < 0) return [];

        const size = tokens[sizeIndex].split("/")[0];
        expansions.push(["font-size", size]);

        for (const token of tokens.slice(0, sizeIndex)) {
            const lower = token.toLowerCase();
            if (lower === "italic" || lower === "oblique") expansions.push(["font-style", lower]);
            else if (lower === "bold" || lower === "bolder" || lower === "lighter" || /^\d{3}$/.test(lower)) {
                expansions.push(["font-weight", lower]);
            }
        }

        return expansions;
    }

    return [[property, value]];
};

const isFontSizeToken = (token) => {
    const lower = token.toLowerCase().split("/")[0];

    return (
        FONT_SIZE_KEYWORDS.has(lower) ||
        lower === "smaller" ||
        lower === "larger" ||
        /^-?(?:\d+\.?\d*|\.\d+)(?:px|pt|pc|in|cm|mm|em|rem|ex|%)$/i.test(lower) ||
        /^\d+(?:\.\d+)?$/.test(lower)
    );
};

const parseFontSize = (value, parentSize) => {
    const lower = value.trim().toLowerCase();

    if (FONT_SIZE_KEYWORDS.has(lower)) return FONT_SIZE_KEYWORDS.get(lower);
    if (lower === "smaller") return parentSize * 0.8;
    if (lower === "larger") return parentSize * 1.2;
    if (lower === "inherit") return parentSize;

    const match = lower.match(/^(-?(?:\d+\.?\d*|\.\d+))(px|pt|pc|in|cm|mm|em|rem|ex|%)?$/);
    if (!match) return parentSize;

    const number = Number(match[1]);
    const unit = match[2] ?? "px";

    if (unit === "%") return (parentSize * number) / 100;
    if (unit === "em") return parentSize * number;
    if (unit === "rem") return ROOT_FONT_SIZE_PX * number;
    if (unit === "ex") return parentSize * 0.5 * number;
    if (unit === "pt") return (number * 4) / 3;
    if (unit === "pc") return number * 16;
    if (unit === "in") return number * 96;
    if (unit === "cm") return (number * 96) / 2.54;
    if (unit === "mm") return (number * 96) / 25.4;

    return number;
};

const parseLength = (value, fontSize, percentBase = NOMINAL_WIDTH_PX) => {
    const lower = value.trim().toLowerCase();
    if (lower === "" || lower === "auto" || lower === "none" || lower === "initial" || lower === "unset") return 0;

    const match = lower.match(/^(-?(?:\d+\.?\d*|\.\d+))(px|pt|pc|in|cm|mm|em|rem|ex|%)?$/);
    if (!match) return 0;

    const number = Number(match[1]);
    const unit = match[2] ?? "px";

    if (unit === "%") return (number / 100) * percentBase;
    if (unit === "em") return number * fontSize;
    if (unit === "rem") return number * ROOT_FONT_SIZE_PX;
    if (unit === "ex") return number * 0.5 * fontSize;
    if (unit === "pt") return (number * 4) / 3;
    if (unit === "pc") return number * 16;
    if (unit === "in") return number * 96;
    if (unit === "cm") return (number * 96) / 2.54;
    if (unit === "mm") return (number * 96) / 25.4;

    return number;
};

const parseFontWeight = (value, parentWeight) => {
    const lower = value.trim().toLowerCase();

    if (lower === "normal") return 400;
    if (lower === "bold") return 700;
    if (lower === "bolder") return Math.min(900, parentWeight + 100);
    if (lower === "lighter") return Math.max(100, parentWeight - 100);
    if (lower === "inherit") return parentWeight;
    if (/^\d+(?:\.\d+)?$/.test(lower)) return Number(lower);
    if (/^(?:[1-9]00)$/.test(lower)) return Number(lower);

    return parentWeight;
};

const parseFontStyle = (value, parentStyle) => {
    const lower = value.trim().toLowerCase();

    if (lower === "italic" || lower === "oblique") return "italic";
    if (lower === "normal") return "normal";
    if (lower === "inherit") return parentStyle;

    return parentStyle;
};

const normalizeTextAlign = (value, parentAlign) => {
    const lower = value.trim().toLowerCase();

    if (lower === "inherit") return parentAlign;
    if (lower === "left" || lower === "start" || lower === "-webkit-left" || lower === "-moz-left") return "left";
    if (lower === "right" || lower === "end" || lower === "-webkit-right" || lower === "-moz-right") return "right";
    if (lower === "center" || lower === "-webkit-center" || lower === "-moz-center") return "center";
    if (lower === "justify") return "justify";

    return parentAlign;
};

const parseStyleAttribute = (element) => {
    const style = element.getAttribute?.("style");
    if (typeof style !== "string" || style.trim() === "") return [];

    return parseCssDeclarations(style).map((declaration, index) => ({
        ...declaration,
        inline: true,
        specificity: 1000,
        order: Number.MAX_SAFE_INTEGER - 10000 + index,
    }));
};

const collectDeclarations = (element, rules) => {
    const declarations = [];

    for (const rule of rules) {
        if (!selectorMatches(element, rule.selector)) continue;

        for (const [index, declaration] of rule.declarations.entries()) {
            declarations.push({
                property: declaration.property,
                value: declaration.value,
                important: declaration.important,
                inline: false,
                specificity: rule.selector.specificity,
                order: rule.order * 1000 + index,
            });
        }
    }

    declarations.push(...parseStyleAttribute(element));

    return declarations.sort(
        (left, right) =>
            Number(left.important) - Number(right.important) ||
            Number(left.inline) - Number(right.inline) ||
            left.specificity - right.specificity ||
            left.order - right.order,
    );
};

// A browser gives these styles to the tags when the book has no rule for them.
const TAG_FONT_STYLES = new Map([
    ["EM", "italic"],
    ["I", "italic"],
]);
const TAG_FONT_WEIGHTS = new Map([
    ["B", 700],
    ["STRONG", 700],
]);

const defaultDisplay = (nodeName) => (BLOCK_TAGS.has(nodeName) ? "block" : "inline");

export function createStyleEngine(cssTexts = []) {
    const rules = parseStyleSheets(cssTexts);
    const cache = new WeakMap();

    const compute = (element) => {
        if (cache.has(element)) return cache.get(element);

        const parent = parentElementOf(element);
        const parentStyle = parent ? compute(parent) : DEFAULT_STYLE;
        const declarations = collectDeclarations(element, rules);
        const raw = new Map();

        for (const declaration of declarations) {
            for (const [property, value] of expandShorthand(declaration.property, declaration.value)) {
                raw.set(property, value);
            }
        }

        const nodeName = String(element.nodeName ?? "").toUpperCase();
        const fontSize = raw.has("font-size")
            ? parseFontSize(raw.get("font-size"), parentStyle.fontSize)
            : parentStyle.fontSize;
        const fontStyle = raw.has("font-style")
            ? parseFontStyle(raw.get("font-style"), parentStyle.fontStyle)
            : (TAG_FONT_STYLES.get(nodeName) ?? parentStyle.fontStyle);
        const fontWeight = raw.has("font-weight")
            ? parseFontWeight(raw.get("font-weight"), parentStyle.fontWeight)
            : (TAG_FONT_WEIGHTS.get(nodeName) ?? parentStyle.fontWeight);
        const textAlign = raw.has("text-align")
            ? normalizeTextAlign(raw.get("text-align"), parentStyle.textAlign)
            : parentStyle.textAlign;
        const textIndent = raw.has("text-indent")
            ? parseLength(raw.get("text-indent"), fontSize)
            : parentStyle.textIndent;
        const letterSpacing = raw.has("letter-spacing")
            ? inheritOrLength(raw.get("letter-spacing"), fontSize, parentStyle.letterSpacing)
            : parentStyle.letterSpacing;
        const display = raw.get("display")?.toLowerCase() ?? defaultDisplay(nodeName);
        const hasBox = hasBoxDecoration(raw);

        const style = {
            display,
            marginTop: raw.has("margin-top")
                ? inheritOrLength(raw.get("margin-top"), fontSize, parentStyle.marginTop)
                : 0,
            marginRight: raw.has("margin-right")
                ? inheritOrLength(raw.get("margin-right"), fontSize, parentStyle.marginRight)
                : 0,
            marginBottom: raw.has("margin-bottom")
                ? inheritOrLength(raw.get("margin-bottom"), fontSize, parentStyle.marginBottom)
                : 0,
            marginLeft: raw.has("margin-left")
                ? inheritOrLength(raw.get("margin-left"), fontSize, parentStyle.marginLeft)
                : 0,
            paddingTop: raw.has("padding-top")
                ? inheritOrLength(raw.get("padding-top"), fontSize, parentStyle.paddingTop)
                : 0,
            paddingRight: raw.has("padding-right")
                ? inheritOrLength(raw.get("padding-right"), fontSize, parentStyle.paddingRight)
                : 0,
            paddingBottom: raw.has("padding-bottom")
                ? inheritOrLength(raw.get("padding-bottom"), fontSize, parentStyle.paddingBottom)
                : 0,
            paddingLeft: raw.has("padding-left")
                ? inheritOrLength(raw.get("padding-left"), fontSize, parentStyle.paddingLeft)
                : 0,
            fontSize,
            fontStyle,
            fontWeight,
            textAlign,
            textIndent,
            letterSpacing,
            textTransform: (raw.get("text-transform") ?? parentStyle.textTransform).toLowerCase(),
            pageBreakAfter: (raw.get("page-break-after") ?? raw.get("break-after") ?? "auto").toLowerCase(),
            pageBreakBefore: (raw.get("page-break-before") ?? raw.get("break-before") ?? "auto").toLowerCase(),
            hasBox,
        };

        cache.set(element, style);
        return style;
    };

    return {
        rules,
        styleOf: compute,
    };
}

const inheritOrLength = (value, fontSize, inheritedValue) => {
    const lower = value.trim().toLowerCase();
    if (lower === "inherit") return inheritedValue;

    return parseLength(value, fontSize);
};

const hasBoxDecoration = (raw) => {
    const background = raw.get("background-color") ?? raw.get("background") ?? "";
    const backgroundValue = background.trim().toLowerCase();
    const hasBackground =
        backgroundValue !== "" && !/^(?:none|transparent|initial|inherit|unset)\b/.test(backgroundValue);
    const borderProperties = [
        "border",
        "border-top",
        "border-right",
        "border-bottom",
        "border-left",
        "border-width",
        "border-style",
    ];
    const hasBorder = borderProperties.some((property) => {
        const value = raw.get(property);
        if (!value) return false;
        const lower = value.trim().toLowerCase();
        if (/^(?:none|0|0px|initial|inherit|unset|hidden)\b/.test(lower)) return false;
        if (
            /\b(?:none|hidden|0|0px)\b/.test(lower) &&
            !/\b(?:solid|dashed|dotted|double|groove|ridge|inset|outset)\b/.test(lower)
        ) {
            return false;
        }

        return true;
    });

    return hasBackground || hasBorder;
};

export { DEFAULT_STYLE };
