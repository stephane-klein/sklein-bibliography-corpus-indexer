import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import { DOCUMENT_KINDS, RRF_K, searchDocuments } from "#lib/server/document-search.js";
import { getEmbeddingInfo } from "#lib/server/embedding.js";
import { logger } from "#lib/server/logger.js";
import { recordMcpAccess } from "#lib/server/mcp-access-log.js";
import { buildLargeReadWarning, buildSemanticNextStep, buildSlowQueryHint } from "#lib/server/search-diagnostics.js";
import {
    DEFAULT_MAX_OUTPUT_CHARS,
    LARGE_RESULT_ROWS,
    MAX_CLIENT_SESSION_ID_CHARS,
    MAX_OUTPUT_CHARS,
    MAX_QUERY_CHARS,
    MAX_VECTORIZE_TEXTS,
    MAX_VECTORIZE_TEXT_CHARS,
    SLOW_QUERY_MS,
} from "./config.js";
import { CollectionReferenceError, collectionReferenceFromArgs, collectionUrl } from "./collection-url.js";
import { resolveCollection, resolveCollectionNodeIds } from "./collection-reference.js";
import { listUserCollections, readCollectionPage } from "./collection-read.js";
import { collectionBodyText } from "./collection-text.js";
import { getQueryEmbeddings } from "./query-embeddings.js";
import { getReadOnlyTablesSchema, sqlReadonly } from "./mcp-readonly-db.js";
import {
    buildDocumentHeader,
    clampDocumentOffset,
    formatDocumentPage,
    formatOutline,
    isTruncatedOutline,
    isValidNanoid,
} from "./read-document.js";
import { readContentNode } from "./read-document-db.js";
import { citationUrl, clampInteger, normalizeWords, toSemanticResult } from "./semantic-search.js";
import {
    applyVectorizeVectors,
    assertReadOnlySingleStatement,
    extractVectorizeTexts,
    VectorizeSqlError,
} from "./vectorize-sql.js";

const TOOL_NAME = "readOnlySqlQuery";
const SEMANTIC_TOOL_NAME = "semanticSearch";
const READ_DOCUMENT_TOOL_NAME = "readDocument";
const LIST_COLLECTIONS_TOOL_NAME = "listCollections";
const READ_COLLECTION_TOOL_NAME = "readCollection";
const MAX_SEMANTIC_QUERY_CHARS = 2000;
const MAX_SEMANTIC_RESULTS = 20;
const DEFAULT_SEMANTIC_RESULTS = 10;
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;
const CLIENT_SESSION_META_KEY = "ai.opencode/sessionID";

const MCP_INSTRUCTIONS = `The corpus contains source documents and derived documents. A derived document
summarizes, synthesizes, analyses, compares, translates, extracts, compiles or
collates one or more sources. derivative_kind is NULL for a source; otherwise it
is summary, synthesis, analysis, comparison, translation, extraction,
compilation or collation. derivative_variant is a free label.

content_node_sources links a derived node (node_id) to each source
(source_content_node_id). role is primary, secondary or compared; position orders
the sources. A source can have several derivatives, and a derivative can itself be
a source of another derivative. content_node_sources is the authoritative source
graph; metadata->'derivative' is the raw import.

metadata stores the frontmatter. For a derived document, metadata->'translation'
gives translator, method (human, machine or machine_post_edited) and translated_at;
metadata->'llm' gives provider, model, prompt_id and prompt_version.

semanticSearch returns derivative_kind and derivative_variant. A non-null
derivative_kind means the result is derived, not the original. Read its sources
with readOnlySqlQuery on content_node_sources before treating it as the source.
Use a translation to read a source in another language, a summary for an overview,
and an analysis for interpretation; cite the source for its claims. To list the
derivatives of a source, join content_node_sources on source_content_node_id; to
list a kind, filter derivative_kind.

Use readDocument to read one Markdown-backed node by nanoid. It returns one page of
Markdown and a next_offset. A container has no text: it returns its section outline;
read each section with readDocument. Do not read a large node with readOnlySqlQuery.

Quotations: a chunk with quote_kind = 'exergue' or 'citation' contains quoted
words, not the document author's own speech. Attribute it to quote_attribution
when that field is not null; do not present the quotation as the document
author's claim. In Markdown, lines starting with > form a blockquote and a final
paragraph starting with — names the quoted person. A blockquote whose first line
starts with [!TYPE] is a callout from the document, not a quotation. In
[!TYPE|déduit] Title, a model wrote the title: do not attribute it to the author.

Speakers: when speaker_attribution is 'text', the document is a dialogue and a model
deduced the speaker names ("**Name :**" at the start of a paragraph) from the text. Some
names can be wrong, mostly in short replies. Say that the attribution is automatic when
you quote a speaker, and give timecode_url so that the reader can check. Do not build an
argument on who said a sentence without this check. "Intervenant non identifié" or
"Unidentified speaker" means that the speaker is unknown. In SQL, read
metadata->>'speaker_attribution'.

Citation: a semanticSearch result carries an absolute url that opens the cited
passage on the site, anchored at its chunk. A readDocument header carries the url
of the document. Use these urls when you cite a passage.`;

function readClientSessionId(meta) {
    const value = meta?.[CLIENT_SESSION_META_KEY];

    if (typeof value !== "string") {
        return null;
    }

    const trimmed = value.trim();

    return trimmed.length === 0 ? null : trimmed.slice(0, MAX_CLIENT_SESSION_ID_CHARS);
}

function buildInstructions(origin) {
    if (!origin) {
        return MCP_INSTRUCTIONS;
    }

    return (
        `${MCP_INSTRUCTIONS}\n\n` +
        `The public site origin is ${origin}. A chunk citation URL is ` +
        `${origin}/documents/<nanoid>/#chunk-<chunk_index>.`
    );
}

const TOOL_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const TOOL_META = { securitySchemes: [{ type: "oauth2", scopes: ["mcp:read"] }] };

function accessLogIdentity(context, clientInfo, clientSessionId) {
    return {
        transportSessionId: context.sessionId,
        clientSessionId,
        tokenId: context.tokenId,
        oauthGrantId: context.oauthGrantId,
        oauthClientId: context.oauthClientId,
        oauthClientName: context.oauthClientName,
        userId: context.userId,
        clientName: clientInfo.name,
        clientVersion: clientInfo.version,
        ip: context.ip,
    };
}

