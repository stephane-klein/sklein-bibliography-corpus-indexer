export function importArtifactUrl({ importId, stage, artifact }) {
    const relative = String(artifact ?? "")
        .replace(/^\/+|\/+$/g, "")
        .split("/")
        .filter(Boolean)
        .map((segment) => encodeURIComponent(segment))
        .join("/");

    if (!relative) return null;

    return `/admin/imports/${encodeURIComponent(String(importId))}/artifacts/${encodeURIComponent(stage)}/${relative}`;
}
