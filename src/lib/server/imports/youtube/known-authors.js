import { sql } from "#lib/server/pg.js";

export async function listKnownAuthors({ db = sql } = {}) {
    const rows = await db`
        SELECT DISTINCT unnest(authors) AS author
          FROM hierarchical_content_nodes
         ORDER BY author
    `;

    return rows.map(({ author }) => author);
}

const comparisonKey = (name) =>
    name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== "")
        .join(" ");

// Gives the proposed authors the spelling of the corpus. Accents, capitals and hyphens do
// not make a new author. Returns { authors, unknown_authors }.
export function matchKnownAuthors(proposedAuthors, knownAuthors) {
    const spellings = new Map(knownAuthors.map((author) => [comparisonKey(author), author]));
    const authors = [...new Set(proposedAuthors.map((author) => spellings.get(comparisonKey(author)) ?? author))];

    return { authors, unknown_authors: authors.filter((author) => !spellings.has(comparisonKey(author))) };
}

// The administrator confirms the authors when nobody is proposed or when a name is new.
export const needsAuthorConfirmation = ({ authors, unknown_authors: unknownAuthors }) =>
    authors.length === 0 || unknownAuthors.length > 0;
