export type UploadTarget = {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
};

// Private object storage. Keys are always generated server-side.
export interface ObjectStorage {
  readonly kind: 'r2' | 'local';
  createUploadTarget(key: string, documentId: string): Promise<UploadTarget>;
  putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  // With maxBytes, throws ObjectTooLargeError instead of reading a larger object.
  getObject(key: string, maxBytes?: number): Promise<Uint8Array | null>;
  deleteObject(key: string): Promise<void>;
  // R2 returns a short-lived signed URL; local returns null and the caller streams bytes.
  createDownloadUrl(key: string, fileName: string, contentType: string): Promise<string | null>;
}

export const SIGNED_URL_TTL_SECONDS = 15 * 60;

export class ObjectTooLargeError extends Error {
  constructor() {
    super('Stored object is larger than allowed.');
    this.name = 'ObjectTooLargeError';
  }
}
