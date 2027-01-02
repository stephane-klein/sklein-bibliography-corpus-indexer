import { formatFileSize } from "./format-file-size.js";

// Names the source of an import: the URL of a video, or the name and the size of a file.
export const importSourceLabel = ({ source_url: url, source_file_name: fileName, source_byte_size: byteSize }) =>
    url ?? `${fileName} · ${formatFileSize(byteSize)}`;

// The title of an import is unknown before the metadata stage.
export const importTitle = ({ title, source_file_name: fileName, source_url: url }) => title ?? fileName ?? url;