export async function createMcpReadonlyServer({ context }) {
    const schema = await getReadOnlyTablesSchema();
    const embeddingInfo = readEmbeddingInfo();
    const server = new Server(
        {
            name: "sklein-bibliography-corpus-indexer-mcp-readonly",
            title: "Bibliography corpus",
            description: "Search the bibliography corpus and read indexed documents, transcriptions and notes.",
            version: "1.0.0",
        },
        { capabilities: { tools: {} }, instructions: buildInstructions(context.origin) },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [
            {
                name: TOOL_NAME,
                annotations: TOOL_ANNOTATIONS,
                _meta: TOOL_META,
                description:
                    "Read-only SQL over the bibliography corpus (documents, chunks, source links). " +
                    "BM25 keyword search, vector search with vectorize('text')/<=>, and RRF; " +
                    "semanticSearch fuses both.\n" +
                    "Derived documents: derivative_kind is NULL for a source, or summary, analysis, " +
                    "translation, etc.; content_node_sources links them to their sources; metadata " +
                    "holds translator and model details.\n" +
                    `Available tables:\n${schema}\n` +
                    "Semantics and tips:\n" +
                    "  - hierarchical_content_nodes has one row per content node: a work or part (no\n" +
                    "    markdown_source_file, empty content) or a Markdown-backed section. Columns include\n" +
                    "    nanoid, slug, parent_id, depth, position, title, authors (text[]), source_url,\n" +
                    "    source_kind, language ('fr' or 'en'), original_published_date,\n" +
                    "    video_duration_seconds (source video length in seconds, nullable), content,\n" +
                    "    content_fr, content_en, metadata, derivative_kind, derivative_variant,\n" +
                    "    markdown_source_file (nullable).\n" +
                    "    derivative_kind is NULL for a source node; otherwise it is summary, synthesis,\n" +
                    "    analysis, comparison, translation, extraction, compilation or collation.\n" +
                    "    derivative_variant is a free label. metadata stores the imported frontmatter;\n" +
                    "    metadata->'derivative', metadata->'translation' and metadata->'llm' hold the\n" +
                    "    derivation, translator and generation details.\n" +
                    "  - content_chunks has one row per paragraph: content_node_id, chunk_index, heading_path,\n" +
                    "    content, content_token_count, start_seconds, quote_kind, quote_attribution,\n" +
                    "    embedding, embedding_model, embedding_dimension, embedding_strategy,\n" +
                    "    embedding_input_format, embedding_input_type.\n" +
                    "    start_seconds is the start of the passage in the source video, in seconds; it is\n" +
                    "    null when the chunk has no timecode. A video transcript may also keep an inline\n" +
                    "    [mm:ss] marker at the start of content. quote_kind is 'exergue' or 'citation'\n" +
                    "    for a quoted passage (null otherwise); quote_attribution names the quoted person\n" +
                    "    when present. Do not attribute quoted words to the document author.\n" +
                    "  - Join them with content_chunks.content_node_id = hierarchical_content_nodes.id.\n" +
                    "  - content_node_sources has one row per source of a derived node: node_id,\n" +
                    "    source_content_node_id, role ('primary', 'secondary', 'compared'), position.\n" +
                    "    role is how the source contributes; position orders the sources. Join\n" +
                    "    s.node_id = n.id for the derived node and s.source_content_node_id = src.id\n" +
                    "    for the source node.\n" +
                    "  - Example sources: SELECT s.position, s.role, src.nanoid, src.title\n" +
                    "    FROM content_node_sources s\n" +
                    "    JOIN hierarchical_content_nodes src ON src.id = s.source_content_node_id\n" +
                    "    WHERE s.node_id = 42 ORDER BY s.position.\n" +
                    "  - Example derivatives of a source: SELECT n.nanoid, n.title, n.derivative_kind\n" +
                    "    FROM content_node_sources s\n" +
                    "    JOIN hierarchical_content_nodes n ON n.id = s.node_id\n" +
                    "    WHERE s.source_content_node_id = 42 ORDER BY n.title.\n" +
                    "  - Example translation metadata: SELECT metadata->'translation'->>'translator' AS translator,\n" +
                    "    metadata->'translation'->>'method' AS method,\n" +
                    "    metadata->'translation'->>'translated_at' AS translated_at,\n" +
                    "    metadata->'llm'->>'model' AS model\n" +
                    "    FROM hierarchical_content_nodes WHERE id = 42.\n" +
                    "  - For an excerpt, use left(content, 500) instead of the full content column.\n" +
                    "  - When reading passages, filter on content_node_id and chunk_index from\n" +
                    "    semanticSearch. Do not select every chunk of a document; large reads are\n" +
                    "    truncated and trigger a warning.\n" +
                    "  - A chunk citation link is /documents/<nanoid>/#chunk-<chunk_index>; join\n" +
                    "    content_chunks to hierarchical_content_nodes to get the nanoid.\n" +
                    "  - For a whole Markdown document, use readDocument with its nanoid instead of\n" +
                    "    selecting content.\n" +
                    "  - BM25 on nodes: WHERE (content_fr @@@ pdb.parse('terms', lenient => true)\n" +
                    "    OR content_en @@@ pdb.parse('terms', lenient => true)). content_fr holds French\n" +
                    "    content, content_en English content; rank with ORDER BY pdb.score(id) DESC.\n" +
                    "  - BM25 on content_chunks still uses the single content column.\n" +
                    embeddingTips(embeddingInfo) +
                    "  - Only one SELECT, WITH ... SELECT or EXPLAIN SELECT statement is allowed per call.\n" +
                    "  - Use purpose to say why the query is run; it is recorded in the access log.\n" +
                    performanceTips() +
                    vectorSearchSection(embeddingInfo) +
                    rankFusionSection(embeddingInfo),
                inputSchema: {
                    type: "object",
                    properties: {
                        query: {
                            type: "string",
                            description: "The read-only SQL query to execute",
                        },
                        purpose: {
                            type: "string",
                            description: "Describe the purpose of this query in under 400 characters.",
                            maxLength: 400,
                        },
                        maxCharacters: {
                            type: "integer",
                            minimum: 1,
                            description:
                                `Optional cap on the number of characters returned, so large results ` +
                                `are truncated. Defaults to ${DEFAULT_MAX_OUTPUT_CHARS}. ` +
                                "Prefer adding LIMIT or narrowing the filter to get the full data.",
                        },
                        jit: {
                            type: "boolean",
                            description:
                                "Optional. true forces JIT compilation for this query; false disables it. " +
                                "Omit to use the server default (JIT on, compiled above the cost thresholds). " +
                                "JIT helps long scans, joins, sorts and regexp over many rows; it slows short queries.",
                        },
                    },
                    required: ["query", "purpose"],
                },
            },
            {
                name: SEMANTIC_TOOL_NAME,
                annotations: TOOL_ANNOTATIONS,
                _meta: TOOL_META,
                description:
                    "Hybrid BM25 + vector search over the corpus, fused with Reciprocal Rank Fusion; " +
                    "returns the best matching passage per document.\n" +
                    "Use it first for questions like 'what does this author say about X?'. Then read " +
                    "a returned passage with readOnlySqlQuery, using content_node_id and chunk_index, " +
                    "or read the whole document with readDocument. Do not select every chunk of a document.\n" +
                    "Each result contains content_node_id, nanoid, title, authors, " +
                    "original_published_date, video_duration_seconds, source_url, kind, derivative_kind, " +
                    "derivative_variant, speaker_attribution, chunk_index, heading_path, quote_kind, quote_attribution, " +
                    "timecode_seconds, timecode_url, excerpt, distance, bm25_rank, vector_rank, rrf and url. " +
                    "quote_kind is 'exergue' or 'citation' when the passage is quoted speech; " +
                    "quote_attribution names the quoted person when present. Attribute such words to " +
                    "quote_attribution, not to the document author. " +
                    "speaker_attribution is 'text' when a model deduced the speaker names of a dialogue " +
                    "from the text: some names can be wrong, so never present them as certain. It is null " +
                    "for other documents. " +
                    "video_duration_seconds is the source video length in seconds; null when the " +
                    "document has no video. " +
                    "timecode_seconds is the start of the passage in the source video, in seconds; " +
                    "timecode_url is the YouTube link at that second. Both are null when the passage " +
                    "has no timecode. " +
                    "url is an absolute link to the cited passage on the site, anchored at its chunk; " +
                    "use it when you cite a passage. " +
                    "kind is 'book' or 'document'. derivative_kind is null for a source node, or " +
                    "summary, synthesis, analysis, comparison, translation, extraction, compilation " +
                    "or collation for a derived node. A non-null derivative_kind means the result " +
                    "is derived, not the original; read its sources with readOnlySqlQuery on " +
                    "content_node_sources before treating it as the source.\n" +
                    "Filters: authors and title match all words, accent- and case-insensitively; " +
                    "kind restricts results to books or documents. The tool searches all content by " +
                    "default; use readOnlySqlQuery with derivative_kind IS NULL or IS NOT NULL to " +
                    "narrow to sources or derivatives.\n" +
                    "A collection scope restricts the search to the documents of one collection and " +
                    "the chapters below them. Provide at most one of collection_nanoid, " +
                    "collection_slug and collection_url. A slug resolves for the token owner; a " +
                    "nanoid and a URL are global. Use listCollections to discover a reference.\n" +
                    (embeddingInfo
                        ? `The query embedding uses ${embeddingInfo.query_model}; the chunks use ${embeddingInfo.model}.\n`
                        : "Semantic search falls back to BM25 when the embedding provider is unavailable.\n"),
                inputSchema: {
                    type: "object",
                    properties: {
                        query: {
                            type: "string",
                            description: "Natural language question or keywords",
                        },
                        authors: {
                            anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
                            description: "Optional author name(s); all words must match",
                        },
                        title: {
                            type: "string",
                            description: "Optional title words; all words must match",
                        },
                        kind: {
                            type: "string",
                            enum: DOCUMENT_KINDS,
                            description:
                                "Optional document type: 'book' for a work whose root node has no " +
                                "Markdown file, 'document' for a Markdown-backed document. " +
                                "Omit to search both.",
                        },
                        collection_nanoid: {
                            type: "string",
                            pattern: "^[0-9a-z]{10}$",
                            description: "Optional collection nanoid, as returned by listCollections.",
                        },
                        collection_slug: {
                            type: "string",
                            description:
                                "Optional collection slug, resolved for the token owner. " +
                                "Use collection_nanoid or collection_url for another owner's collection.",
                        },
                        collection_url: {
                            type: "string",
                            description: "Optional /collections/<nanoid>/<slug>/ URL.",
                        },
                        page: {
                            type: "integer",
                            minimum: 1,
                            description: "Optional page, default 1",
                        },
                        limit: {
                            type: "integer",
                            minimum: 1,
                            maximum: MAX_SEMANTIC_RESULTS,
                            description:
                                `Optional number of documents per page, default ${DEFAULT_SEMANTIC_RESULTS}, ` +
                                `max ${MAX_SEMANTIC_RESULTS}`,
                        },
                        maxCharacters: {
                            type: "integer",
                            minimum: 1,
                            description: `Optional cap on the number of characters returned. Defaults to ${DEFAULT_MAX_OUTPUT_CHARS}.`,
                        },
                        purpose: {
                            type: "string",
                            description: "Describe the purpose of this search in under 400 characters.",
                            maxLength: 400,
                        },
                    },
                    required: ["query", "purpose"],
                },
            },
            {
                name: READ_DOCUMENT_TOOL_NAME,
                annotations: TOOL_ANNOTATIONS,
                _meta: TOOL_META,
                description:
                    "Read one content node as Markdown, in pages, by nanoid; a container returns its section outline.\n" +
                    "Returns one page of raw Markdown. The first line is an HTML comment with nanoid, " +
                    "offset, next_offset, total_chars, container, video_duration_seconds (when the " +
                    "document has a video source), speaker_attribution and url. When speaker_attribution is " +
                    "'text', the second line warns that some speaker names can be wrong. When next_offset is not null, call " +
                    "readDocument again with that offset. A blockquote (lines starting with >) is quoted " +
                    "speech unless its first line starts with [!TYPE]; a callout is document prose. " +
                    "A final paragraph starting with — names the quoted person, not the document " +
                    "author. A container (a book or a part) has no text of " +
                    "its own: the result is a table of its sections; read a section with readDocument. " +
                    "The tool reads one node, not its subtree. The frontmatter is not part of content; it " +
                    "stays in metadata. Use semanticSearch first to find a nanoid.",
                inputSchema: {
                    type: "object",
                    properties: {
                        nanoid: {
                            type: "string",
                            pattern: "^[0-9a-z]{10}$",
                            description: "The content node nanoid, as returned by semanticSearch.",
                        },
                        offset: {
                            type: "integer",
                            minimum: 0,
                            description:
                                "Character offset in the Markdown body. Defaults to 0; use next_offset " +
                                "from the previous page.",
                        },
                        maxCharacters: {
                            type: "integer",
                            minimum: 1,
                            description:
                                `Maximum number of Markdown characters to return. Defaults to ` +
                                `${DEFAULT_MAX_OUTPUT_CHARS}; max ${MAX_OUTPUT_CHARS}.`,
                        },
                        purpose: {
                            type: "string",
                            description: "Describe the purpose of this read in under 400 characters.",
                            maxLength: 400,
                        },
                    },
                    required: ["nanoid", "purpose"],
                },
            },
            {
                name: LIST_COLLECTIONS_TOOL_NAME,
                annotations: TOOL_ANNOTATIONS,
                _meta: TOOL_META,
                description:
                    "List the collections the token user can see: their own collections, collections shared with " +
                    "them and public collections, with their nanoid, slug, title, owner, draft and visibility " +
                    "fields, item count and URL. Use it to discover a collection reference for semanticSearch " +
                    "or readCollection. The list is paginated with limit and offset.",
                inputSchema: {
                    type: "object",
                    properties: {
                        limit: {
                            type: "integer",
                            minimum: 1,
                            maximum: MAX_LIST_LIMIT,
                            description: `Optional page size, default ${DEFAULT_LIST_LIMIT}, max ${MAX_LIST_LIMIT}.`,
                        },
                        offset: {
                            type: "integer",
                            minimum: 0,
                            description: "Optional offset, default 0.",
                        },
                        purpose: {
                            type: "string",
                            description: "Describe the purpose of this list in under 400 characters.",
                            maxLength: 400,
                        },
                    },
                    required: ["purpose"],
                },
            },
            {
                name: READ_COLLECTION_TOOL_NAME,
                annotations: TOOL_ANNOTATIONS,
                _meta: TOOL_META,
                description:
                    "Read one collection by reference: its title, owner, document list, and HTML body converted to text. " +
                    "Provide exactly one of collection_nanoid, collection_slug and collection_url. " +
                    "The body text is paginated: when next_offset is not null, call readCollection again with that offset. " +
                    "A missing document keeps its slug and has available=false.",
                inputSchema: {
                    type: "object",
                    properties: {
                        collection_nanoid: {
                            type: "string",
                            pattern: "^[0-9a-z]{10}$",
                            description: "Optional collection nanoid, as returned by listCollections.",
                        },
                        collection_slug: {
                            type: "string",
                            description:
                                "Optional collection slug, resolved for the token owner. " +
                                "Use collection_nanoid or collection_url for another owner's collection.",
                        },
                        collection_url: {
                            type: "string",
                            description: "Optional /collections/<nanoid>/<slug>/ URL.",
                        },
                        offset: {
                            type: "integer",
                            minimum: 0,
                            description:
                                "Character offset in the body text. Defaults to 0; use next_offset from the previous page.",
                        },
                        maxCharacters: {
                            type: "integer",
                            minimum: 1,
                            description:
                                `Optional cap on the number of body characters. Defaults to ` +
                                `${DEFAULT_MAX_OUTPUT_CHARS}; max ${MAX_OUTPUT_CHARS}.`,
                        },
                        purpose: {
                            type: "string",
                            description: "Describe the purpose of this read in under 400 characters.",
                            maxLength: 400,
                        },
                    },
                    required: ["purpose"],
                },
            },
        ],
    }));

    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
        const { name, arguments: args = {} } = request.params;
        const clientSessionId = readClientSessionId(extra?._meta);

        if (name === SEMANTIC_TOOL_NAME) {
            return handleSemanticSearch(args, context, server, clientSessionId);
        }

        if (name === READ_DOCUMENT_TOOL_NAME) {
            return handleReadDocument(args, context, server, clientSessionId);
        }

        if (name === LIST_COLLECTIONS_TOOL_NAME) {
            return handleListCollections(args, context, server, clientSessionId);
        }

        if (name === READ_COLLECTION_TOOL_NAME) {
            return handleReadCollection(args, context, server, clientSessionId);
        }

        if (name !== TOOL_NAME) {
            return errorResponse(`Unknown tool: ${name}`);
        }

        if (typeof args.query !== "string" || args.query.trim().length === 0) {
            return errorResponse("The 'query' field is required and must be a non-empty string.");
        }

        if (args.query.length > MAX_QUERY_CHARS) {
            return errorResponse(`The query is longer than the ${MAX_QUERY_CHARS} character limit.`);
        }

        if (typeof args.purpose !== "string" || args.purpose.length === 0 || args.purpose.length > 400) {
            return errorResponse("The 'purpose' field is required and must be 1 to 400 characters.");
        }

        if (args.jit !== undefined && typeof args.jit !== "boolean") {
            return errorResponse("The 'jit' field must be a boolean when provided.");
        }

        if (!sqlReadonly) {
            return errorResponse("MCP read-only access is disabled because the reader role is not configured.");
        }

        const clientInfo = server.getClientVersion?.() ?? {};
        const startedAt = Date.now();
        const originalQuery = args.query;
        const jit = typeof args.jit === "boolean" ? args.jit : null;
        const cap = Math.min(
            Number.isInteger(args.maxCharacters) && args.maxCharacters > 0
                ? args.maxCharacters
                : DEFAULT_MAX_OUTPUT_CHARS,
            MAX_OUTPUT_CHARS,
        );
        const toolArguments = {
            maxCharacters: Number.isInteger(args.maxCharacters) ? args.maxCharacters : null,
            jit,
        };

        let result;
        let databaseMs = null;
        let success = false;
        let errorStage = null;
        let truncated = false;
        let outputChars = 0;
        let resultCount = null;
        let resultTotal = null;
        let resultMeta = {};
        let embedding = { ms: null, model: null, calls: 0, cacheHits: 0, tokens: 0, costUsd: 0 };
        let response = null;

        try {
            const { ast, texts } = await extractVectorizeTexts(originalQuery);
            assertReadOnlySingleStatement(ast);

            const uniqueTexts = [...new Set(texts)];

            if (uniqueTexts.length > MAX_VECTORIZE_TEXTS) {
                throw new VectorizeSqlError(
                    `At most ${MAX_VECTORIZE_TEXTS} distinct vectorize() calls are allowed; got ${uniqueTexts.length}.`,
                );
            }

            for (const text of uniqueTexts) {
                if (text.length > MAX_VECTORIZE_TEXT_CHARS) {
                    throw new VectorizeSqlError(
                        `vectorize() text is limited to ${MAX_VECTORIZE_TEXT_CHARS} characters; got ${text.length}.`,
                    );
                }
            }

            let sql = originalQuery;

            if (uniqueTexts.length > 0) {
                const embeddings = await getQueryEmbeddings(uniqueTexts, {
                    attribution: { userId: context.userId, origin: "mcp" },
                });
                embedding = {
                    ms: embeddings.ms,
                    model: embeddings.model,
                    calls: embeddings.calls,
                    cacheHits: embeddings.cacheHits,
                    tokens: embeddings.tokens,
                    costUsd: embeddings.costUsd,
                };
                sql = await applyVectorizeVectors(ast, embeddings.vectors);
            }

            const databaseStartedAt = performance.now();
            result = await sqlReadonly.begin(async (tx) => {
                await tx`SET TRANSACTION READ ONLY`;
                await tx`SET LOCAL statement_timeout = '10s'`;
                await tx`SET LOCAL idle_in_transaction_session_timeout = '10s'`;

                if (jit !== null) {
                    // SET LOCAL keeps the choice inside this transaction, so the
                    // pooled connection returns to the role defaults afterwards.
                    await tx`SELECT set_config('jit', ${jit ? "on" : "off"}, true)`;

                    if (jit) {
                        // jit = on alone does nothing below jit_above_cost; lower
                        // the three thresholds so the compilation really runs.
                        await tx`SELECT set_config('jit_above_cost', '0', true),
                                        set_config('jit_inline_above_cost', '0', true),
                                        set_config('jit_optimize_above_cost', '0', true)`;
                    }
                }

                return await tx.unsafe(sql, []);
            });
            databaseMs = Math.round(performance.now() - databaseStartedAt);

            success = true;
        } catch (err) {
            errorStage = err.stage ?? "database";
            response = errorResponse(
                errorStage === "database"
                    ? `Query failed: ${boundedMessage(err)}. Re-run with a narrower filter or check the SQL.`
                    : boundedMessage(err),
            );
            logger.warn({ err, toolName: TOOL_NAME }, "MCP read-only query failed");
        } finally {
            if (success) {
                const text = JSON.stringify(result, null, 2) ?? "null";
                outputChars = text.length;
                resultCount = Array.isArray(result) ? result.length : result == null ? 0 : 1;
                resultTotal = resultCount;
                truncated = text.length > cap;

                const largeReadWarning = buildLargeReadWarning({
                    query: originalQuery,
                    resultCount,
                    threshold: LARGE_RESULT_ROWS,
                });
                const slowHint = buildSlowQueryHint({
                    databaseMs,
                    jit,
                    query: originalQuery,
                    threshold: SLOW_QUERY_MS,
                });
                const slowQuery = slowHint !== null;
                const noteParts = [];

                if (largeReadWarning) noteParts.push(`warning: ${largeReadWarning}`);

                if (slowHint) noteParts.push(`hint: ${slowHint}`);

                const warningNote = noteParts.length > 0 ? `\n\n[... ${noteParts.join(" ")}]` : "";
                const warnings = [];

                if (largeReadWarning) warnings.push("large_chunk_read");
                if (slowQuery) warnings.push("slow_query");

                resultMeta = {
                    ...(warnings.length > 0 ? { warning: warnings[0], warnings } : {}),
                    database_ms: databaseMs,
                };

                response = {
                    content: [
                        {
                            type: "text",
                            text: truncated
                                ? `${text.slice(0, cap)}\n\n[... truncated: showing ${cap} of ${text.length} chars — ` +
                                  `re-run with LIMIT or a narrower filter to see the rest]${warningNote}`
                                : `${text}${warningNote}`,
                        },
                    ],
                };
            }

            await recordMcpAccess({
                toolName: TOOL_NAME,
                ...accessLogIdentity(context, clientInfo, clientSessionId),
                query: originalQuery,
                purpose: args.purpose,
                toolArguments,
                success,
                errorStage,
                durationMs: Date.now() - startedAt,
                embeddingMs: embedding.ms,
                embeddingModel: embedding.model,
                vectorizeCalls: embedding.calls,
                vectorizeCacheHits: embedding.cacheHits,
                embeddingTokens: embedding.tokens,
                embeddingCostUsd: embedding.costUsd,
                inputChars: originalQuery.length,
                outputChars,
                resultCount,
                resultTotal,
                resultMeta,
                truncated,
            });
        }

        return response;
    });

    return server;
}

