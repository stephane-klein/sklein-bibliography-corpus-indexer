<script>
    import { goto } from "$app/navigation";
    import { m } from "#lib/paraglide/messages.js";
    import { formatFileSize } from "#lib/shared/format-file-size.js";
    import { IMPORT_STAGES } from "#lib/shared/import-stages.js";
    import {
        parsePositiveIntegerOption,
        parseUploadBody,
        parseUploadResult,
        uploadPercent,
        uploadUrl,
        validateUploadCandidate,
    } from "../_components/upload.js";

    let selectedFile = $state(null);
    let tocReview = $state(true);
    let markdownClean = $state(true);
    let batch = $state(false);
    let pauseAt = $state("");
    let testMode = $state(false);
    let maxDocuments = $state("4");
    let maxChunksPerDocument = $state("2");
    let uploading = $state(false);
    let uploadError = $state(null);
    let uploadedBytes = $state(0);
    let uploadTotal = $state(0);
    let uploadPercentValue = $state(0);

    const STAGE_KEYS = {
        metadata: "admin_import_stage_metadata",
        toc_review: "admin_import_stage_toc_review",
        markdown: "admin_import_stage_markdown",
        markdown_clean: "admin_import_stage_markdown_clean",
        chunks: "admin_import_stage_chunks",
        embeddings: "admin_import_stage_embeddings",
        index: "admin_import_stage_index",
    };

    function stageLabel(stage) {
        return m[STAGE_KEYS[stage] ?? "admin_import_stage_metadata"]();
    }

    function onFileChange(event) {
        selectedFile = event.currentTarget.files?.[0] ?? null;
        uploadError = null;
        uploadedBytes = 0;
        uploadTotal = selectedFile?.size ?? 0;
        uploadPercentValue = 0;
    }

    function uploadErrorMessage(error) {
        const keys = {
            invalid_type: "admin_imports_upload_invalid_type",
            empty_file: "admin_imports_upload_empty",
            file_too_large: "admin_imports_upload_too_large",
            network_error: "admin_imports_upload_network_error",
            forbidden: "admin_imports_upload_forbidden",
            storage_unavailable: "admin_imports_upload_storage_unavailable",
            invalid_options: "admin_imports_upload_invalid_options",
            invalid_test_limits: "admin_imports_upload_invalid_test_limits",
            server_error: "admin_imports_upload_server_error",
        };

        return m[keys[error?.kind] ?? "admin_imports_upload_server_error"]();
    }

    function startUpload(event) {
        event.preventDefault();

        if (uploading) return;

        uploadError = null;

        const candidate = validateUploadCandidate({
            name: selectedFile?.name ?? "",
            size: selectedFile?.size ?? 0,
        });

        if (!candidate.ok) {
            uploadError = { kind: candidate.error };
            return;
        }

        const maxDocumentsValue = testMode ? parsePositiveIntegerOption(maxDocuments) : null;
        const maxChunksPerDocumentValue = testMode ? parsePositiveIntegerOption(maxChunksPerDocument) : null;

        if (testMode && (maxDocumentsValue === null || maxChunksPerDocumentValue === null)) {
            uploadError = { kind: "invalid_test_limits" };
            return;
        }

        const target = uploadUrl({
            fileName: selectedFile.name,
            tocReview,
            markdownClean,
            batch,
            pauseAt,
            maxDocuments: maxDocumentsValue,
            maxChunksPerDocument: maxChunksPerDocumentValue,
        });

        uploading = true;
        uploadedBytes = 0;
        uploadTotal = selectedFile.size;
        uploadPercentValue = 0;

        const xhr = new XMLHttpRequest();
        xhr.open("POST", target);
        xhr.setRequestHeader("Content-Type", candidate.contentType);
        xhr.timeout = 600_000;

        xhr.upload.addEventListener("progress", (progress) => {
            if (!progress.lengthComputable) return;

            uploadedBytes = progress.loaded;
            uploadTotal = progress.total || selectedFile.size;
            uploadPercentValue = uploadPercent(uploadedBytes, uploadTotal);
        });

        xhr.addEventListener("load", () => {
            uploading = false;
            const result = parseUploadResult({ status: xhr.status, body: parseUploadBody(xhr.responseText) });

            if (result.ok) {
                void goto(`/admin/imports/${result.importId}/`);
                return;
            }

            uploadError = result;
        });

        xhr.addEventListener("error", () => {
            uploading = false;
            uploadError = { kind: "network_error" };
        });

        xhr.addEventListener("timeout", () => {
            uploading = false;
            uploadError = { kind: "network_error" };
        });

        xhr.addEventListener("abort", () => {
            uploading = false;
        });

        xhr.send(selectedFile);
    }
</script>

