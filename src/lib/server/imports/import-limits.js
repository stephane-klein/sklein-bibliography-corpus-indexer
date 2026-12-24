function isIndexMarkdownFile(path) {
    return path === "00-index.md" || path.endsWith("/00-index.md");
}

function requiredParentIndexPaths(filePath) {
    const entryPath = filePath.endsWith(".md") ? filePath.slice(0, -3) : filePath;
    const segments = entryPath.split("/");
    const paths = [];

    for (let index = 1; index < segments.length; index += 1) {
        paths.push(`${segments.slice(0, index).join("/")}/00-index.md`);
    }

    return paths;
}

// Keeps the first maxDocuments content Markdown files in reading order and the
// parent 00-index.md pages the book tree requires. Index pages do not count
// toward maxDocuments.
export function limitMarkdownFiles(files, maxDocuments) {
    if (!Number.isInteger(maxDocuments) || maxDocuments <= 0) return files;

    const contentFiles = files.filter((file) => !isIndexMarkdownFile(file.path));

    if (contentFiles.length <= maxDocuments) return files;

    const selectedContent = contentFiles.slice(0, maxDocuments);
    const selectedPaths = new Set(selectedContent.map((file) => file.path));
    const requiredIndexPaths = new Set(selectedContent.flatMap((file) => requiredParentIndexPaths(file.path)));

    return files.filter((file) => selectedPaths.has(file.path) || requiredIndexPaths.has(file.path));
}