async function handleSemanticSearch(args, context, server, clientSessionId) {
    if (typeof args.query !== "string" || args.query.trim().length === 0) {
        return errorResponse("The 'query' field is required and must be a non-empty string.");
    }

    if (args.query.length > MAX_SEMANTIC_QUERY_CHARS) {
        return errorResponse(`The query is longer than the ${MAX_SEMANTIC_QUERY_CHARS} character limit.`);
    }

    if (typeof args.purpose !== "string" || args.purpose.length === 0 || args.purpose.length > 400) {
        return errorResponse("The 'purpose' field is required and must be 1 to 400 characters.");
    }

    const kind = typeof args.kind === "string" ? args.kind.trim() : "";

    if (kind.length > 0 && !DOCUMENT_KINDS.includes(kind)) {
        return errorResponse(`The 'kind' field must be one of: ${DOCUMENT_KINDS.join(", ")}.`);
    }

    const clientInfo = server.getClientVersion?.() ?? {};
    const startedAt = Date.now();
    const query = args.query.trim();
    const page = clampInteger(args.page, { fallback: 1, min: 1, max: 1000 });
    const limit = clampInteger(args.limit, {
        fallback: DEFAULT_SEMANTIC_RESULTS,
        min: 1,
        max: MAX_SEMANTIC_RESULTS,
    });
    const cap = Math.min(
        Number.isInteger(args.maxCharacters) && args.maxCharacters > 0 ? args.maxCharacters : DEFAULT_MAX_OUTPUT_CHARS,
        MAX_OUTPUT_CHARS,
    );
    const toolArguments = {
        authors: args.authors ?? null,
        title: args.title ?? null,
        kind: kind || null,
        collection_nanoid: args.collection_nanoid ?? null,
        collection_slug: args.collection_slug ?? null,
        collection_url: args.collection_url ?? null,
        limit,
        page,
        maxCharacters: Number.isInteger(args.maxCharacters) ? args.maxCharacters : null,
    };

    let collection;
    let collectionNodeIds = [];
    let success = false;
    let errorStage = null;
    let truncated = false;
    let outputChars = 0;
    let resultCount = null;
    let resultTotal = null;
    let resultMeta = {};
    let response;
    let embedding = { ms: null, model: null, calls: 0, cacheHits: 0, tokens: 0, costUsd: 0 };

    try {
        const reference = collectionReferenceFromArgs(args);
        collection = await resolveCollection(reference, context.userId);

        if (reference !== null && collection === null) {
            throw new CollectionReferenceError(`Collection not found: ${reference.value}.`);
        }

        if (collection !== null) {
            collectionNodeIds = await resolveCollectionNodeIds(collection.id);
        }

        const filters = {
            authors: args.authors ?? null,
            title: args.title ?? null,
            kind: kind || null,
            collection:
                collection === null
                    ? null
                    : {
                          nanoid: collection.nanoid,
                          slug: collection.slug,
                          title: collection.title,
                          url: collectionUrl(context.origin, collection),
                      },
        };

        if (collection !== null && collectionNodeIds.length === 0) {
            const payload = {
                query,
                filters,
                page: 1,
                total: 0,
                total_pages: 0,
                hybrid: false,
                semantic_error: null,
                semantic_diagnostics: { reason: "collection-empty" },
                next_step:
                    "The collection has no documents. Add documents to the collection and retry, or search without a collection.",
                documents: [],
            };
            const text = JSON.stringify(payload, null, 2) ?? "null";

            outputChars = text.length;
            resultCount = 0;
            resultTotal = 0;
            resultMeta = { collection: filters.collection, reason: "collection-empty" };
            response = { content: [{ type: "text", text }] };
            success = true;

            return response;
        }

        const result = await searchDocuments({
            q: query,
            authorWords: normalizeWords(args.authors),
            titleWords: normalizeWords(args.title),
            semantic: true,
            kind,
            requestedPage: page,
            pageSize: limit,
            nodeIds: collectionNodeIds,
            attribution: { userId: context.userId, origin: "mcp" },
        });

        if (result.semanticMeta) {
            embedding = {
                ms: result.semanticMeta.embeddingMs ?? null,
                model: result.semanticMeta.model ?? null,
                calls: result.semanticMeta.source === "provider" ? 1 : 0,
                cacheHits: result.semanticMeta.source === "cache" ? 1 : 0,
                tokens: result.semanticMeta.tokens ?? 0,
                costUsd: result.semanticMeta.costUsd ?? 0,
            };
        }

        const payload = {
            query,
            filters,
            page: result.page,
            total: result.total,
            total_pages: result.totalPages,
            hybrid: result.hybrid,
            semantic_error: result.semanticError ?? null,
            semantic_diagnostics: result.diagnostics ?? null,
            next_step: buildSemanticNextStep({
                total: result.total,
                semanticError: result.semanticError,
                diagnostics: result.diagnostics,
                filters,
            }),
            documents: result.documents.slice(0, limit).map((document) => toSemanticResult(document, context.origin)),
        };

        resultCount = payload.documents.length;
        resultTotal = payload.total;
        resultMeta = {
            hybrid: payload.hybrid,
            semantic_error: payload.semantic_error,
            semantic_source: result.semanticMeta?.source ?? null,
            total_pages: payload.total_pages,
            semantic_diagnostics: payload.semantic_diagnostics,
            collection: filters.collection,
        };

        const text = JSON.stringify(payload, null, 2) ?? "null";
        outputChars = text.length;
        truncated = text.length > cap;

        response = {
            content: [
                {
                    type: "text",
                    text: truncated
                        ? `${text.slice(0, cap)}\n\n[... truncated: showing ${cap} of ${text.length} chars — ` +
                          "reduce 'limit' or add filters]"
                        : text,
                },
            ],
        };
        success = true;
    } catch (err) {
        if (err instanceof CollectionReferenceError) {
            errorStage = "validation";
            response = errorResponse(err.message);
        } else {
            errorStage = err.stage ?? "database";
            response = errorResponse(
                errorStage === "database"
                    ? `Semantic search failed: ${boundedMessage(err)}. Re-run with a narrower query or check the database.`
                    : boundedMessage(err),
            );
            logger.warn({ err, toolName: SEMANTIC_TOOL_NAME }, "MCP semantic search failed");
        }
    } finally {
        await recordMcpAccess({
            toolName: SEMANTIC_TOOL_NAME,
            ...accessLogIdentity(context, clientInfo, clientSessionId),
            query,
            purpose: args.purpose,
            toolArguments,
            success,
            errorStage,
            durationMs: Date.now() - startedAt,
            embeddingMs: embedding.ms,
            embeddingModel: embedding.model,
            vectorizeCalls: embedding.calls,
            vectorizeCacheHits: embedding.cacheHits,
            embeddingTokens: embedding.tokens,
            embeddingCostUsd: embedding.costUsd,
            inputChars: query.length,
            outputChars,
            resultCount,
            resultTotal,
            resultMeta,
            truncated,
        });
    }

    return response;
}

