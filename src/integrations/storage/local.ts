import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ObjectTooLargeError, type ObjectStorage, type UploadTarget } from './types';

// Development-only storage on the local disk. Uploads go through the
// authenticated PUT /api/invoices/uploads/[documentId] route instead of a
// signed URL. Never selected in production (see getStorage()).
export class LocalStorage implements ObjectStorage {
  readonly kind = 'local' as const;
  private readonly root: string;

  constructor(dir: string) {
    // turbopackIgnore: a runtime data folder, not something to bundle or trace.
    this.root = path.resolve(/*turbopackIgnore: true*/ process.cwd(), dir);
  }

  private pathFor(key: string) {
    const target = path.resolve(this.root, key);
    if (!target.startsWith(this.root + path.sep)) {
      throw new Error('Invalid storage key');
    }
    return target;
  }

  async createUploadTarget(_key: string, documentId: string): Promise<UploadTarget> {
    return { url: `/api/invoices/uploads/${documentId}`, method: 'PUT', headers: {} };
  }

  async putObject(key: string, bytes: Uint8Array) {
    const target = this.pathFor(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }

  async getObject(key: string, maxBytes?: number) {
    try {
      const file = this.pathFor(key);
      if (maxBytes !== undefined && (await stat(file)).size > maxBytes) throw new ObjectTooLargeError();
      return new Uint8Array(await readFile(file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async deleteObject(key: string) {
    await rm(this.pathFor(key), { force: true });
  }

  async createDownloadUrl() {
    return null;
  }
}
