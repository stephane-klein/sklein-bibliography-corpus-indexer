import { NonRetryableJobError } from "#lib/server/jobs/errors.js";

import { ConversionError } from "./converters/lib/errors.js";

// The same source gives the same conversion error at each try, so the job must not retry it.
export async function withoutConversionRetry(convert) {
    try {
        return await convert();
    } catch (error) {
        if (error instanceof ConversionError) throw new NonRetryableJobError(error.message, { cause: error });

        throw error;
    }
}