async function handleReadDocument(args, context, server, clientSessionId) {
    if (!isValidNanoid(args.nanoid)) {
        return errorResponse("The 'nanoid' field must be a 10-character nanoid.");
    }

    if (typeof args.purpose !== "string" || args.purpose.length === 0 || args.purpose.length > 400) {
        return errorResponse("The 'purpose' field is required and must be 1 to 400 characters.");
    }

    const clientInfo = server.getClientVersion?.() ?? {};
    const startedAt = Date.now();
    const nanoid = args.nanoid;
    const offset = clampDocumentOffset(args.offset);
    const cap = Math.min(
        Number.isInteger(args.maxCharacters) && args.maxCharacters > 0 ? args.maxCharacters : DEFAULT_MAX_OUTPUT_CHARS,
        MAX_OUTPUT_CHARS,
    );
    const toolArguments = {
        offset,
        maxCharacters: Number.isInteger(args.maxCharacters) ? args.maxCharacters : null,
    };

    let success = false;
    let errorStage = null;
    let truncated = false;
    let outputChars = 0;
    let resultCount = null;
    let resultTotal = null;
    let resultMeta = {};
    let response;

    try {
        const node = await readContentNode({ nanoid, offset, maxCharacters: cap });

        if (!node.found) {
            errorStage = "validation";
            response = errorResponse(`Document not found: ${nanoid}.`);
        } else if (node.isContainer) {
            const sections = node.rows.length;
            const body = formatOutline({ title: node.title, rows: node.rows, maxCharacters: cap });
            const header = buildDocumentHeader({
                nanoid,
                offset: 0,
                nextOffset: null,
                totalChars: 0,
                isContainer: true,
                sections,
                videoDurationSeconds: node.videoDurationSeconds,
                url: citationUrl({ origin: context.origin, nanoid }),
            });
            const text = formatDocumentPage({ header, content: body });

            outputChars = text.length;
            resultCount = sections;
            resultTotal = sections;
            truncated = isTruncatedOutline(body);
            resultMeta = {
                offset: 0,
                next_offset: null,
                total_chars: 0,
                is_container: true,
                sections,
            };
            response = { content: [{ type: "text", text }] };
            success = true;
        } else {
            const header = buildDocumentHeader({
                nanoid,
                offset,
                nextOffset: node.nextOffset,
                totalChars: node.totalChars,
                isContainer: false,
                videoDurationSeconds: node.videoDurationSeconds,
                speakerAttribution: node.speakerAttribution,
                url: citationUrl({ origin: context.origin, nanoid }),
            });
            const text = formatDocumentPage({ header, content: node.page });

            outputChars = text.length;
            resultCount = 1;
            resultTotal = 1;
            truncated = node.nextOffset !== null;
            resultMeta = {
                offset,
                next_offset: node.nextOffset,
                total_chars: node.totalChars,
                is_container: false,
            };
            response = { content: [{ type: "text", text }] };
            success = true;
        }
    } catch (err) {
        errorStage = err.stage ?? "database";
        response = errorResponse(
            errorStage === "database"
                ? `Document read failed: ${boundedMessage(err)}. Check the nanoid or retry.`
                : boundedMessage(err),
        );
        logger.warn({ err, toolName: READ_DOCUMENT_TOOL_NAME }, "MCP document read failed");
    } finally {
        await recordMcpAccess({
            toolName: READ_DOCUMENT_TOOL_NAME,
            ...accessLogIdentity(context, clientInfo, clientSessionId),
            query: nanoid,
            purpose: args.purpose,
            toolArguments,
            success,
            errorStage,
            durationMs: Date.now() - startedAt,
            inputChars: nanoid.length,
            outputChars,
            resultCount,
            resultTotal,
            resultMeta,
            truncated,
        });
    }

    return response;
}