<svelte:head>
    <title>{m.admin_imports_new_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <p class="mb-3 text-sm">
        <a
            class="text-blue-700 no-underline hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
            href="/admin/imports/"
        >
            ← {m.admin_import_back()}
        </a>
    </p>
    <h1 class="mb-6 text-xl font-bold">{m.admin_imports_new_title()}</h1>

    <section
        class="mb-6 rounded-sm border border-gray-200 bg-white px-4 py-4"
        aria-labelledby="import-upload-title"
    >
        <h2
            id="import-upload-title"
            class="text-lg font-bold"
        >
            {m.admin_imports_upload_title()}
        </h2>
        <p class="mt-1 text-sm text-gray-600">{m.admin_imports_upload_hint()}</p>

        <form
            class="mt-4 flex flex-col gap-4"
            onsubmit={startUpload}
        >
            <div>
                <label
                    for="import-file"
                    class="mb-1 block text-xs font-semibold text-gray-700"
                >
                    {m.admin_imports_file_label()}
                </label>
                <input
                    id="import-file"
                    class="block w-full max-w-xl cursor-pointer rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 file:mr-3 file:cursor-pointer file:border-0 file:bg-gray-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-gray-700 hover:file:bg-gray-200 focus-visible:outline-2 focus-visible:outline-blue-600"
                    type="file"
                    accept=".epub,.pdf,application/epub+zip,application/pdf"
                    disabled={uploading}
                    onchange={onFileChange}
                />
                <p class="mt-1 text-xs text-gray-500">
                    {#if selectedFile}
                        {m.admin_imports_file_selected({
                            name: selectedFile.name,
                            size: formatFileSize(selectedFile.size),
                        })}
                    {:else}
                        {m.admin_imports_file_empty()}
                    {/if}
                </p>
            </div>

            <fieldset class="m-0 border-0 p-0">
                <legend class="mb-1.5 text-xs font-semibold text-gray-700">{m.admin_imports_options_label()}</legend>
                <div class="flex flex-col gap-2">
                    <label class="flex items-start gap-2 text-sm text-gray-700">
                        <input
                            class="mt-0.5"
                            type="checkbox"
                            checked={tocReview}
                            disabled={uploading}
                            onchange={(event) => (tocReview = event.currentTarget.checked)}
                        />
                        <span>{m.admin_imports_option_toc_review()}</span>
                    </label>
                    <label class="flex items-start gap-2 text-sm text-gray-700">
                        <input
                            class="mt-0.5"
                            type="checkbox"
                            checked={markdownClean}
                            disabled={uploading}
                            onchange={(event) => (markdownClean = event.currentTarget.checked)}
                        />
                        <span>{m.admin_imports_option_markdown_clean()}</span>
                    </label>
                    <label class="flex items-start gap-2 text-sm text-gray-700">
                        <input
                            class="mt-0.5"
                            type="checkbox"
                            checked={batch}
                            disabled={uploading}
                            onchange={(event) => (batch = event.currentTarget.checked)}
                        />
                        <span>{m.admin_imports_option_batch()}</span>
                    </label>
                </div>
            </fieldset>

            <div class="max-w-md">
                <label
                    for="import-pause-at"
                    class="mb-1 block text-xs font-semibold text-gray-700"
                >
                    {m.admin_imports_option_pause_at()}
                </label>
                <select
                    id="import-pause-at"
                    class="w-full rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-blue-600"
                    value={pauseAt}
                    disabled={uploading}
                    onchange={(event) => (pauseAt = event.currentTarget.value)}
                >
                    <option value="">{m.admin_imports_pause_none()}</option>
                    {#each IMPORT_STAGES as stage (stage)}
                        <option value={stage}>{stageLabel(stage)}</option>
                    {/each}
                </select>
            </div>

            <section
                class="max-w-xl rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5"
                aria-labelledby="import-test-mode-title"
            >
                <div class="flex flex-wrap items-center gap-2">
                    <h3
                        id="import-test-mode-title"
                        class="text-sm font-bold text-amber-900"
                    >
                        {m.admin_imports_test_mode_title()}
                    </h3>
                    <span
                        class="inline-flex rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800"
                    >
                        {m.admin_imports_test_mode_admin_badge()}
                    </span>
                </div>
                <p class="mt-1 text-xs text-amber-900">{m.admin_imports_test_mode_description()}</p>

                <label class="mt-2 flex items-start gap-2 text-sm font-semibold text-amber-900">
                    <input
                        class="mt-0.5"
                        type="checkbox"
                        checked={testMode}
                        disabled={uploading}
                        onchange={(event) => (testMode = event.currentTarget.checked)}
                    />
                    <span>{m.admin_imports_test_mode_enable()}</span>
                </label>

                {#if testMode}
                    <div class="mt-3 border-t border-amber-200 pt-3">
                        <div class="grid gap-3 sm:grid-cols-2">
                            <div>
                                <label
                                    for="import-max-documents"
                                    class="mb-1 block text-xs font-semibold text-amber-900"
                                >
                                    {m.admin_imports_test_mode_max_documents()}
                                </label>
                                <input
                                    id="import-max-documents"
                                    class="w-full rounded-sm border border-amber-300 bg-white px-2 py-1.5 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-amber-600"
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={maxDocuments}
                                    disabled={uploading}
                                    oninput={(event) => (maxDocuments = event.currentTarget.value)}
                                />
                                <p class="mt-1 text-[11px] text-amber-800">
                                    {m.admin_imports_test_mode_max_documents_help()}
                                </p>
                            </div>
                            <div>
                                <label
                                    for="import-max-chunks"
                                    class="mb-1 block text-xs font-semibold text-amber-900"
                                >
                                    {m.admin_imports_test_mode_max_chunks()}
                                </label>
                                <input
                                    id="import-max-chunks"
                                    class="w-full rounded-sm border border-amber-300 bg-white px-2 py-1.5 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-amber-600"
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={maxChunksPerDocument}
                                    disabled={uploading}
                                    oninput={(event) => (maxChunksPerDocument = event.currentTarget.value)}
                                />
                                <p class="mt-1 text-[11px] text-amber-800">
                                    {m.admin_imports_test_mode_max_chunks_help()}
                                </p>
                            </div>
                        </div>
                        <p class="mt-2 rounded-sm bg-amber-100 px-2 py-1.5 text-xs text-amber-900">
                            {m.admin_imports_test_mode_summary({
                                documents: maxDocuments || "—",
                                chunks: maxChunksPerDocument || "—",
                            })}
                        </p>
                    </div>
                {/if}

                <p class="mt-2 text-[11px] text-amber-800">{m.admin_imports_test_mode_admin_note()}</p>
            </section>

            {#if uploading}
                <div
                    class="max-w-xl rounded-sm border border-blue-200 bg-blue-50 px-3 py-2.5"
                    role="status"
                    aria-live="polite"
                >
                    <p class="text-xs font-semibold text-blue-900">
                        {m.admin_imports_upload_progress({
                            name: selectedFile?.name ?? "",
                            percent: uploadPercentValue,
                        })}
                    </p>
                    <progress
                        class="mt-1 block h-2 w-full"
                        max="100"
                        value={uploadPercentValue}
                        aria-label={m.admin_imports_upload_progress({
                            name: selectedFile?.name ?? "",
                            percent: uploadPercentValue,
                        })}
                    ></progress>
                    <p class="mt-1 text-[11px] text-blue-800">
                        {m.admin_imports_upload_bytes({
                            uploaded: formatFileSize(uploadedBytes),
                            total: formatFileSize(uploadTotal),
                        })}
                    </p>
                </div>
            {/if}

            {#if uploadError}
                <div
                    class="max-w-xl rounded-sm border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800"
                    role="alert"
                >
                    {#if uploadError.kind === "duplicate_import"}
                        {#if uploadError.importId}
                            <p>{m.admin_imports_upload_duplicate_import({ id: uploadError.importId })}</p>
                            <a
                                class="mt-1 inline-block font-semibold text-red-800 underline"
                                href={`/admin/imports/${uploadError.importId}/`}
                            >
                                {m.admin_imports_upload_duplicate_import_open({ id: uploadError.importId })}
                            </a>
                        {:else}
                            <p>{m.admin_imports_upload_duplicate_import_noid()}</p>
                        {/if}
                    {:else if uploadError.kind === "duplicate_book"}
                        {#if uploadError.nodeSlug || uploadError.rootNanoid}
                            <p>
                                {m.admin_imports_upload_duplicate_book({
                                    slug: uploadError.nodeSlug ?? uploadError.rootNanoid,
                                })}
                            </p>
                            {#if uploadError.rootNanoid}
                                <a
                                    class="mt-1 inline-block font-semibold text-red-800 underline"
                                    href={`/documents/${uploadError.rootNanoid}/`}
                                >
                                    {m.admin_imports_upload_duplicate_book_open()}
                                </a>
                            {/if}
                        {:else}
                            <p>{m.admin_imports_upload_duplicate_book_noid()}</p>
                        {/if}
                    {:else}
                        <p>{uploadErrorMessage(uploadError)}</p>
                    {/if}
                </div>
            {/if}

            <div>
                <button
                    class="cursor-pointer rounded-sm bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                    type="submit"
                    disabled={uploading}
                >
                    {uploading ? m.admin_imports_uploading() : m.admin_imports_upload_submit()}
                </button>
            </div>
        </form>
    </section>
</main>
