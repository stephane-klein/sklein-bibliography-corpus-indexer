// Small helpers for HTML text.

import { unescapeHtml } from "../lib/text.js";

// These tags do not separate words: "propor<span></span>tion" is one word.
const INLINE_RE = /<\/?(?:a|abbr|b|big|cite|em|font|i|q|s|small|span|strong|sub|sup|u)\b[^>]*>/giu;

export const plainText = (html) =>
    unescapeHtml(
        html
            .replace(/<!--.*?-->/gsu, "")
            .replace(INLINE_RE, "")
            .replace(/<[^>]*>/gu, " "),
    )
        .replace(/\s+/gu, " ")
        .trim();

export const bodyOf = (html) => html.replace(/^.*?<body\b[^>]*>/isu, "").replace(/<(style|script)\b.*?<\/\1>/gisu, "");