async function handleListCollections(args, context, server, clientSessionId) {
    if (typeof args.purpose !== "string" || args.purpose.length === 0 || args.purpose.length > 400) {
        return errorResponse("The 'purpose' field is required and must be 1 to 400 characters.");
    }

    const clientInfo = server.getClientVersion?.() ?? {};
    const startedAt = Date.now();
    const limit = clampInteger(args.limit, { fallback: DEFAULT_LIST_LIMIT, min: 1, max: MAX_LIST_LIMIT });
    const offset = clampInteger(args.offset, { fallback: 0, min: 0, max: 10000 });
    const toolArguments = { limit, offset };

    let success = false;
    let errorStage = null;
    let truncated = false;
    let outputChars = 0;
    let resultCount = null;
    let resultTotal = null;
    let resultMeta = {};
    let response;

    try {
        const rows = await listUserCollections(context.userId, { limit, offset });
        const collections = rows.map((row) => ({
            ...row,
            url: collectionUrl(context.origin, row),
        }));
        const payload = { collections, limit, offset };
        const text = JSON.stringify(payload, null, 2) ?? "null";

        outputChars = text.length;
        resultCount = collections.length;
        resultTotal = collections.length;
        truncated = collections.length === limit;
        resultMeta = { limit, offset, has_more: collections.length === limit };
        response = { content: [{ type: "text", text }] };
        success = true;
    } catch (err) {
        errorStage = err.stage ?? "database";
        response = errorResponse(`Collection list failed: ${boundedMessage(err)}.`);
        logger.warn({ err, toolName: LIST_COLLECTIONS_TOOL_NAME }, "MCP collection list failed");
    } finally {
        await recordMcpAccess({
            toolName: LIST_COLLECTIONS_TOOL_NAME,
            ...accessLogIdentity(context, clientInfo, clientSessionId),
            query: "listCollections",
            purpose: args.purpose,
            toolArguments,
            success,
            errorStage,
            durationMs: Date.now() - startedAt,
            inputChars: 0,
            outputChars,
            resultCount,
            resultTotal,
            resultMeta,
            truncated,
        });
    }

    return response;
}

