// Returns the folder of the imports bucket that holds the published files of an import.
// The same path starts the source file name of its nodes and chunks.
export const publicationFolder = ({ sourceKind, slug }) => `${sourceKind === "video" ? "videos" : "books"}/${slug}`;
