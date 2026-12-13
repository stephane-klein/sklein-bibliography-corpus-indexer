import { timingSafeEqual } from "node:crypto";

import { hashToken } from "#lib/server/auth/index.js";

import { findOAuthClient } from "./store.js";

function decodeFormComponent(value) {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function equalHash(left, right) {
    if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) {
        return false;
    }

    return timingSafeEqual(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

export function parseClientAuthentication({ headers, body }) {
    const authorization = headers.get("authorization");

    if (authorization?.startsWith("Basic ")) {
        let decoded;

        try {
            decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
        } catch {
            return { error: "invalid_client" };
        }

        const separator = decoded.indexOf(":");

        if (separator === -1) {
            return { error: "invalid_client" };
        }

        return {
            clientId: decodeFormComponent(decoded.slice(0, separator)),
            clientSecret: decodeFormComponent(decoded.slice(separator + 1)),
            method: "client_secret_basic",
        };
    }

    const clientId = body.get("client_id");

    if (!clientId) {
        return { error: "invalid_client" };
    }

    const clientSecret = body.get("client_secret");

    return {
        clientId,
        clientSecret: clientSecret === null ? null : clientSecret,
        method: clientSecret === null ? "none" : "client_secret_post",
    };
}

export async function authenticateOAuthClient({ clientId, clientSecret, method }) {
    const client = await findOAuthClient(clientId);

    if (!client) {
        return { error: "invalid_client" };
    }

    if (client.token_endpoint_auth_method === "none") {
        if (clientSecret) {
            return { error: "invalid_client" };
        }

        return { client };
    }

    if (method === "none" || !clientSecret) {
        return { error: "invalid_client" };
    }

    const hash = await hashToken(clientSecret);

    if (!equalHash(hash, client.client_secret_hash)) {
        return { error: "invalid_client" };
    }

    return { client };
}