async function handleReadCollection(args, context, server, clientSessionId) {
    if (typeof args.purpose !== "string" || args.purpose.length === 0 || args.purpose.length > 400) {
        return errorResponse("The 'purpose' field is required and must be 1 to 400 characters.");
    }

    const clientInfo = server.getClientVersion?.() ?? {};
    const startedAt = Date.now();
    const offset = clampDocumentOffset(args.offset);
    const cap = Math.min(
        Number.isInteger(args.maxCharacters) && args.maxCharacters > 0 ? args.maxCharacters : DEFAULT_MAX_OUTPUT_CHARS,
        MAX_OUTPUT_CHARS,
    );
    const toolArguments = {
        collection_nanoid: args.collection_nanoid ?? null,
        collection_slug: args.collection_slug ?? null,
        collection_url: args.collection_url ?? null,
        offset,
        maxCharacters: Number.isInteger(args.maxCharacters) ? args.maxCharacters : null,
    };

    let success = false;
    let errorStage = null;
    let truncated = false;
    let outputChars = 0;
    let resultCount = null;
    let resultTotal = null;
    let resultMeta = {};
    let response;
    let reference = null;
    let collection = null;

    try {
        reference = collectionReferenceFromArgs(args);

        if (reference === null) {
            throw new CollectionReferenceError("Provide one of collection_nanoid, collection_slug and collection_url.");
        }

        collection = await resolveCollection(reference, context.userId);

        if (collection === null) {
            throw new CollectionReferenceError(`Collection not found: ${reference.value}.`);
        }

        const page = await readCollectionPage(collection.nanoid, context.userId);

        if (!page.collection) {
            throw new CollectionReferenceError(`Collection not found: ${collection.nanoid}.`);
        }

        const bodyText = collectionBodyText(page.collection.body_html);
        const bodyPage = bodyText.slice(offset, offset + cap);
        const nextOffset = offset + bodyPage.length < bodyText.length ? offset + bodyPage.length : null;
        const payload = {
            collection: {
                nanoid: page.collection.nanoid,
                slug: page.collection.slug,
                title: page.collection.title,
                draft: page.collection.draft,
                visibility: page.collection.visibility,
                owner: page.collection.owner_display_name,
                url: collectionUrl(context.origin, page.collection),
            },
            items: page.items.map((item) => ({
                node_slug: item.node_slug,
                nanoid: item.node_nanoid,
                title: item.title,
                authors: item.authors,
                kind: item.kind,
                available: item.available,
                url: item.available ? citationUrl({ origin: context.origin, nanoid: item.node_nanoid }) : null,
            })),
            body_text: bodyPage,
            offset,
            next_offset: nextOffset,
            total_chars: bodyText.length,
        };
        const text = JSON.stringify(payload, null, 2) ?? "null";

        outputChars = text.length;
        resultCount = payload.items.length;
        resultTotal = payload.items.length;
        truncated = nextOffset !== null;
        resultMeta = {
            offset,
            next_offset: nextOffset,
            total_chars: bodyText.length,
            items: payload.items.length,
        };
        response = { content: [{ type: "text", text }] };
        success = true;
    } catch (err) {
        if (err instanceof CollectionReferenceError) {
            errorStage = "validation";
            response = errorResponse(err.message);
        } else {
            errorStage = err.stage ?? "database";
            response = errorResponse(`Collection read failed: ${boundedMessage(err)}. Check the reference or retry.`);
            logger.warn({ err, toolName: READ_COLLECTION_TOOL_NAME }, "MCP collection read failed");
        }
    } finally {
        await recordMcpAccess({
            toolName: READ_COLLECTION_TOOL_NAME,
            ...accessLogIdentity(context, clientInfo, clientSessionId),
            query: collection?.nanoid ?? reference?.value ?? null,
            purpose: args.purpose,
            toolArguments,
            success,
            errorStage,
            durationMs: Date.now() - startedAt,
            inputChars: reference?.value?.length ?? 0,
            outputChars,
            resultCount,
            resultTotal,
            resultMeta,
            truncated,
        });
    }

    return response;
}

