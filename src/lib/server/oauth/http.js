import { MAX_BODY_BYTES } from "./config.js";

const NO_STORE_HEADERS = {
    "Cache-Control": "no-store",
    Pragma: "no-cache",
};

export function jsonResponse(body, { status = 200, headers = {}, noStore = true } = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            ...(noStore ? NO_STORE_HEADERS : {}),
            ...headers,
        },
    });
}

export function oauthError(status, error, description, headers = {}) {
    return jsonResponse(
        {
            error,
            ...(description ? { error_description: description } : {}),
        },
        { status, headers },
    );
}

export function metadataResponse(body) {
    return jsonResponse(body, {
        noStore: false,
        headers: {
            "Cache-Control": "public, max-age=300",
            "Access-Control-Allow-Origin": "*",
        },
    });
}

export function metadataOptionsResponse() {
    return new Response(null, {
        status: 204,
        headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Cache-Control": "public, max-age=300",
        },
    });
}

export async function readLimitedText(request, maxBytes = MAX_BODY_BYTES) {
    const declaredLength = Number(request.headers.get("content-length") ?? "0");

    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        return null;
    }

    const text = await request.text();

    return Buffer.byteLength(text, "utf8") > maxBytes ? null : text;
}

export async function readForm(request, maxBytes = MAX_BODY_BYTES) {
    const text = await readLimitedText(request, maxBytes);

    return text === null ? null : new URLSearchParams(text);
}

export async function readJson(request, maxBytes = MAX_BODY_BYTES) {
    const contentType = request.headers.get("content-type") ?? "";

    if (!contentType.toLowerCase().startsWith("application/json")) {
        return { ok: false, reason: "unsupported_content_type" };
    }

    const text = await readLimitedText(request, maxBytes);

    if (text === null) {
        return { ok: false, reason: "body_too_large" };
    }

    try {
        const body = JSON.parse(text);

        if (body === null || typeof body !== "object" || Array.isArray(body)) {
            return { ok: false, reason: "invalid_json" };
        }

        return { ok: true, body };
    } catch {
        return { ok: false, reason: "invalid_json" };
    }
}

export function safeClientAddress(getClientAddress) {
    try {
        return getClientAddress();
    } catch {
        return "unknown";
    }
}

export function emptyResponse(headers = {}) {
    return new Response(null, { status: 200, headers: { ...NO_STORE_HEADERS, ...headers } });
}
