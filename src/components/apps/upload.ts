import { preparePicture } from '../../../chrome-extension/picture.js';
import { FILE_TOO_BIG, MAX_FILE_BYTES } from '@/lib/limits';
import { LIMITS } from '@/modules/apps/fields';

const read = (file: File, as: 'readAsDataURL' | 'readAsText') =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader[as](file);
  });

/**
 * A chosen file as the value of a field: pictures (made smaller first, phone
 * photos are far over the limit) and PDFs as data URLs, a text file as its
 * text. Throws an Error that says what is wrong with it.
 */
export async function readUpload(file: File, { pictureOnly = false } = {}): Promise<string> {
  const upload = pictureOnly || file.type.startsWith('image/') ? await preparePicture(file) : file;
  // Pictures and PDFs are sent as data URLs; text files as their text.
  const binary = upload !== file || file.type === 'application/pdf';
  if (binary && upload.size > MAX_FILE_BYTES) throw new Error(FILE_TOO_BIG);
  const content = await read(upload, binary ? 'readAsDataURL' : 'readAsText');
  if (!binary && content.length > LIMITS.file) throw new Error(`The file is too long (max ${LIMITS.file.toLocaleString()} characters).`);
  return content;
}
