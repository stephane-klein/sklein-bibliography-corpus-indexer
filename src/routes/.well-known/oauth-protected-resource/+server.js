import { metadataOptionsResponse, metadataResponse } from "#lib/server/oauth/http.js";
import { buildProtectedResourceMetadata, oauthIssuer } from "#lib/server/oauth/metadata.js";

export const trailingSlash = "ignore";

export function GET() {
    return metadataResponse(buildProtectedResourceMetadata(oauthIssuer()));
}

export function OPTIONS() {
    return metadataOptionsResponse();
}
