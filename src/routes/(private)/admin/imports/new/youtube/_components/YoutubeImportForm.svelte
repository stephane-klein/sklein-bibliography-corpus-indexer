<script>
    import { m } from "#lib/paraglide/messages.js";
    import { IMPORT_STAGES } from "#lib/shared/import-stages.js";
    import { stageLabel } from "../../../_components/stage-label.js";
    import { submitYoutubeImport } from "./youtube-import.remote.js";

    const ERROR_KEYS = {
        invalid_url: "admin_imports_youtube_invalid_url",
        storage_unavailable: "admin_imports_upload_storage_unavailable",
        llm_unavailable: "admin_imports_youtube_llm_unavailable",
    };

    // Without a callback, SvelteKit empties the fields after each answer, also after a refusal.
    const keepFieldsOnRefusal = submitYoutubeImport.enhance(({ submit }) => submit());

    const isSubmitting = $derived(submitYoutubeImport.pending > 0);
    const refusal = $derived(submitYoutubeImport.result);
</script>

<section
    class="mb-6 rounded-sm border border-gray-200 bg-white px-4 py-4"
    aria-labelledby="youtube-import-title"
>
    <p class="max-w-xl text-sm text-gray-600">{m.admin_imports_youtube_hint()}</p>

    <form
        {...keepFieldsOnRefusal}
        class="mt-4 flex flex-col gap-4"
    >
        <label class="flex max-w-xl flex-col gap-1 text-xs font-semibold text-gray-700">
            <span>{m.admin_imports_youtube_url_label()}</span>
            <input
                {...submitYoutubeImport.fields.url.as("text")}
                class="w-full rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm font-normal text-gray-900 focus-visible:outline-2 focus-visible:outline-blue-600"
                inputmode="url"
                autocomplete="off"
                placeholder="https://www.youtube.com/watch?v=…"
                required
            />
        </label>

        <label class="flex max-w-md flex-col gap-1 text-xs font-semibold text-gray-700">
            <span>{m.admin_imports_option_pause_at()}</span>
            <select
                {...submitYoutubeImport.fields.pause_at.as("select")}
                class="w-full rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm font-normal text-gray-900 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
                <option value="">{m.admin_imports_pause_none()}</option>
                {#each IMPORT_STAGES as stage (stage)}
                    <option value={stage}>{stageLabel(stage)}</option>
                {/each}
            </select>
        </label>

        <label class="flex max-w-xl items-start gap-2 text-sm text-gray-900">
            <input
                {...submitYoutubeImport.fields.has_speakers.as("checkbox", true)}
                class="mt-0.5"
            />
            <span>
                <span class="font-semibold">{m.admin_imports_youtube_speakers_label()}</span>
                <span class="mt-0.5 block text-xs text-gray-600">{m.admin_imports_youtube_speakers_hint()}</span>
            </span>
        </label>

        {#if refusal}
            <div
                class="max-w-xl rounded-sm border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800"
                role="alert"
            >
                {#if refusal.reason === "duplicate_video_import"}
                    <p>{m.admin_imports_youtube_duplicate_import({ id: refusal.import_id })}</p>
                    <a
                        class="mt-1 inline-block font-semibold text-red-800 underline"
                        href={`/admin/imports/${refusal.import_id}/`}
                    >
                        {m.admin_imports_upload_duplicate_import_open({ id: refusal.import_id })}
                    </a>
                {:else if refusal.reason === "duplicate_video_document"}
                    <p>{m.admin_imports_youtube_duplicate_document({ title: refusal.document.title })}</p>
                    <a
                        class="mt-1 inline-block font-semibold text-red-800 underline"
                        href={`/documents/${refusal.document.nanoid}/`}
                    >
                        {m.admin_imports_youtube_duplicate_document_open()}
                    </a>
                {:else}
                    <p>{m[ERROR_KEYS[refusal.reason] ?? "admin_imports_upload_server_error"]()}</p>
                {/if}
            </div>
        {/if}

        <div>
            <button
                class="cursor-pointer rounded-sm bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                type="submit"
                disabled={isSubmitting}
            >
                {isSubmitting ? m.admin_import_action_pending() : m.admin_imports_youtube_submit()}
            </button>
        </div>
    </form>
</section>
