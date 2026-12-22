import { inflateRawSync } from 'zlib';

/**
 * Word (.docx) faylidan oddiy matn (2026-12-22, dars metodika kartasi uchun). Qo'shimcha paket YO'Q:
 * docx = zip → `word/document.xml`; zip markaziy katalogi o'qiladi, fayl `inflateRaw` bilan ochiladi.
 * Paragraf = qator, tab = \t. Matn qutilarining zaxira nusxasi (`mc:Fallback`) tashlanadi — aks holda matn ikki marta chiqadi.
 * Xato yoki docx bo'lmasa — `null`.
 */
export function docxText(buf: Buffer, maxChars = 30_000): string | null {
  const xml = zipEntry(buf, 'word/document.xml');
  if (!xml) return null;
  let x = xml.toString('utf8');
  x = x.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '');
  x = x.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n');
  x = x.replace(/<[^>]+>/g, '');
  x = x
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
  x = x
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return x.slice(0, maxChars);
}

/** Zip ichidagi bitta faylni o'qish (stored yoki deflate) */
function zipEntry(buf: Buffer, name: string): Buffer | null {
  try {
    // End of central directory (oxirgi 64 KB ichida)
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return null;
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(p + 10);
      const compSize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const localOff = buf.readUInt32LE(p + 42);
      const entryName = buf.toString('utf8', p + 46, p + 46 + nameLen);
      if (entryName === name) {
        if (buf.readUInt32LE(localOff) !== 0x04034b50) return null;
        const lNameLen = buf.readUInt16LE(localOff + 26);
        const lExtraLen = buf.readUInt16LE(localOff + 28);
        const start = localOff + 30 + lNameLen + lExtraLen;
        const data = buf.subarray(start, start + compSize);
        if (method === 0) return Buffer.from(data);
        if (method === 8) return inflateRawSync(data, { maxOutputLength: 20_000_000 });
        return null;
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  } catch {
    return null;
  }
}
