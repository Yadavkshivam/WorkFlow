import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ObjectStorage, UploadTarget } from './types';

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

  async getObject(key: string) {
    try {
      return new Uint8Array(await readFile(this.pathFor(key)));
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
