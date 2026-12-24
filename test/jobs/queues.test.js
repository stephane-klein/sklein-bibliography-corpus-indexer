import assert from "node:assert/strict";
import test from "node:test";

import {
    JOB_QUEUES,
    queueForJobKind,
    resolveQueueConcurrencies,
    resolveQueueConcurrency,
} from "../../src/lib/server/jobs/queues.js";

test("routes job kinds to their configured queues", () => {
    assert.equal(queueForJobKind("email.send"), "mail");
    assert.equal(queueForJobKind("email.invitation"), "mail");
    assert.equal(queueForJobKind("email.inviter_notification"), "mail");
    assert.equal(queueForJobKind("import.stage"), "import");
    assert.equal(queueForJobKind("import.markdown_clean.file"), "import");
    assert.equal(queueForJobKind("import.markdown_clean.finalize"), "import");
    assert.equal(queueForJobKind("import.embeddings.batch"), "import");
    assert.equal(queueForJobKind("import.embeddings.finalize"), "import");
    assert.equal(queueForJobKind("pricing.refresh"), "pricing");
    assert.equal(queueForJobKind("stats.daily"), "default");
    assert.equal(queueForJobKind("bm25.reindex"), "default");
    assert.equal(queueForJobKind("demo.wait"), "default");
});

test("resolves default concurrency for every queue", () => {
    assert.deepEqual(resolveQueueConcurrencies({}), {
        mail: 20,
        import: 10,
        pricing: 1,
        default: 1,
    });
});

test("overrides mail and import concurrency from the environment", () => {
    const concurrency = resolveQueueConcurrencies({
        SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_MAIL_CONCURRENCY: "20",
        SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_IMPORT_CONCURRENCY: "10",
    });

    assert.equal(concurrency.mail, 20);
    assert.equal(concurrency.import, 10);
    assert.equal(concurrency.pricing, 1);
    assert.equal(concurrency.default, 1);
});

test("ignores invalid concurrency values and fixes internal queue concurrency", () => {
    assert.equal(resolveQueueConcurrency("mail", { SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_MAIL_CONCURRENCY: "0" }), 20);
    assert.equal(
        resolveQueueConcurrency("import", { SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_IMPORT_CONCURRENCY: "abc" }),
        10,
    );
    assert.equal(
        resolveQueueConcurrency("pricing", { SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_PRICING_CONCURRENCY: "5" }),
        1,
    );
    assert.equal(
        resolveQueueConcurrency("default", { SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_DEFAULT_CONCURRENCY: "5" }),
        1,
    );
    assert.deepEqual(Object.keys(JOB_QUEUES).sort(), ["default", "import", "mail", "pricing"]);
    assert.throws(() => resolveQueueConcurrency("unknown", {}), /Unknown job queue/);
});
