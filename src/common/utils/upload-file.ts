import * as fs from 'fs';
import { join, resolve, sep } from 'path';

/**
 * `/uploads/...` (yoki eski to'liq URL) faylini diskdan o'chiradi.
 * Faqat `uploads/` ichidagi fayllar — path traversal himoyasi. Xato jarayonni to'xtatmaydi.
 */
export function removeUploadFile(url: string | null | undefined): void {
  if (!url || !/^(https?:\/\/[^/]+)?\/uploads\//.test(url)) return;
  try {
    const root = resolve(join(process.cwd(), 'uploads'));
    const path = resolve(join(process.cwd(), url.replace(/^https?:\/\/[^/]+/, '')));
    if (!path.startsWith(root + sep)) return;
    if (fs.existsSync(path)) fs.unlinkSync(path);
  } catch {
    // fayl o'chirilmasa — davom etamiz
  }
}
