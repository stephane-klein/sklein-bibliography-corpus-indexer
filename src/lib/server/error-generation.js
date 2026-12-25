export const GENERATED_ERROR_MESSAGE = "Generated error for error tracking test";

export function throwGeneratedError() {
    throw new Error(GENERATED_ERROR_MESSAGE);
}
