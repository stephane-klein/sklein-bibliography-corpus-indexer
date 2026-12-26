export class NonRetryableJobError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = "NonRetryableJobError";
    }
}
