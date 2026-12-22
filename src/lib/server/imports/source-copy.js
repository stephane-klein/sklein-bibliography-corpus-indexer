import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

import {
    bookSourceKey,
    ensureBucket,
    getS3Client,
    getStorageConfig,
    isImportsStorageConfigured,
    isStorageConfigured,
} from "#lib/server/storage.js";

function isNotFound(error) {
    return error?.name === "NotFound" || error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404;
}

async function targetMatches({ bucket, key, sha256, byteSize }) {
    try {
        const head = await getS3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));

        return head.ContentLength === Number(byteSize) && head.Metadata?.sha256 === sha256;
    } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
    }
}

// Copies one uploaded import source into the private sources bucket under the
// final book slug. The object streams from RustFS to RustFS and the copy is
// idempotent when the target already has the same checksum and size.
export async function copyImportSourceToSources({ importRecord, rootSlug }) {
    if (!isStorageConfigured() || !isImportsStorageConfigured()) {
        throw new Error("Object storage is not configured for source file copy");
    }

    const config = getStorageConfig();
    const importsBucket = config.importsBucket;
    const sourcesBucket = config.bucket;
    const targetKey = bookSourceKey(rootSlug, importRecord.source_file_name);

    if (
        await targetMatches({
            bucket: sourcesBucket,
            key: targetKey,
            sha256: importRecord.source_sha256,
            byteSize: importRecord.source_byte_size,
        })
    ) {
        return {
            objectKey: targetKey,
            fileSize: Number(importRecord.source_byte_size),
            copied: false,
        };
    }

    const object = await getS3Client().send(
        new GetObjectCommand({
            Bucket: importsBucket,
            Key: importRecord.source_object_key,
        }),
    );

    if (!object.Body) {
        throw new Error(`Import source object is empty: ${importRecord.source_object_key}`);
    }

    await ensureBucket({ bucket: sourcesBucket });
    await new Upload({
        client: getS3Client(),
        params: {
            Bucket: sourcesBucket,
            Key: targetKey,
            Body: object.Body,
            ContentType: importRecord.source_content_type,
            ContentLength: Number(importRecord.source_byte_size),
            CacheControl: "private, max-age=3600",
            Metadata: { sha256: importRecord.source_sha256 },
        },
    }).done();

    return {
        objectKey: targetKey,
        fileSize: Number(importRecord.source_byte_size),
        copied: true,
    };
}

// Deletes one source copy from the sources bucket. The call is idempotent:
// deleting an absent object is treated as done.
export async function deleteSourceObject(objectKey) {
    if (!isStorageConfigured()) {
        throw new Error("Object storage is not configured for source file delete");
    }

    const bucket = getStorageConfig().bucket;

    try {
        await getS3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
    } catch (error) {
        if (!isNotFound(error)) throw error;
    }

    return true;
}
