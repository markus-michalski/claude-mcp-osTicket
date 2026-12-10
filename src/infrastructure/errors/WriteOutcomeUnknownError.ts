/**
 * A write request failed in a way that leaves open whether osTicket
 * processed it (timeout, lost connection, gateway error).
 * Repeating it blindly can duplicate tickets or notes.
 */
export class WriteOutcomeUnknownError extends Error {
  constructor(cause: Error) {
    super(`Write request outcome unknown: ${cause.message}`, { cause });
    this.name = 'WriteOutcomeUnknownError';
  }
}
