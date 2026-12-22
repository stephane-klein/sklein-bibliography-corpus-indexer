import { createReadStream } from "node:fs";

const URL_VARIABLE = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL";
const TOKEN_VARIABLE = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_TOKEN";
const DEFAULT_URL = "http://localhost:5173";

export function resolveApiOptions({ url, token }, env = process.env) {
    return {
        url: normalizeUrl(url || env[URL_VARIABLE] || DEFAULT_URL),
        token: requireToken(token || env[TOKEN_VARIABLE]),
    };
}

export function createApiClient({ url, token }) {
    async function request(method, path, { body, timeoutMs = 180_000 } = {}) {
        const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
        const payload = body === undefined ? undefined : JSON.stringify(body);

        if (payload !== undefined) {
            headers["Content-Type"] = "application/json";
        }

        const endpoint = `${url}${path}`;
        let response;

        try {
            response = await fetch(endpoint, {
                method,
                headers,
                body: payload,
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (error) {
            throw new Error(`Could not reach ${endpoint}: ${error.cause?.message ?? error.message}`, { cause: error });
        }

        const result = await response.json().catch(() => null);

        if (!response.ok) {
            throw new Error(result?.detail || result?.message || `HTTP ${response.status} from ${endpoint}`);
        }

        if (!result?.data) {
            throw new Error(`Invalid response from ${endpoint}`);
        }

        return result;
    }

    function dataOf(promise) {
        return promise.then((result) => result.data);
    }

    // Streams a file to an admin endpoint. The body is not loaded into memory,
    // so the CLI can upload a large PDF without growing its heap.
    async function uploadFile(method, path, { filePath, contentType, sha256, size, timeoutMs = 600_000 } = {}) {
        const endpoint = `${url}${path}`;
        let response;

        try {
            response = await fetch(endpoint, {
                method,
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: "application/json",
                    "Content-Type": contentType,
                    "Content-Length": String(size),
                    "X-Content-SHA256": sha256,
                },
                body: createReadStream(filePath),
                duplex: "half",
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (error) {
            throw new Error(`Could not reach ${endpoint}: ${error.cause?.message ?? error.message}`, { cause: error });
        }

        const result = await response.json().catch(() => null);

        if (!response.ok) {
            throw new Error(result?.detail || result?.message || `HTTP ${response.status} from ${endpoint}`);
        }

        if (!result?.data) {
            throw new Error(`Invalid response from ${endpoint}`);
        }

        return result.data;
    }

    return {
        get(path, options) {
            return dataOf(request("GET", path, options));
        },
        // Returns the whole JSON body, so a paginated endpoint keeps next_cursor.
        getPage(path, options) {
            return request("GET", path, options);
        },
        post(path, body, options) {
            return dataOf(request("POST", path, { body, ...options }));
        },
        put(path, body, options) {
            return dataOf(request("PUT", path, { body, ...options }));
        },
        delete(path, options) {
            return dataOf(request("DELETE", path, options));
        },
        putFile(path, options) {
            return uploadFile("PUT", path, options);
        },
        postFile(path, options) {
            return uploadFile("POST", path, options);
        },
    };
}

function requireToken(token) {
    if (token) {
        return token;
    }

    throw new Error(`A token is required; pass --token or set ${TOKEN_VARIABLE}`);
}

function normalizeUrl(value) {
    let parsed;

    try {
        parsed = new URL(value);
    } catch {
        throw new Error(`Invalid URL: ${value}`);
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error(`URL must use http or https: ${value}`);
    }

    return value.replace(/\/+$/, "");
}
