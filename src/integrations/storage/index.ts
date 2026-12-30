import 'server-only';
import { LocalStorage } from './local';
import { R2Storage } from './r2';
import type { ObjectStorage } from './types';

export type { ObjectStorage, UploadTarget } from './types';
export { ObjectTooLargeError } from './types';

let storage: ObjectStorage | null = null;

export function getStorage(): ObjectStorage {
  if (storage) return storage;

  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env;
  if (R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET) {
    storage = new R2Storage({
      accountId: R2_ACCOUNT_ID,
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
      bucket: R2_BUCKET,
    });
    return storage;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('Object storage is not configured: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET.');
  }

  storage = new LocalStorage(process.env.LOCAL_STORAGE_DIR || '.data/storage');
  return storage;
}

export function documentStorageKey(workspaceId: string, documentId: string) {
  return `workspaces/${workspaceId}/documents/${documentId}`;
}

/**
 * Where a document's bytes live once they have been checked. The upload key
 * stays writable through its presigned URL for a while, so checked bytes are
 * copied to a key no URL was ever issued for.
 */
export function verifiedDocumentStorageKey(workspaceId: string, documentId: string) {
  return `workspaces/${workspaceId}/documents/${documentId}-verified`;
}
