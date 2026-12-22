import { createApiClient, resolveApiOptions } from "./api-client.js";

export async function runBetaImportList({ url, token, pageSize = 50, offset = 0 }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const params = new URLSearchParams({ page_size: String(pageSize), offset: String(offset) });
    const body = await api.getPage(`/api/v1/admin/imports?${params.toString()}`);

    for (const entry of body.data) {
        console.log(
            `#${entry.id} ${entry.state} ${entry.title ?? entry.source_file_name} (${entry.source_file_name}) ${entry.created_at}`,
        );
    }

    return body;
}
