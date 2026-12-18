import { PDFDocument } from 'pdf-lib';
import { domToJpeg } from 'modern-screenshot';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const EOF_MARKER = [0x25, 0x25, 0x45, 0x4f, 0x46]; // %%EOF

export interface PdfValidationResult {
  valid: boolean;
  bytes: Uint8Array;
  pageCount?: number;
  error?: string;
}

function findSequence(
  haystack: Uint8Array,
  needle: number[],
  startOffset = 0,
  endOffset = haystack.length
): number {
  const limit = Math.min(haystack.length, endOffset) - needle.length;
  for (let i = Math.max(0, startOffset); i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function findLastSequence(haystack: Uint8Array, needle: number[]): number {
  for (let i = haystack.length - needle.length; i >= 0; i--) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

/**
 * Normalizes leading garbage/BOM before `%PDF-` and trailing null-byte padding after `%%EOF`,
 * then verifies structural integrity with `pdf-lib` so strict readers with file corruption
 * protection (Adobe Acrobat Protected View, Foxit, macOS Preview, Chrome/Edge) accept the file.
 */
export async function parseAndValidatePdfBytes(rawBytes: Uint8Array): Promise<PdfValidationResult> {
  if (!rawBytes || rawBytes.length < 16) {
    return {
      valid: false,
      bytes: new Uint8Array(0),
      error: 'ไฟล์ PDF ว่างเปล่าหรือมีขนาดเล็กผิดปกติ',
    };
  }

  // ISO 32000-1 requires %PDF- near start; strict corruption guards require it at byte 0
  const headerIdx = findSequence(rawBytes, PDF_MAGIC, 0, Math.min(rawBytes.length, 1024));
  if (headerIdx < 0) {
    return {
      valid: false,
      bytes: new Uint8Array(0),
      error: 'ไม่พบส่วนหัวมาตรฐาน %PDF- (ไฟล์นี้อาจไม่ใช่ไฟล์ PDF จริง หรือไฟล์เสียหาย)',
    };
  }

  let normalized = headerIdx > 0 ? rawBytes.slice(headerIdx) : rawBytes.slice();

  // Verify %%EOF trailer exists and strip trailing null padding after %%EOF
  const eofIdx = findLastSequence(normalized, EOF_MARKER);
  if (eofIdx < 0) {
    return {
      valid: false,
      bytes: new Uint8Array(0),
      error: 'ไม่พบจุดสิ้นสุดไฟล์ %%EOF (ไฟล์ PDF ถูกตัดขาดหรือไม่สมบูรณ์)',
    };
  }

  // Preserve %%EOF + optional single CR/LF, trimming any trailing zero-padding
  let endCut = eofIdx + EOF_MARKER.length;
  while (
    endCut < normalized.length &&
    (normalized[endCut] === 0x0d || normalized[endCut] === 0x0a)
  ) {
    endCut++;
  }
  // Check if everything after endCut is only NUL/whitespace
  let onlyPaddingAfterEof = true;
  for (let i = endCut; i < normalized.length; i++) {
    const b = normalized[i];
    if (b !== 0x00 && b !== 0x20 && b !== 0x09 && b !== 0x0d && b !== 0x0a) {
      onlyPaddingAfterEof = false;
      break;
    }
  }
  if (onlyPaddingAfterEof && endCut < normalized.length) {
    const trimmed = new Uint8Array(endCut + 1);
    trimmed.set(normalized.subarray(0, endCut), 0);
    trimmed[endCut] = 0x0a; // ensure trailing LF
    normalized = trimmed;
  }

  try {
    const doc = await PDFDocument.load(normalized, {
      ignoreEncryption: true,
      throwOnInvalidObject: false,
      updateMetadata: false,
    });
    const pageCount = doc.getPageCount();
    if (pageCount < 1) {
      return {
        valid: false,
        bytes: new Uint8Array(0),
        error: 'ไม่พบหน้าเอกสารภายในไฟล์ PDF',
      };
    }

    // Check strict validity: if unencrypted and parsed cleanly, keep exact normalized bytes
    // so digital signatures / original fonts remain untouched.
    return {
      valid: true,
      bytes: normalized,
      pageCount,
    };
  } catch {
    return {
      valid: false,
      bytes: new Uint8Array(0),
      error: 'โครงสร้างภายในของไฟล์ PDF เสียหายหรือไม่รองรับ (XRef/Catalog ไม่ถูกต้อง)',
    };
  }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode.apply(null, Array.from(chunk)));
  }
  return btoa(parts.join(''));
}

export function uint8ArrayToDataUrl(bytes: Uint8Array, mimeType: string = 'application/pdf'): string {
  return `data:${mimeType};base64,${uint8ArrayToBase64(bytes)}`;
}

export function dataUrlToUint8Array(dataUrl: string): { bytes: Uint8Array; mimeType: string } {
  const raw = (dataUrl || '').trim();
  const commaIdx = raw.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('รูปแบบข้อมูลไฟล์ไม่ถูกต้อง (ไม่ใช่ Data URL)');
  }

  const header = raw.slice(0, commaIdx);
  const body = raw.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+)/i);
  const mimeType = (mimeMatch ? mimeMatch[1] : 'application/octet-stream').toLowerCase();
  const isBase64 = /;base64$/i.test(header) || /;base64;/i.test(header);

  if (isBase64) {
    let clean = body.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    const mod = clean.length % 4;
    if (mod === 2) clean += '==';
    else if (mod === 3) clean += '=';
    const binStr = atob(clean);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return { bytes, mimeType };
  }

  const decoded = decodeURIComponent(body);
  const bytes = new TextEncoder().encode(decoded);
  return { bytes, mimeType };
}

