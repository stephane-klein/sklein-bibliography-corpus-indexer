import { metadataOptionsResponse, metadataResponse } from "#lib/server/oauth/http.js";
import { buildAuthorizationServerMetadata, oauthIssuer } from "#lib/server/oauth/metadata.js";

export const trailingSlash = "ignore";

export function GET() {
    return metadataResponse(buildAuthorizationServerMetadata(oauthIssuer()));
}

export function OPTIONS() {
    return metadataOptionsResponse();
}
