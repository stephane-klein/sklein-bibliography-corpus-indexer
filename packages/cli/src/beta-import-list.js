import { createApiClient, resolveApiOptions } from "./api-client.js";
import { formatPartialImportLimits } from "./import-test-limits.js";

export async function runBetaImportList({ url, token, pageSize = 50, offset = 0 }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const params = new URLSearchParams({ page_size: String(pageSize), offset: String(offset) });
    const body = await api.getPage(`/api/v1/admin/imports?${params.toString()}`);

    for (const entry of body.data) {
        const partialLimits = formatPartialImportLimits(entry);
        const source = entry.source_file_name ?? entry.source_url;
        const suffix = partialLimits ? ` [partial: ${partialLimits}]` : "";

        console.log(`#${entry.id} ${entry.state} ${entry.title ?? source} (${source}) ${entry.created_at}${suffix}`);
    }

    return body;
}
