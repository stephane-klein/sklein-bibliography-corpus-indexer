export const JOB_QUEUES = {
    mail: {
        concurrency: 20,
        concurrencyEnv: "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_MAIL_CONCURRENCY",
    },
    import: {
        concurrency: 10,
        concurrencyEnv: "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_IMPORT_CONCURRENCY",
    },
    pricing: {
        concurrency: 1,
    },
    default: {
        concurrency: 1,
    },
};

export const JOB_QUEUE_BY_KIND = {
    "email.send": "mail",
    "email.invitation": "mail",
    "email.inviter_notification": "mail",
    "import.stage": "import",
    "import.markdown_clean.file": "import",
    "import.markdown_clean.finalize": "import",
    "import.embeddings.batch": "import",
    "import.embeddings.finalize": "import",
    "pricing.refresh": "pricing",
};

export function queueForJobKind(kind) {
    return JOB_QUEUE_BY_KIND[kind] ?? "default";
}

export function resolveQueueConcurrency(queueName, env = process.env) {
    const queue = JOB_QUEUES[queueName];

    if (!queue) {
        throw new Error(`Unknown job queue: ${queueName}`);
    }

    if (!queue.concurrencyEnv) {
        return queue.concurrency;
    }

    const raw = env[queue.concurrencyEnv];

    if (raw === undefined || raw.trim() === "") {
        return queue.concurrency;
    }

    const value = Number(raw);

    if (!Number.isInteger(value) || value < 1) {
        return queue.concurrency;
    }

    return value;
}

export function resolveQueueConcurrencies(env = process.env) {
    return Object.fromEntries(
        Object.keys(JOB_QUEUES).map((queueName) => [queueName, resolveQueueConcurrency(queueName, env)]),
    );
}
