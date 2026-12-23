const PREVIEW_KINDS = new Map([
    [".json", "json"],
    [".yaml", "yaml"],
    [".yml", "yaml"],
]);

function relativeArtifactPath(artifact) {
    return String(artifact ?? "")
        .replace(/^\/+|\/+$/g, "")
        .split("/")
        .filter(Boolean)
        .map((segment) => encodeURIComponent(segment))
        .join("/");
}

export function importArtifactPreviewKind(artifact) {
    if (typeof artifact !== "string" || artifact.endsWith("/")) return null;

    const fileName = artifact.split("/").pop() ?? "";
    const dot = fileName.lastIndexOf(".");

    if (dot < 0) return null;

    return PREVIEW_KINDS.get(fileName.slice(dot).toLowerCase()) ?? null;
}

export function importArtifactUrl({ importId, stage, artifact }) {
    const relative = relativeArtifactPath(artifact);

    if (!relative) return null;

    return `/admin/imports/${encodeURIComponent(String(importId))}/artifacts/${encodeURIComponent(stage)}/${relative}`;
}

export function importArtifactPreviewUrl({ importId, stage, artifact }) {
    if (!importArtifactPreviewKind(artifact)) return null;

    const relative = relativeArtifactPath(artifact);

    if (!relative) return null;

    return (
        `/admin/imports/${encodeURIComponent(String(importId))}/artifacts/` +
        `${encodeURIComponent(stage)}/preview/${relative}`
    );
}
