/** A file that cannot be attached. The message is meant to be shown to the caller. */
export class AttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AttachmentError';
  }
}