function readEmbeddingInfo() {
    try {
        return getEmbeddingInfo();
    } catch {
        return null;
    }
}

function performanceTips() {
    return (
        "Performance:\n" +
        "  - Never run LIKE or ILIKE over content_chunks.content: it scans every paragraph.\n" +
        "    Use BM25 (@@@) or a vector distance instead.\n" +
        "  - hierarchical_content_nodes is small; content_chunks is the large table. Read a\n" +
        "    passage by content_node_id and chunk_index, not by a text search over content.\n" +
        "  - Metadata filters use two trigram indexes:\n" +
        "      immutable_unaccent(title) ILIKE '%word%'\n" +
        "      immutable_unaccent(immutable_authors_text(authors)) ILIKE '%word%'\n" +
        "    lower(...), authors = ARRAY[...] and metadata filters do not use them.\n" +
        "  - Always add LIMIT and select only the columns you need. maxCharacters truncates\n" +
        "    the response after the database has done the work.\n" +
        "  - The statement timeout is 10 s. EXPLAIN (ANALYZE, BUFFERS) is allowed and runs\n" +
        "    the query; use it when a query is slow.\n" +
        "  - jit=false suits short queries; jit=true forces JIT compilation for long scans,\n" +
        "    joins, sorts and regexp over many rows.\n"
    );
}

