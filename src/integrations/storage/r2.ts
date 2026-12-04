import { AwsClient } from 'aws4fetch';
import { SIGNED_URL_TTL_SECONDS, type ObjectStorage, type UploadTarget } from './types';

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

// Cloudflare R2 through its S3-compatible API. The bucket must be private;
// browsers upload with short-lived presigned PUT URLs (the bucket needs a CORS
// rule allowing PUT from the app's origin).
export class R2Storage implements ObjectStorage {
  readonly kind = 'r2' as const;
  private readonly client: AwsClient;
  private readonly baseUrl: string;

  constructor(config: R2Config) {
    this.client = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      service: 's3',
      region: 'auto',
    });
    this.baseUrl = `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}`;
  }

  private objectUrl(key: string) {
    return `${this.baseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  private async presign(key: string, method: 'GET' | 'PUT', extraQuery: Record<string, string> = {}) {
    const url = new URL(this.objectUrl(key));
    url.searchParams.set('X-Amz-Expires', String(SIGNED_URL_TTL_SECONDS));
    for (const [name, value] of Object.entries(extraQuery)) url.searchParams.set(name, value);
    const signed = await this.client.sign(new Request(url, { method }), { aws: { signQuery: true } });
    return signed.url;
  }

  async createUploadTarget(key: string): Promise<UploadTarget> {
    return { url: await this.presign(key, 'PUT'), method: 'PUT', headers: {} };
  }

  async putObject(key: string, bytes: Uint8Array, contentType: string) {
    const res = await this.client.fetch(this.objectUrl(key), {
      method: 'PUT',
      body: bytes as unknown as BodyInit,
      headers: { 'Content-Type': contentType },
    });
    if (!res.ok) throw new Error(`R2 put failed: ${res.status}`);
  }

  async getObject(key: string) {
    const res = await this.client.fetch(this.objectUrl(key));
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`R2 get failed: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async deleteObject(key: string) {
    const res = await this.client.fetch(this.objectUrl(key), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error(`R2 delete failed: ${res.status}`);
  }

  async createDownloadUrl(key: string, fileName: string, contentType: string) {
    return this.presign(key, 'GET', {
      'response-content-type': contentType,
      'response-content-disposition': `inline; filename="${fileName.replace(/["\\\r\n]/g, '_')}"`,
    });
  }
}
