// The public origin of the application. It builds the absolute links sent by
// email (password reset, magic login, invitations) and the OIDC redirect URI.
//
// Never derive it from a request header: a client controls `Origin`, so a link
// built from it would send the token to the client's host.
//
// SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN is set by the Helm chart, by
// deployment-playground/compose.yml and by pitchfork.toml in development. It is
// unset when the application runs outside those setups; the fallback matches the
// default Vite port.
import { normalizeOrigin } from "./public-origin.js";

export function getAppOrigin(env = process.env) {
    return normalizeOrigin(env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN) ?? "http://localhost:5173";
}
