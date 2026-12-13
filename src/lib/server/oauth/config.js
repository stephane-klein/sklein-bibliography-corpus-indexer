// Constants shared by the OAuth endpoints. The resource server and the
// authorization server live in the same application, so one origin serves both.
export const MCP_SCOPE = "mcp:read";
export const OFFLINE_ACCESS_SCOPE = "offline_access";
export const SUPPORTED_SCOPES = [MCP_SCOPE, OFFLINE_ACCESS_SCOPE];

export const MCP_RESOURCE_PATH = "/mcp/readonly/";

export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const ACCESS_TOKEN_PREFIX = "mcp_at_";
export const REFRESH_TOKEN_PREFIX = "mcp_rt_";
export const AUTHORIZATION_CODE_PREFIX = "mcp_ac_";
export const CLIENT_SECRET_PREFIX = "mcp_cs_";
export const CLIENT_ID_PREFIX = "mcpc_";

export const MAX_CLIENTS = 1000;
export const MAX_REDIRECT_URIS = 10;
export const MAX_REDIRECT_URI_CHARS = 2048;
export const MAX_CLIENT_NAME_CHARS = 100;
export const MAX_STATE_CHARS = 2048;
export const MAX_SCOPE_CHARS = 500;
export const MAX_RESOURCE_CHARS = 500;
export const MAX_CODE_CHALLENGE_CHARS = 128;
export const MAX_CODE_VERIFIER_CHARS = 128;
export const MAX_BODY_BYTES = 64 * 1024;

export const CLIENT_REGISTRATION_LIMIT = 10;
export const CLIENT_REGISTRATION_WINDOW_MS = 60 * 60 * 1000;
export const TOKEN_ENDPOINT_LIMIT = 1200;
export const TOKEN_ENDPOINT_WINDOW_MS = 60 * 60 * 1000;
export const REVOCATION_ENDPOINT_LIMIT = 600;
export const REVOCATION_ENDPOINT_WINDOW_MS = 60 * 60 * 1000;