export function ensurePdfFileName(fileName?: string, fallbackBase: string = 'document'): string {
  const base = (fileName || fallbackBase || 'document')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_');
  if (!base) return 'document.pdf';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

export function ensureSafeFileName(fileName?: string, isPdf?: boolean): string {
  const clean = (fileName || 'document').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'document';
  if (isPdf) {
    return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
  }
  return clean;
}

function toStrictBlob(bytes: Uint8Array, mimeType: string = 'application/pdf'): Blob {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return new Blob([ab], { type: mimeType });
}

export async function preparePdfBlobFromDataUrl(dataUrl: string): Promise<{
  blob: Blob;
  bytes: Uint8Array;
  valid: boolean;
  pageCount?: number;
  error?: string;
}> {
  try {
    const { bytes } = dataUrlToUint8Array(dataUrl);
    const validated = await parseAndValidatePdfBytes(bytes);
    if (!validated.valid) {
      return {
        blob: new Blob([], { type: 'application/pdf' }),
        bytes: new Uint8Array(0),
        valid: false,
        error: validated.error,
      };
    }
    const copy = validated.bytes.slice();
    return {
      blob: toStrictBlob(copy, 'application/pdf'),
      bytes: copy,
      valid: true,
      pageCount: validated.pageCount,
    };
  } catch {
    return {
      blob: new Blob([], { type: 'application/pdf' }),
      bytes: new Uint8Array(0),
      valid: false,
      error: 'ไม่สามารถถอดรหัสข้อมูลไบนารีของไฟล์ PDF ได้',
    };
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener noreferrer';
  window.document.body.appendChild(link);
  link.click();
  window.document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30000);
}

export async function downloadDocumentSafely(doc: {
  dataUrl?: string;
  fileName?: string;
  fileType?: string;
  title?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!doc.dataUrl) {
    return { ok: false, error: 'ไม่มีข้อมูลไฟล์สำหรับดาวน์โหลด' };
  }

  const isPdf =
    Boolean(doc.fileType?.toLowerCase().includes('pdf')) ||
    Boolean(doc.fileName?.toLowerCase().endsWith('.pdf')) ||
    doc.dataUrl.toLowerCase().startsWith('data:application/pdf');

  if (isPdf) {
    const prepared = await preparePdfBlobFromDataUrl(doc.dataUrl);
    if (!prepared.valid) {
      return {
        ok: false,
        error: prepared.error || 'ไฟล์ PDF ไม่สมบูรณ์หรืออาจเสียหาย',
      };
    }
    const downloadName = ensurePdfFileName(doc.fileName, doc.title || 'document');
    triggerBlobDownload(prepared.blob, downloadName);
    return { ok: true };
  }

  try {
    const { bytes, mimeType } = dataUrlToUint8Array(doc.dataUrl);
    const resolvedType = doc.fileType && doc.fileType !== 'application/octet-stream' ? doc.fileType : mimeType;
    const blob = toStrictBlob(bytes, resolvedType);
    triggerBlobDownload(blob, ensureSafeFileName(doc.fileName || doc.title, false));
    return { ok: true };
  } catch {
    return { ok: false, error: 'ไม่สามารถแปลงข้อมูลไฟล์สำหรับดาวน์โหลดได้' };
  }
}

export interface ExportA4PdfOptions {
  containerElement: HTMLElement | null;
  fileName: string;
  documentTitle: string;
  orientation?: 'portrait' | 'landscape';
}

/**
 * Exports all `.a4-sheet` pages inside a printable modal container into an ISO 32000-1
 * compliant multi-page PDF document built with `pdf-lib` (`useObjectStreams: false` for
 * maximum compatibility with Adobe Acrobat Protected View, Foxit, macOS Preview, Edge & Chrome).
 */
export async function exportA4ContainerToPdf({
  containerElement,
  fileName,
  documentTitle,
  orientation = 'portrait',
}: ExportA4PdfOptions): Promise<{ ok: boolean; error?: string; pageCount?: number }> {
  if (!containerElement) {
    return { ok: false, error: 'ไม่พบเนื้อหาเอกสารสำหรับสร้างไฟล์ PDF' };
  }

  const sheets = Array.from(containerElement.querySelectorAll<HTMLElement>('.a4-sheet'));
  if (sheets.length === 0) {
    return { ok: false, error: 'ไม่พบหน้ากระดาษ A4 ในเอกสารนี้' };
  }

  // Temporarily remove on-screen scale transform and unhide filtered-tab pages so every page captures at 1:1
  const prevTransform = containerElement.style.transform;
  const prevMarginLeft = containerElement.style.marginLeft;
  const prevMarginRight = containerElement.style.marginRight;
  const prevMarginBottom = containerElement.style.marginBottom;

  const sheetRestore: Array<{
    el: HTMLElement;
    display: string;
    boxShadow: string;
    borderColor: string;
  }> = [];
  const noPrintRestore: Array<{ el: HTMLElement; display: string }> = [];

  try {
    containerElement.style.transform = 'none';
    containerElement.style.marginLeft = '0px';
    containerElement.style.marginRight = '0px';
    containerElement.style.marginBottom = '0px';

    for (const sheet of sheets) {
      sheetRestore.push({
        el: sheet,
        display: sheet.style.display,
        boxShadow: sheet.style.boxShadow,
        borderColor: sheet.style.borderColor,
      });
      if (getComputedStyle(sheet).display === 'none') {
        sheet.style.display = orientation === 'landscape' ? 'block' : 'flex';
      }
      sheet.style.boxShadow = 'none';
      sheet.style.borderColor = 'transparent';

      const noPrintEls = sheet.querySelectorAll<HTMLElement>('.no-print');
      noPrintEls.forEach((el) => {
        noPrintRestore.push({ el, display: el.style.display });
        el.style.display = 'none';
      });
    }

    if (window.document.fonts && window.document.fonts.ready) {
      await window.document.fonts.ready.catch(() => {});
    }

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle(documentTitle);
    pdfDoc.setAuthor('มูลนิธิร่วมกุศลสมุทรปราการ (BD-Care)');
    pdfDoc.setCreator('BD-Care Medical & Social Care System');
    pdfDoc.setProducer('BD-Care PDF Engine (pdf-lib)');
    pdfDoc.setCreationDate(new Date());
    pdfDoc.setModificationDate(new Date());

    // Exact ISO A4 dimensions in PDF points (72 pt = 1 inch)
    const a4W = orientation === 'landscape' ? 841.89 : 595.28;
    const a4H = orientation === 'landscape' ? 595.28 : 841.89;

    for (const sheet of sheets) {
      const jpegDataUrl = await domToJpeg(sheet, {
        scale: 2,
        quality: 0.94,
        backgroundColor: '#ffffff',
        fetch: {
          requestInit: {
            mode: 'cors',
          },
        },
      });

      const { bytes: jpgBytes } = dataUrlToUint8Array(jpegDataUrl);
      const embeddedImg = await pdfDoc.embedJpg(jpgBytes);
      const page = pdfDoc.addPage([a4W, a4H]);

      const imgRatio = embeddedImg.width / embeddedImg.height;
      const pageRatio = a4W / a4H;

      let drawW = a4W;
      let drawH = a4H;
      if (imgRatio > pageRatio) {
        drawW = a4W;
        drawH = a4W / imgRatio;
      } else {
        drawH = a4H;
        drawW = a4H * imgRatio;
      }

      const x = (a4W - drawW) / 2;
      const y = a4H - drawH;

      page.drawImage(embeddedImg, {
        x,
        y,
        width: drawW,
        height: drawH,
      });
    }

    const pdfBytes = await pdfDoc.save({
      useObjectStreams: false,
      addDefaultPage: false,
    });

    // Self-verify saved PDF before download
    const verified = await parseAndValidatePdfBytes(pdfBytes);
    if (!verified.valid) {
      return {
        ok: false,
        error: verified.error || 'การตรวจสอบไฟล์ PDF ที่สร้างล้มเหลว',
      };
    }

    const blob = toStrictBlob(verified.bytes, 'application/pdf');
    triggerBlobDownload(blob, ensurePdfFileName(fileName, documentTitle));
    return { ok: true, pageCount: verified.pageCount };
  } catch (err) {
    console.error('Export A4 PDF error:', err);
    return {
      ok: false,
      error: 'ไม่สามารถสร้างไฟล์ PDF ได้ กรุณาลองใหม่อีกครั้งหรือใช้ปุ่มสั่งพิมพ์ -> บันทึกเป็น PDF',
    };
  } finally {
    containerElement.style.transform = prevTransform;
    containerElement.style.marginLeft = prevMarginLeft;
    containerElement.style.marginRight = prevMarginRight;
    containerElement.style.marginBottom = prevMarginBottom;

    for (const r of noPrintRestore) {
      r.el.style.display = r.display;
    }

    for (const r of sheetRestore) {
      r.el.style.display = r.display;
      r.el.style.boxShadow = r.boxShadow;
      r.el.style.borderColor = r.borderColor;
    }
  }
}