function embeddingTips(info) {
    if (!info) {
        return "  - Full-text search uses BM25; vectorize() is not available right now.\n";
    }

    return (
        `  - Document chunks use the ${info.model} model, dimension ${info.dimension}.\n` +
        `  - vectorize() uses the ${info.query_model} query model, dimension ${info.dimension}.\n`
    );
}

function vectorSearchSection(info) {
    if (!info) {
        return (
            "Vector search:\n" +
            "  - vectorize() is unavailable until the embedding provider is configured.\n" +
            "  - Use BM25 instead: WHERE (n.content_fr @@@ pdb.parse('terms', lenient => true)\n" +
            "    OR n.content_en @@@ pdb.parse('terms', lenient => true)).\n" +
            "Example (BM25):\n" +
            "  SELECT n.nanoid, n.title, left(n.content, 500) AS excerpt\n" +
            "    FROM hierarchical_content_nodes n\n" +
            "   WHERE (n.content_fr @@@ pdb.parse('condorcet', lenient => true)\n" +
            "          OR n.content_en @@@ pdb.parse('condorcet', lenient => true))\n" +
            "   ORDER BY pdb.score(n.id) DESC\n" +
            "   LIMIT 10;"
        );
    }

    return (
        "Vector search:\n" +
        "  - vectorize('some text') is a virtual function provided by this server. It returns\n" +
        "    a vector for the text. The server replaces the call with the actual vector before\n" +
        "    executing the query; PostgreSQL never sees a vectorize() function.\n" +
        "  - The argument MUST be one SQL string literal, e.g. vectorize('le principe de condorcet').\n" +
        "    Column references and expressions are rejected: the server cannot know their value\n" +
        "    before the query runs. Read the text with one query, then call again with the literal.\n" +
        `  - At most ${MAX_VECTORIZE_TEXTS} distinct texts per query; identical texts are embedded once.\n` +
        `  - At most ${MAX_VECTORIZE_TEXT_CHARS} characters per text.\n` +
        "  - Use the cosine distance operator <=>: lower is closer.\n" +
        "  - Do not SELECT the vector itself; it is 1024 numbers and will be truncated.\n" +
        "Example (semantic search):\n" +
        "  SELECT c.content_node_id, n.title, c.heading_path,\n" +
        "         left(c.content, 500) AS excerpt,\n" +
        "         c.embedding <=> vectorize('le principe de condorcet') AS distance\n" +
        "    FROM content_chunks c\n" +
        "    JOIN hierarchical_content_nodes n ON n.id = c.content_node_id\n" +
        "   WHERE c.embedding IS NOT NULL" +
        ` AND c.embedding_model = '${info.model}'` +
        " AND c.embedding_strategy = 'standard'\n" +
        "   ORDER BY distance\n" +
        "   LIMIT 10;"
    );
}

// The prompt teaches RRF with the same constant as fuseRrf(). BM25 ranks nodes,
// vectors rank chunks, so the example joins the two lists on the node id.
function rankFusionSection(info) {
    if (!info) {
        return "";
    }

    return (
        "\nRank fusion (RRF):\n" +
        "  - semanticSearch already fuses BM25 and vectors with Reciprocal Rank Fusion.\n" +
        "    Use it when its filters fit. For a filter it does not offer, run both ranking\n" +
        "    lists yourself and fuse them:\n" +
        `      score = 1/(${RRF_K} + bm25_rank) + 1/(${RRF_K} + vector_rank)\n` +
        "    Ranks start at 1. A node missing from one list contributes 0 for that list.\n" +
        `    ${RRF_K} is the constant semanticSearch uses; keep it when you compare results.\n` +
        "  - BM25 ranks hierarchical_content_nodes; vectors rank content_chunks. The two\n" +
        "    lists meet on content_chunks.content_node_id. Keep the best chunk per node\n" +
        "    before ranking the nodes. Do not fuse content_chunks.id with node ids.\n" +
        "  - Apply the same filter to both CTEs, or the two lists cover different sets.\n" +
        "  - The example keeps 50 candidates per list; raise both LIMITs when you need more.\n" +
        "Example (hybrid search with RRF, sources only):\n" +
        `  WITH bm25 AS (
      SELECT n.id,
             row_number() OVER (ORDER BY pdb.score(n.id) DESC, n.id) AS rank
        FROM hierarchical_content_nodes n
       WHERE n.derivative_kind IS NULL
         AND (n.content_fr @@@ pdb.parse('condorcet', lenient => true)
              OR n.content_en @@@ pdb.parse('condorcet', lenient => true))
       ORDER BY pdb.score(n.id) DESC, n.id
       LIMIT 50
  ),
  chunks AS (
      SELECT c.content_node_id AS id,
             c.chunk_index,
             c.embedding <=> vectorize('le principe de condorcet') AS distance
        FROM content_chunks c
        JOIN hierarchical_content_nodes n ON n.id = c.content_node_id
       WHERE n.derivative_kind IS NULL
         AND c.embedding IS NOT NULL
         AND c.embedding_model = '${info.model}'
         AND c.embedding_strategy = 'standard'
       ORDER BY distance
       LIMIT 50
  ),
  best_chunks AS (
      SELECT DISTINCT ON (id) id, chunk_index, distance
        FROM chunks
       ORDER BY id, distance
  ),
  vector AS (
      SELECT id, chunk_index, distance,
             row_number() OVER (ORDER BY distance) AS rank
        FROM best_chunks
  ),
  fused AS (
      SELECT coalesce(b.id, v.id) AS id,
             coalesce(1.0 / (${RRF_K} + b.rank), 0)
               + coalesce(1.0 / (${RRF_K} + v.rank), 0) AS rrf,
             b.rank AS bm25_rank,
             v.rank AS vector_rank,
             v.chunk_index,
             v.distance
        FROM bm25 b
        FULL OUTER JOIN vector v ON v.id = b.id
  )
  SELECT f.id AS content_node_id,
         n.nanoid,
         n.title,
         f.bm25_rank,
         f.vector_rank,
         f.chunk_index,
         f.distance,
         f.rrf
    FROM fused f
    JOIN hierarchical_content_nodes n ON n.id = f.id
   ORDER BY f.rrf DESC, f.id
   LIMIT 10;`
    );
}

function errorResponse(message) {
    return {
        content: [{ type: "text", text: message }],
        isError: true,
    };
}

function boundedMessage(err) {
    const message = err instanceof Error ? err.message : String(err);
    return message.length > 1000 ? `${message.slice(0, 1000)}...` : message;
}
