// Errors whose message is safe to show to the user. `retryable` tells the job
// runner whether trying again can help.
export class ExtractionError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}
