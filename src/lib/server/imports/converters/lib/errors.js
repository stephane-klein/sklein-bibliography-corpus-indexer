// An error that comes back at each try: the file or the checks refuse the book.
export class ConversionError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = "ConversionError";
    }
}
