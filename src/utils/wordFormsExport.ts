import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  SectionType,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import {
  DiaperSize,
  DonationDistributionRecord,
  FUNERAL_DOC_DEFINITIONS,
  FuneralAssistanceRecord,
  PatientRecord,
} from '../types';
import {
  formatCurrency,
  formatNationalId,
  formatPhone,
  formatThaiDate,
} from './idCard';
import { triggerBlobDownload } from './pdf';
import { ensureDocxFileName } from './wordExport';

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FONT_FAMILY = 'Sarabun';
const LOGO_URL = '/assets/aistudio/382492-Photoroom_4c9e02f3.png';
const FOUNDATION_ADDRESS =
  '57/1 ซอยท้ายบ้าน 17 (ซอยมูลนิธิ) ถนนท้ายบ้าน ตำบลปากน้ำ อำเภอเมืองสมุทรปราการ จังหวัดสมุทรปราการ 10270 โทร.02 175 8668, 02 175 8789';

// A4 dimensions (twips)
const A4_SHORT_TWIP = convertMillimetersToTwip(210);
const A4_LONG_TWIP = convertMillimetersToTwip(297);

const SOLID_DARK = { style: BorderStyle.SINGLE, size: 6, color: '0F172A' };
const SOLID_THICK = { style: BorderStyle.SINGLE, size: 12, color: '0F172A' };
const SOLID_BLUE_THICK = { style: BorderStyle.SINGLE, size: 12, color: '1E3A8A' };
const SOLID_NAVY_THICK = { style: BorderStyle.SINGLE, size: 12, color: '0F2D52' };
const SOLID_LIGHT = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };
const SOLID_BLUE_LIGHT = { style: BorderStyle.SINGLE, size: 4, color: 'BFDBFE' };
const SOLID_GRAY_OFFICIAL = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
const SOLID_NAVY = { style: BorderStyle.SINGLE, size: 4, color: '0F2D52' };
const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

interface NormalizedImage {
  data: Uint8Array;
  type: 'png' | 'jpg';
  width: number;
  height: number;
}

function fitDimensions(
  naturalW: number,
  naturalH: number,
  maxW: number,
  maxH: number
): { width: number; height: number } {
  if (!naturalW || !naturalH) return { width: maxW, height: maxH };
  const ratio = Math.min(maxW / naturalW, maxH / naturalH);
  return {
    width: Math.max(16, Math.round(naturalW * ratio)),
    height: Math.max(16, Math.round(naturalH * ratio)),
  };
}

async function loadImage(
  src: string | undefined,
  maxW: number,
  maxH: number,
  preferFormat: 'png' | 'jpg' = 'png'
): Promise<NormalizedImage | null> {
  if (!src || typeof window === 'undefined' || typeof window.document === 'undefined') {
    return null;
  }
  try {
    let loadUrl = src;
    let revokeAfter = false;
    if (!src.startsWith('data:')) {
      const resp = await fetch(src);
      if (!resp.ok) return null;
      const fetchedBlob = await resp.blob();
      loadUrl = URL.createObjectURL(fetchedBlob);
      revokeAfter = true;
    }
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = loadUrl;
      });
      const fitted = fitDimensions(img.naturalWidth || maxW, img.naturalHeight || maxH, maxW, maxH);
      const scale = 2;
      const canvas = window.document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(fitted.width * scale));
      canvas.height = Math.max(1, Math.round(fitted.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      if (preferFormat === 'jpg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), preferFormat === 'png' ? 'image/png' : 'image/jpeg', 0.92)
      );
      if (!outBlob) return null;
      const buf = await outBlob.arrayBuffer();
      return {
        data: new Uint8Array(buf),
        type: preferFormat,
        width: fitted.width,
        height: fitted.height,
      };
    } finally {
      if (revokeAfter) URL.revokeObjectURL(loadUrl);
    }
  } catch {
    return null;
  }
}

function tr(
  text: string,
  options?: {
    bold?: boolean;
    italics?: boolean;
    underline?: boolean;
    size?: number;
    color?: string;
    font?: string;
  }
): TextRun {
  return new TextRun({
    text,
    bold: options?.bold,
    italics: options?.italics,
    underline: options?.underline ? {} : undefined,
    size: options?.size ?? 19,
    color: options?.color ?? '0F172A',
    font: options?.font ?? FONT_FAMILY,
  });
}

function para(
  children: Array<TextRun | ImageRun>,
  options?: {
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    before?: number;
    after?: number;
    line?: number;
  }
): Paragraph {
  return new Paragraph({
    alignment: options?.align ?? AlignmentType.LEFT,
    spacing: {
      before: options?.before ?? 0,
      after: options?.after ?? 30,
      line: options?.line ?? 235,
    },
    children,
  });
}

function multiLineParas(
  text: string,
  options?: {
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    size?: number;
    color?: string;
    bold?: boolean;
    italics?: boolean;
    after?: number;
    line?: number;
  }
): Paragraph[] {
  const lines = (text || '-')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l, idx, arr) => l.length > 0 || (idx === 0 && arr.length === 1));
  if (lines.length === 0) {
    return [para([tr('-', options)], { align: options?.align, after: 0, line: options?.line })];
  }
  return lines.map((line, idx) =>
    para([tr(line || ' ', options)], {
      align: options?.align,
      after: idx === lines.length - 1 ? options?.after ?? 0 : 12,
      line: options?.line ?? 215,
    })
  );
}

function makeLogoRuns(logo: NormalizedImage | null, scale = 1): Array<TextRun | ImageRun> {
  if (!logo) return [];
  return [
    new ImageRun({
      type: logo.type,
      data: logo.data,
      transformation: {
        width: Math.max(18, Math.round(logo.width * scale)),
        height: Math.max(18, Math.round(logo.height * scale)),
      },
    }),
    tr('  ', { size: 18 }),
  ];
}

function buildPageProps(
  orientation: 'portrait' | 'landscape',
  marginTbMm: number,
  marginLrMm: number
) {
  return {
    type: SectionType.NEXT_PAGE,
    page: {
      size: {
        // docx v9 auto-swaps width/height when orientation is LANDSCAPE
        width: A4_SHORT_TWIP,
        height: A4_LONG_TWIP,
        orientation:
          orientation === 'landscape'
            ? PageOrientation.LANDSCAPE
            : PageOrientation.PORTRAIT,
      },
      margin: {
        top: convertMillimetersToTwip(marginTbMm),
        bottom: convertMillimetersToTwip(marginTbMm),
        left: convertMillimetersToTwip(marginLrMm),
        right: convertMillimetersToTwip(marginLrMm),
      },
    },
  };
}

function verifyAndDownloadDocx(bytes: Uint8Array, fileName: string): {
  ok: boolean;
  fileName?: string;
  error?: string;
} {
  if (!bytes || bytes.length < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return {
      ok: false,
      error: 'ไม่สามารถสร้างโครงสร้างไฟล์ Word (.docx) ได้อย่างสมบูรณ์',
    };
  }
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  const blob = new Blob([ab], { type: DOCX_MIME });
  const safeName = ensureDocxFileName(fileName);
  triggerBlobDownload(blob, safeName);
  return { ok: true, fileName: safeName };
}

function calcColumnWidths(totalWidth: number, ratios: number[]): number[] {
  const sum = ratios.reduce((s, r) => s + r, 0) || 1;
  const widths = ratios.map((r) => Math.max(300, Math.floor((r / sum) * totalWidth)));
  const diff = totalWidth - widths.reduce((s, w) => s + w, 0);
  if (widths.length > 0) widths[widths.length - 1] += diff;
  return widths;
}

function makeFooterStamp(): string {
  const now = new Date();
  const dateStr = formatThaiDate(now.toISOString().slice(0, 10));
  const timeStr = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  return `พิมพ์เมื่อ: ${dateStr} เวลา ${timeStr} น.`;
}

function buildOfficialFoundationHeader(
  contentW: number,
  logo: NormalizedImage | null,
  subTitle: string,
  badgeText: string,
  rightLines: string[],
  opts?: {
    showAddress?: boolean;
    borderColor?: 'dark' | 'blue' | 'navy';
    badgeBg?: string;
    badgeTextColor?: string;
    titleText?: string;
    subTitleColor?: string;
    logoScale?: number;
  }
): Table {
  const leftW = Math.round(contentW * 0.72);
  const rightW = contentW - leftW;
  const bottomBorder =
    opts?.borderColor === 'blue'
      ? SOLID_BLUE_THICK
      : opts?.borderColor === 'navy'
      ? SOLID_NAVY_THICK
      : SOLID_THICK;

  const badgeCellBorder =
    opts?.borderColor === 'navy' ? SOLID_NAVY : SOLID_THICK;

  const rightBoxChildren: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 22, line: 220 },
      shading: opts?.badgeBg
        ? { type: ShadingType.CLEAR, fill: opts.badgeBg, color: 'auto' }
        : undefined,
      border: {
        top: badgeCellBorder,
        bottom: badgeCellBorder,
        left: badgeCellBorder,
        right: badgeCellBorder,
      },
      children: [
        tr(`  ${badgeText}  `, {
          bold: true,
          size: 18,
          color: opts?.badgeTextColor ?? '0F172A',
        }),
      ],
    }),
    ...rightLines.map((line, i) =>
      para([tr(line, { size: i === 0 ? 17 : 16, bold: i === 0, color: '334155' })], {
        align: AlignmentType.RIGHT,
        after: i === rightLines.length - 1 ? 0 : 12,
        line: 205,
      })
    ),
  ];

  const leftChildren: Paragraph[] = [
    para(
      [
        ...makeLogoRuns(logo, opts?.logoScale ?? 1),
        tr(opts?.titleText ?? 'มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂)', {
          bold: true,
          size: opts?.borderColor === 'navy' ? 24 : 23,
          color: opts?.borderColor === 'navy' ? '0F2D52' : '0F172A',
        }),
      ],
      { after: 18, line: 230 }
    ),
    para(
      [
        tr(subTitle, {
          bold: true,
          size: 19,
          color: opts?.subTitleColor ?? '1E293B',
        }),
      ],
      { after: opts?.showAddress ? 15 : 0, line: 215 }
    ),
  ];

  if (opts?.showAddress !== false) {
    leftChildren.push(
      para([tr(FOUNDATION_ADDRESS, { size: 14, color: '475569' })], {
        after: 0,
        line: 195,
      })
    );
  }

  return new Table({
    width: { size: contentW, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [leftW, rightW],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: leftW, type: WidthType.DXA },
            borders: { top: NO_BORDER, left: NO_BORDER, right: NO_BORDER, bottom: bottomBorder },
            margins: { top: 0, bottom: 75, left: 0, right: 80 },
            verticalAlign: VerticalAlign.CENTER,
            children: leftChildren,
          }),
          new TableCell({
            width: { size: rightW, type: WidthType.DXA },
            borders: { top: NO_BORDER, left: NO_BORDER, right: NO_BORDER, bottom: bottomBorder },
            margins: { top: 0, bottom: 75, left: 80, right: 0 },
            verticalAlign: VerticalAlign.CENTER,
            children: rightBoxChildren,
          }),
        ],
      }),
    ],
  });
}

function buildBoxedSection(
  contentW: number,
  heading: string,
  bodyParagraphs: Paragraph[],
  opts?: {
    fill?: string;
    border?: typeof SOLID_DARK;
    rightTag?: string;
    rightTagColor?: string;
  }
): Table {
  const b = opts?.border ?? SOLID_DARK;
  const fill = opts?.fill ?? 'F8FAFC';

  return new Table({
    width: { size: contentW, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [contentW],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: contentW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
            borders: { top: b, bottom: SOLID_LIGHT, left: b, right: b },
            margins: { top: 55, bottom: 35, left: 100, right: 100 },
            children: [
              para(
                [
                  tr(heading, { bold: true, size: 19, color: '0F172A' }),
                  ...(opts?.rightTag
                    ? [
                        tr(`   [${opts.rightTag}]`, {
                          bold: true,
                          size: 16,
                          color: opts.rightTagColor ?? '047857',
                        }),
                      ]
                    : []),
                ],
                { after: 0, line: 215 }
              ),
            ],
          }),
        ],
      }),
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: contentW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
            borders: { top: SOLID_LIGHT, bottom: b, left: b, right: b },
            margins: { top: 50, bottom: 60, left: 100, right: 100 },
            children: bodyParagraphs,
          }),
        ],
      }),
    ],
  });
}

// ============================================================================
// 1. แบบฟอร์ม ฌศ.01 — คำร้องขอรับความช่วยเหลืออนุเคราะห์เผาศพ (A4 Portrait, 1 page)
// ============================================================================
export async function buildFuneralWordBytes(
  record: FuneralAssistanceRecord
): Promise<Uint8Array> {
  const marginTbMm = 10;
  const marginLrMm = 12;
  const contentW = A4_SHORT_TWIP - convertMillimetersToTwip(marginLrMm) * 2;
  const logo = await loadImage(LOGO_URL, 48, 48, 'png');

  const statusText =
    record.status === 'approved'
      ? 'อนุมัติการช่วยเหลือแล้ว'
      : record.status === 'completed'
      ? 'ดำเนินการเสร็จสิ้น'
      : record.status === 'rejected'
      ? 'ไม่อนุมัติ'
      : 'อยู่ระหว่างรอการพิจารณา';

  const halfW = Math.floor(contentW / 2);
  const docChecklistRows: TableRow[] = [];
  for (let i = 0; i < FUNERAL_DOC_DEFINITIONS.length; i += 2) {
    const leftDef = FUNERAL_DOC_DEFINITIONS[i];
    const rightDef = FUNERAL_DOC_DEFINITIONS[i + 1];
    const isLeftOk = record.documents?.some((d) => d.category === leftDef.category);
    const isRightOk = rightDef
      ? record.documents?.some((d) => d.category === rightDef.category)
      : false;
    docChecklistRows.push(
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: halfW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: NO_BORDER,
              bottom: NO_BORDER,
              left: SOLID_DARK,
              right: NO_BORDER,
            },
            margins: { top: 22, bottom: 22, left: 100, right: 60 },
            children: [
              para(
                [
                  tr(isLeftOk ? '[✓] ' : '[  ] ', {
                    bold: true,
                    size: 17,
                    color: isLeftOk ? '047857' : '475569',
                  }),
                  tr(`${leftDef.number}. ${leftDef.title}`, {
                    bold: Boolean(isLeftOk),
                    size: 17,
                    color: isLeftOk ? '0F172A' : '475569',
                  }),
                ],
                { after: 0, line: 205 }
              ),
            ],
          }),
          new TableCell({
            width: { size: contentW - halfW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: NO_BORDER,
              bottom: NO_BORDER,
              left: NO_BORDER,
              right: SOLID_DARK,
            },
            margins: { top: 22, bottom: 22, left: 60, right: 100 },
            children: rightDef
              ? [
                  para(
                    [
                      tr(isRightOk ? '[✓] ' : '[  ] ', {
                        bold: true,
                        size: 17,
                        color: isRightOk ? '047857' : '475569',
                      }),
                      tr(`${rightDef.number}. ${rightDef.title}`, {
                        bold: Boolean(isRightOk),
                        size: 17,
                        color: isRightOk ? '0F172A' : '475569',
                      }),
                    ],
                    { after: 0, line: 205 }
                  ),
                ]
              : [para([tr('', { size: 17 })], { after: 0 })],
          }),
        ],
      })
    );
  }

  const sigW = Math.floor(contentW / 4);
  const sigWidths = [sigW, sigW, sigW, contentW - sigW * 3];
  const makeSigCell = (w: number, name: string, pos: string, line2?: string) =>
    new TableCell({
      width: { size: w, type: WidthType.DXA },
      borders: { top: SOLID_LIGHT, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
      margins: { top: 150, bottom: 30, left: 30, right: 30 },
      children: [
        para([tr('....................................', { size: 15, color: '94A3B8' })], {
          align: AlignmentType.CENTER,
          after: 25,
          line: 195,
        }),
        para([tr(`(${name})`, { bold: true, size: 16 })], {
          align: AlignmentType.CENTER,
          after: 12,
          line: 200,
        }),
        para([tr(pos, { size: 15, color: '475569' })], {
          align: AlignmentType.CENTER,
          after: line2 ? 8 : 12,
          line: 195,
        }),
        ...(line2
          ? [
              para([tr(line2, { size: 14, color: '64748B' })], {
                align: AlignmentType.CENTER,
                after: 12,
                line: 185,
              }),
            ]
          : []),
        para([tr('วันที่ ....../....../........', { size: 14, color: '94A3B8' })], {
          align: AlignmentType.CENTER,
          after: 0,
          line: 185,
        }),
      ],
    });

  const cashBoxLeft = Math.round(contentW * 0.62);
  const cashBoxRight = contentW - cashBoxLeft;

  const doc = new Document({
    creator: 'BD-Care Medical & Social Care System',
    title: `แบบฟอร์ม ฌศ.01 - ${record.code} ${record.deceasedName}`,
    description: 'คำร้องขอรับความช่วยเหลืออนุเคราะห์เผาศพ (ฌาปนกิจสงเคราะห์)',
    styles: {
      default: { document: { run: { font: FONT_FAMILY, size: 18, color: '0F172A' } } },
    },
    sections: [
      {
        properties: buildPageProps('portrait', marginTbMm, marginLrMm),
        children: [
          buildOfficialFoundationHeader(
            contentW,
            logo,
            'โครงการสงเคราะห์ฌาปนกิจผู้ยากไร้และอนุเคราะห์เผาศพ',
            'แบบฟอร์ม ฌศ.01',
            [
              `รหัสคำร้อง: ${record.code || '-'}`,
              `วันที่ยื่น: ${formatThaiDate(record.applicationDate)}`,
            ],
            { showAddress: true, badgeBg: 'F8FAFC' }
          ),
          para(
            [
              tr('คำร้องขอรับความช่วยเหลืออนุเคราะห์เผาศพ (ฌาปนกิจสงเคราะห์)', {
                bold: true,
                underline: true,
                size: 22,
              }),
            ],
            { align: AlignmentType.CENTER, before: 95, after: 80 }
          ),

          // Section 1
          buildBoxedSection(contentW, '1. ข้อมูลผู้เสียชีวิต:', [
            para(
              [
                tr('ชื่อ-นามสกุล: ', { bold: true, size: 18 }),
                tr(`${record.deceasedTitle || ''} ${record.deceasedName || '-'}`.trim(), {
                  size: 18,
                }),
                tr('     อายุ: ', { bold: true, size: 18 }),
                tr(`${record.deceasedAge ?? '-'} ปี`, { size: 18 }),
                tr('     วันที่เสียชีวิต: ', { bold: true, size: 18 }),
                tr(formatThaiDate(record.deceasedDeathDate), { size: 18 }),
              ],
              { after: 25 }
            ),
            para(
              [
                tr('เลขประจำตัวประชาชน: ', { bold: true, size: 18 }),
                tr(formatNationalId(record.deceasedNationalId) || '-', { bold: true, size: 18 }),
                tr('     สาเหตุการเสียชีวิต: ', { bold: true, size: 18 }),
                tr(record.causeOfDeath || '-', { size: 18 }),
              ],
              { after: 25 }
            ),
            para(
              [
                tr('สถานที่เสียชีวิต: ', { bold: true, size: 18 }),
                tr(record.deathPlace || '-', { size: 18 }),
                tr('     ที่อยู่ตามทะเบียนบ้าน: ', { bold: true, size: 18 }),
                tr(record.deceasedAddress || '-', { size: 18 }),
              ],
              { after: 0 }
            ),
          ]),
          para([tr('', { size: 8 })], { after: 60 }),

          // Section 2
          buildBoxedSection(contentW, '2. ข้อมูลผู้ยื่นคำร้อง (ญาติ / ผู้จัดการศพ):', [
            para(
              [
                tr('ชื่อ-สกุล ผู้ยื่นคำร้อง: ', { bold: true, size: 18 }),
                tr(`${record.applicantTitle || ''} ${record.applicantName || '-'}`.trim(), {
                  size: 18,
                }),
                tr('     ความสัมพันธ์: ', { bold: true, size: 18 }),
                tr(record.applicantRelation || '-', { size: 18 }),
                tr('     โทรศัพท์: ', { bold: true, size: 18 }),
                tr(formatPhone(record.applicantPhone) || '-', { size: 18 }),
              ],
              { after: 25 }
            ),
            para(
              [
                tr('เลขประจำตัวประชาชน: ', { bold: true, size: 18 }),
                tr(formatNationalId(record.applicantNationalId) || '-', { bold: true, size: 18 }),
                tr('  •  ', { size: 18 }),
                tr('ที่อยู่ปัจจุบัน: ', { bold: true, size: 18 }),
                tr(record.applicantAddress || '-', { size: 18 }),
              ],
              { after: 25 }
            ),
            para(
              [
                tr('เหตุผลความจำเป็น/สภาพความยากไร้: ', { bold: true, size: 18 }),
                tr(record.applicantPovertyReason || '-', { size: 18 }),
              ],
              { after: 0 }
            ),
          ]),
          para([tr('', { size: 8 })], { after: 60 }),

          // Section 3
          buildBoxedSection(
            contentW,
            '3. ข้อมูลพิธีฌาปนกิจ และรายการที่มูลนิธิร่วมกุศลสมุทรปราการ ให้การอนุเคราะห์:',
            [
              para(
                [
                  tr('วัดที่จัดพิธีฌาปนกิจ: ', { bold: true, size: 18 }),
                  tr(record.templeName || '-', { bold: true, underline: true, size: 18 }),
                  tr('     กำหนดการวันฌาปนกิจ (เผาศพ): ', { bold: true, size: 18 }),
                  tr(
                    `${formatThaiDate(record.cremationDate)} (เวลา ${record.cremationTime || '16:00'} น.)`,
                    { bold: true, size: 18 }
                  ),
                ],
                { after: 45 }
              ),
            ],
            {
              fill: 'FFFBEB',
              border: SOLID_THICK,
              rightTag: statusText,
              rightTagColor: record.status === 'rejected' ? 'B91C1C' : '047857',
            }
          ),
          // Embedded cash amount row + items grid directly attached
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: [cashBoxLeft, cashBoxRight],
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: cashBoxLeft, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'FFFFFF', color: 'auto' },
                    borders: {
                      top: NO_BORDER,
                      bottom: SOLID_DARK,
                      left: SOLID_THICK,
                      right: NO_BORDER,
                    },
                    margins: { top: 65, bottom: 65, left: 110, right: 60 },
                    children: [
                      para(
                        [tr('1. เงินสดอนุเคราะห์ค่าจัดพิธีฌาปนกิจศพ:', { bold: true, size: 19 })],
                        { after: 15 }
                      ),
                      para(
                        [
                          tr('(จำนวนเงินอนุเคราะห์ที่เจ้าหน้าที่และมูลนิธิฯ พิจารณาอนุมัติ)', {
                            size: 15,
                            color: '64748B',
                          }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                  new TableCell({
                    width: { size: cashBoxRight, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'FFFFFF', color: 'auto' },
                    borders: {
                      top: NO_BORDER,
                      bottom: SOLID_DARK,
                      left: NO_BORDER,
                      right: SOLID_THICK,
                    },
                    margins: { top: 65, bottom: 65, left: 60, right: 110 },
                    verticalAlign: VerticalAlign.CENTER,
                    children: [
                      para(
                        [
                          tr(`${formatCurrency(record.assistanceAmount)} บาท`, {
                            bold: true,
                            size: 23,
                          }),
                        ],
                        { align: AlignmentType.RIGHT, after: 12 }
                      ),
                      para(
                        [
                          tr('(จ่ายเป็นเงินสดเพื่อบรรเทาภาระค่าใช้จ่ายในการจัดพิธีศพ)', {
                            size: 14,
                            color: '475569',
                          }),
                        ],
                        { align: AlignmentType.RIGHT, after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: cashBoxLeft, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'FFFBEB', color: 'auto' },
                    borders: {
                      top: SOLID_DARK,
                      bottom: SOLID_THICK,
                      left: SOLID_THICK,
                      right: NO_BORDER,
                    },
                    margins: { top: 50, bottom: 55, left: 100, right: 60 },
                    children: [
                      para(
                        [
                          tr('2. หีบศพ (โลงศพ) ฟรี: ', { size: 17 }),
                          tr(
                            record.coffinProvided ? '✓ มูลนิธิฯ อนุเคราะห์หีบศพ' : 'ไม่รับ',
                            { bold: true, size: 17 }
                          ),
                        ],
                        { after: 20 }
                      ),
                      para(
                        [
                          tr('4. ผ้าขาวห่อศพ: ', { size: 17 }),
                          tr(record.shroudClothProvided ? '✓ มี' : 'ไม่มี', {
                            bold: true,
                            size: 17,
                          }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                  new TableCell({
                    width: { size: cashBoxRight, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'FFFBEB', color: 'auto' },
                    borders: {
                      top: SOLID_DARK,
                      bottom: SOLID_THICK,
                      left: NO_BORDER,
                      right: SOLID_THICK,
                    },
                    margins: { top: 50, bottom: 55, left: 60, right: 100 },
                    children: [
                      para(
                        [
                          tr('3. ยานพาหนะรับ-ส่งร่าง: ', { size: 17 }),
                          tr(
                            record.transportProvided
                              ? '✓ บริการรถรับ-ส่งของมูลนิธิฯ'
                              : 'ไม่รับ',
                            { bold: true, size: 17 }
                          ),
                        ],
                        { after: 20 }
                      ),
                      para(
                        [
                          tr('5. สิ่งของอื่นๆ เพิ่มเติม: ', { size: 17 }),
                          tr(record.otherItems || '-', { size: 17 }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
            ],
          }),
          para([tr('', { size: 8 })], { after: 65 }),

          // Section 4: 7-item document checklist
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: [halfW, contentW - halfW],
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    columnSpan: 2,
                    width: { size: contentW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: SOLID_DARK,
                      bottom: SOLID_LIGHT,
                      left: SOLID_DARK,
                      right: SOLID_DARK,
                    },
                    margins: { top: 50, bottom: 40, left: 100, right: 100 },
                    children: [
                      para(
                        [
                          tr(
                            '4. บันทึกการตรวจสอบเอกสารหลักฐานสำคัญครบ 7 รายการ (ตามระเบียบมูลนิธิฯ)',
                            { bold: true, size: 18 }
                          ),
                          tr(`     แนบแล้ว ${record.documents?.length || 0} / 7 รายการ`, {
                            bold: true,
                            size: 16,
                            color: '475569',
                          }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
              ...docChecklistRows,
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    columnSpan: 2,
                    width: { size: contentW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: NO_BORDER,
                      bottom: SOLID_DARK,
                      left: SOLID_DARK,
                      right: SOLID_DARK,
                    },
                    margins: { top: 0, bottom: 30, left: 0, right: 0 },
                    children: [para([tr('', { size: 4 })], { after: 0 })],
                  }),
                ],
              }),
            ],
          }),
          para([tr('', { size: 10 })], { after: 140 }),

          // Signatures (4 columns)
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: sigWidths,
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  makeSigCell(
                    sigWidths[0],
                    `${record.applicantTitle || ''}${record.applicantName || ''}`,
                    'ผู้ยื่นคำร้องขอรับการอนุเคราะห์'
                  ),
                  makeSigCell(
                    sigWidths[1],
                    record.officerName || 'นายกริชพิพัฒน์ สลับทอง',
                    record.officerPosition || 'เจ้าหน้าที่รับคำร้อง'
                  ),
                  makeSigCell(
                    sigWidths[2],
                    record.approverName || 'นางสาวศาตพร ภูมิโคกรักษ์',
                    record.approverPosition || 'ผู้จัดการมูลนิธิฯ (ผู้อนุมัติ)'
                  ),
                  makeSigCell(
                    sigWidths[3],
                    'นายไพวงศ์ ชำนินาวากุล',
                    'ประธานมูลนิธิร่วมกุศลสมุทรปราการ',
                    'ประธานโครงการ/ผู้อนุมัติ'
                  ),
                ],
              }),
            ],
          }),
          para(
            [
              tr(
                `มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂) • โครงการสงเคราะห์ฌาปนกิจผู้ยากไร้และช่วยอนุเคราะห์เผาศพ • ${makeFooterStamp()}`,
                { size: 14, color: '64748B' }
              ),
            ],
            { align: AlignmentType.CENTER, before: 90, after: 0 }
          ),
        ],
      },
    ],
  });

  return Packer.pack(doc, 'uint8array');
}

export async function exportFuneralToWord(record: FuneralAssistanceRecord) {
  try {
    const bytes = await buildFuneralWordBytes(record);
    return verifyAndDownloadDocx(
      bytes,
      `Funeral_${record.code || 'form'}_${record.deceasedName || ''}.docx`
    );
  } catch (err) {
    console.error('Export funeral Word error:', err);
    return { ok: false, error: 'เกิดข้อผิดพลาดในการสร้างไฟล์ Word แบบฟอร์ม ฌศ.01' };
  }
}

// ============================================================================
// 2. แบบฟอร์ม บจ.01 — ใบสำคัญการส่งมอบสิ่งของบริจาคสงเคราะห์ (A4 Portrait, 1 page)
// ============================================================================
export async function buildDonationWordBytes(
  record: DonationDistributionRecord
): Promise<Uint8Array> {
  const isIndividual = record.recipientType === 'individual';
  const marginTbMm = 10;
  const marginLrMm = 12;
  const contentW = A4_SHORT_TWIP - convertMillimetersToTwip(marginLrMm) * 2;
  const logo = await loadImage(LOGO_URL, 48, 48, 'png');

  const colRatios = [8, 42, 13, 13, 24];
  const colW = calcColumnWidths(contentW, colRatios);

  const itemRows: Array<{
    no: number;
    name: string;
    qty: string;
    unit: string;
    note: string;
  }> = [
    {
      no: 1,
      name: 'น้ำดื่มสะอาด (มูลนิธิร่วมกุศลสมุทรปราการ)',
      qty: record.waterPacks ? record.waterPacks.toLocaleString() : '-',
      unit: record.waterUnit || 'แพ็ค',
      note: record.waterPacks > 0 ? 'บรรจุน้ำดื่มบรรจุขวดมาตรฐาน' : 'ไม่ได้รับในรอบนี้',
    },
    {
      no: 2,
      name: 'อาหารแห้ง (ปลากระป๋อง, บะหมี่กึ่งสำเร็จรูป, เครื่องปรุง ฯลฯ)',
      qty: record.dryFoodCount ? record.dryFoodCount.toLocaleString() : '-',
      unit: record.dryFoodUnit || 'ชุด',
      note: record.dryFoodCount > 0 ? 'ชุดถุงยังชีพ / กล่องอาหารแห้งยังชีพ' : 'ไม่ได้รับในรอบนี้',
    },
    {
      no: 3,
      name: 'ข้าวสาร (ข้าวขาวคัดพิเศษ ถุงละ 5 กิโลกรัม)',
      qty: record.riceBags ? record.riceBags.toLocaleString() : '-',
      unit: 'ถุง (5 กก.)',
      note:
        record.riceBags > 0
          ? `รวมน้ำหนัก ${(record.riceBags * 5).toLocaleString()} กก.`
          : 'ไม่ได้รับในรอบนี้',
    },
    {
      no: 4,
      name: 'แพมเพิส / ผ้าอ้อมผู้ใหญ่หรือผ้าอ้อมเด็ก',
      qty: record.diaperPacks ? record.diaperPacks.toLocaleString() : '-',
      unit: 'แพ็ค/ห่อ',
      note:
        record.diaperPacks > 0
          ? `ขนาด: ${record.diaperSize || 'คละไซส์'}`
          : 'ไม่ได้รับในรอบนี้',
    },
  ];

  if (record.otherItems && record.otherItems.length > 0) {
    record.otherItems.forEach((item, idx) => {
      itemRows.push({
        no: 5 + idx,
        name: item.name,
        qty: item.quantity.toLocaleString(),
        unit: item.unit,
        note: 'สิ่งของช่วยเหลือเพิ่มเติม',
      });
    });
  }

  const recipientParas: Paragraph[] = isIndividual
    ? [
        para(
          [
            tr('ชื่อ-นามสกุล ผู้รับมอบ: ', { bold: true, size: 18 }),
            tr(`${record.individualTitle || ''} ${record.individualName || '-'}`.trim(), {
              bold: true,
              size: 18,
            }),
            tr('     เลขประจำตัวประชาชน: ', { bold: true, size: 18 }),
            tr(formatNationalId(record.individualNationalId || '') || '-', {
              bold: true,
              size: 18,
            }),
          ],
          { after: 25 }
        ),
        para(
          [
            tr('ที่อยู่ / ชุมชน: ', { bold: true, size: 18 }),
            tr(record.individualAddress || '-', { size: 18 }),
            tr('     เบอร์โทรศัพท์ติดต่อ: ', { bold: true, size: 18 }),
            tr(formatPhone(record.individualPhone || '') || '-', { size: 18 }),
          ],
          { after: 25 }
        ),
        para(
          [
            tr('เหตุผลความจำเป็น / สภาพปัญหา: ', { bold: true, size: 18 }),
            tr(
              record.individualNeedReason ||
                'ครอบครัวมีฐานะยากจน รายได้ไม่เพียงพอต่อการดำรงชีพ',
              { size: 18 }
            ),
          ],
          { after: 0 }
        ),
      ]
    : [
        para(
          [
            tr('ชื่อหน่วยงานราชการ / องค์กร: ', { bold: true, size: 18 }),
            tr(record.agencyName || '-', { bold: true, size: 18 }),
            tr('     ประเภทหน่วยงาน: ', { bold: true, size: 18 }),
            tr(record.agencyType || '-', { size: 18 }),
          ],
          { after: 25 }
        ),
        para(
          [
            tr('ชื่อผู้แทน / ผู้รับมอบ: ', { bold: true, size: 18 }),
            tr(
              `${record.agencyContactPerson || '-'}${
                record.agencyContactPosition ? ` (ตำแหน่ง: ${record.agencyContactPosition})` : ''
              }`,
              { bold: true, size: 18 }
            ),
            tr('     เบอร์โทรศัพท์: ', { bold: true, size: 18 }),
            tr(formatPhone(record.agencyPhone || '') || '-', { size: 18 }),
          ],
          { after: 25 }
        ),
        para(
          [
            tr('สถานที่ตั้งหน่วยงาน: ', { bold: true, size: 18 }),
            tr(record.agencyAddress || '-', { size: 18 }),
            tr('     เลขที่หนังสือขอความอนุเคราะห์: ', { bold: true, size: 18 }),
            tr(record.officialLetterNo || '-', { bold: true, size: 18 }),
          ],
          { after: 25 }
        ),
        para(
          [
            tr('วัตถุประสงค์ในการขอรับบริจาค: ', { bold: true, size: 18 }),
            tr(
              record.agencyRequestPurpose ||
                'เพื่อนำไปแจกจ่ายและช่วยเหลือประชาชนในพื้นที่รับผิดชอบ',
              { size: 18 }
            ),
          ],
          { after: 0 }
        ),
      ];

  const sigW = Math.floor(contentW / 3);
  const sigWidths = [sigW, sigW, contentW - sigW * 2];
  const recipientSigName = isIndividual
    ? `${record.individualTitle || ''}${record.individualName || '................................'}`
    : `${record.agencyContactPerson || '................................'}`;

  const makeSigCell = (w: number, name: string, label: string) =>
    new TableCell({
      width: { size: w, type: WidthType.DXA },
      borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
      margins: { top: 140, bottom: 20, left: 30, right: 30 },
      children: [
        para([tr('................................................', { size: 16, color: '94A3B8' })], {
          align: AlignmentType.CENTER,
          after: 25,
        }),
        para([tr(`( ${name} )`, { bold: true, size: 17 })], {
          align: AlignmentType.CENTER,
          after: 12,
        }),
        para([tr(label, { size: 16, color: '475569' })], {
          align: AlignmentType.CENTER,
          after: 12,
        }),
        para([tr('วันที่ ........./........./............', { size: 15, color: '94A3B8' })], {
          align: AlignmentType.CENTER,
          after: 0,
        }),
      ],
    });

  const doc = new Document({
    creator: 'BD-Care Medical & Social Care System',
    title: `แบบฟอร์ม บจ.01 - ${record.code}`,
    description: 'ใบสำคัญการส่งมอบสิ่งของบริจาคสงเคราะห์',
    styles: {
      default: { document: { run: { font: FONT_FAMILY, size: 18, color: '0F172A' } } },
    },
    sections: [
      {
        properties: buildPageProps('portrait', marginTbMm, marginLrMm),
        children: [
          buildOfficialFoundationHeader(
            contentW,
            logo,
            'โครงการสงเคราะห์ผู้ยากไร้และสาธารณประโยชน์ • งานสังคมสงเคราะห์และบรรเทาสาธารณภัย',
            `แบบฟอร์ม บจ.01  |  ${record.code || '-'}`,
            [`วันที่: ${formatThaiDate(record.distributionDate)}`],
            { showAddress: true, badgeBg: 'F8FAFC' }
          ),
          para(
            [
              tr('ใบสำคัญการส่งมอบสิ่งของบริจาคสงเคราะห์', {
                bold: true,
                underline: true,
                size: 24,
              }),
            ],
            { align: AlignmentType.CENTER, before: 95, after: 20 }
          ),
          para(
            [
              tr(
                isIndividual
                  ? 'สำหรับประชาชนทั่วไป / ผู้ยากไร้ / ผู้ประสบปัญหาทางสังคม'
                  : 'สำหรับหน่วยงานราชการ / องค์กรสาธารณประโยชน์',
                { size: 17, color: '475569' }
              ),
            ],
            { align: AlignmentType.CENTER, after: 95 }
          ),

          // Section 1: Recipient
          buildBoxedSection(
            contentW,
            `1. ข้อมูลผู้รับมอบสิ่งของบริจาค (${isIndividual ? 'ประชาชนทั่วไป' : 'หน่วยงานราชการ'}):`,
            recipientParas,
            {
              rightTag: isIndividual
                ? record.individualCategory || 'ประชาชนทั่วไป'
                : record.agencyType || 'ส่วนราชการ',
              rightTagColor: '334155',
            }
          ),
          para([tr('', { size: 8 })], { after: 70 }),

          // Section 2: Items Table
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: colW,
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    columnSpan: 5,
                    width: { size: contentW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: '0F172A', color: 'auto' },
                    borders: {
                      top: SOLID_DARK,
                      bottom: SOLID_DARK,
                      left: SOLID_DARK,
                      right: SOLID_DARK,
                    },
                    margins: { top: 55, bottom: 55, left: 100, right: 100 },
                    children: [
                      para(
                        [
                          tr('2. รายการสิ่งของที่มูลนิธิร่วมกุศลสมุทรปราการ ให้การบริจาค / ส่งมอบ', {
                            bold: true,
                            size: 18,
                            color: 'FFFFFF',
                          }),
                          tr(
                            `     [สถานะ: ${
                              record.status === 'completed'
                                ? 'ส่งมอบเสร็จสิ้น'
                                : record.status === 'cancelled'
                                ? 'ยกเลิก'
                                : 'รอส่งมอบ'
                            }]`,
                            { size: 16, color: 'E2E8F0' }
                          ),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
              new TableRow({
                tableHeader: true,
                cantSplit: true,
                children: [
                  'ลำดับ',
                  'รายการสิ่งของบริจาค',
                  'จำนวน',
                  'หน่วยนับ',
                  'หมายเหตุ / รายละเอียด',
                ].map((label, idx) =>
                  new TableCell({
                    width: { size: colW[idx], type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' },
                    borders: {
                      top: SOLID_DARK,
                      bottom: SOLID_DARK,
                      left: idx === 0 ? SOLID_DARK : SOLID_LIGHT,
                      right: idx === 4 ? SOLID_DARK : SOLID_LIGHT,
                    },
                    margins: { top: 50, bottom: 50, left: 70, right: 70 },
                    verticalAlign: VerticalAlign.CENTER,
                    children: [
                      para([tr(label, { bold: true, size: 17, color: '1E293B' })], {
                        align:
                          idx === 0 || idx === 2 || idx === 3
                            ? AlignmentType.CENTER
                            : AlignmentType.LEFT,
                        after: 0,
                      }),
                    ],
                  })
                ),
              }),
              ...itemRows.map((row) =>
                new TableRow({
                  cantSplit: true,
                  children: [
                    new TableCell({
                      width: { size: colW[0], type: WidthType.DXA },
                      borders: {
                        top: SOLID_LIGHT,
                        bottom: SOLID_DARK,
                        left: SOLID_DARK,
                        right: SOLID_LIGHT,
                      },
                      margins: { top: 50, bottom: 50, left: 50, right: 50 },
                      verticalAlign: VerticalAlign.CENTER,
                      children: [
                        para([tr(String(row.no), { bold: true, size: 17 })], {
                          align: AlignmentType.CENTER,
                          after: 0,
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: colW[1], type: WidthType.DXA },
                      borders: {
                        top: SOLID_LIGHT,
                        bottom: SOLID_DARK,
                        left: SOLID_LIGHT,
                        right: SOLID_LIGHT,
                      },
                      margins: { top: 50, bottom: 50, left: 80, right: 70 },
                      verticalAlign: VerticalAlign.CENTER,
                      children: [para([tr(row.name, { bold: true, size: 17 })], { after: 0 })],
                    }),
                    new TableCell({
                      width: { size: colW[2], type: WidthType.DXA },
                      borders: {
                        top: SOLID_LIGHT,
                        bottom: SOLID_DARK,
                        left: SOLID_LIGHT,
                        right: SOLID_LIGHT,
                      },
                      margins: { top: 50, bottom: 50, left: 50, right: 50 },
                      verticalAlign: VerticalAlign.CENTER,
                      children: [
                        para([tr(row.qty, { bold: true, size: 18, color: '1E3A8A' })], {
                          align: AlignmentType.CENTER,
                          after: 0,
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: colW[3], type: WidthType.DXA },
                      borders: {
                        top: SOLID_LIGHT,
                        bottom: SOLID_DARK,
                        left: SOLID_LIGHT,
                        right: SOLID_LIGHT,
                      },
                      margins: { top: 50, bottom: 50, left: 50, right: 50 },
                      verticalAlign: VerticalAlign.CENTER,
                      children: [
                        para([tr(row.unit, { size: 17, color: '334155' })], {
                          align: AlignmentType.CENTER,
                          after: 0,
                        }),
                      ],
                    }),
                    new TableCell({
                      width: { size: colW[4], type: WidthType.DXA },
                      borders: {
                        top: SOLID_LIGHT,
                        bottom: SOLID_DARK,
                        left: SOLID_LIGHT,
                        right: SOLID_DARK,
                      },
                      margins: { top: 50, bottom: 50, left: 70, right: 70 },
                      verticalAlign: VerticalAlign.CENTER,
                      children: [
                        para([tr(row.note, { size: 16, color: '475569' })], { after: 0 }),
                      ],
                    }),
                  ],
                })
              ),
            ],
          }),
          para([tr('', { size: 8 })], { after: 60 }),

          // Section 3: Handover
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: [Math.floor(contentW / 2), contentW - Math.floor(contentW / 2)],
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: Math.floor(contentW / 2), type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: SOLID_DARK,
                      bottom: record.notes ? NO_BORDER : SOLID_DARK,
                      left: SOLID_DARK,
                      right: NO_BORDER,
                    },
                    margins: { top: 55, bottom: 55, left: 100, right: 60 },
                    children: [
                      para(
                        [
                          tr('สถานที่ส่งมอบ: ', { bold: true, size: 18 }),
                          tr(record.handoverPlace || 'มูลนิธิร่วมกุศลสมุทรปราการ', {
                            bold: true,
                            size: 18,
                          }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                  new TableCell({
                    width: { size: contentW - Math.floor(contentW / 2), type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: SOLID_DARK,
                      bottom: record.notes ? NO_BORDER : SOLID_DARK,
                      left: NO_BORDER,
                      right: SOLID_DARK,
                    },
                    margins: { top: 55, bottom: 55, left: 60, right: 100 },
                    children: [
                      para(
                        [
                          tr('วิธีการส่งมอบ: ', { bold: true, size: 18 }),
                          tr(record.deliveryMethod || 'รับเองที่มูลนิธิฯ', {
                            bold: true,
                            size: 18,
                          }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
              ...(record.notes
                ? [
                    new TableRow({
                      cantSplit: true,
                      children: [
                        new TableCell({
                          columnSpan: 2,
                          width: { size: contentW, type: WidthType.DXA },
                          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                          borders: {
                            top: NO_BORDER,
                            bottom: SOLID_DARK,
                            left: SOLID_DARK,
                            right: SOLID_DARK,
                          },
                          margins: { top: 10, bottom: 55, left: 100, right: 100 },
                          children: [
                            para(
                              [
                                tr('หมายเหตุเพิ่มเติม: ', { bold: true, size: 17 }),
                                tr(record.notes, { size: 17, color: '334155' }),
                              ],
                              { after: 0 }
                            ),
                          ],
                        }),
                      ],
                    }),
                  ]
                : []),
            ],
          }),
          para([tr('', { size: 10 })], { after: 180 }),

          // Certification + Signatures
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: sigWidths,
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    columnSpan: 3,
                    width: { size: contentW, type: WidthType.DXA },
                    borders: {
                      top: SOLID_THICK,
                      bottom: NO_BORDER,
                      left: NO_BORDER,
                      right: NO_BORDER,
                    },
                    margins: { top: 80, bottom: 40, left: 40, right: 40 },
                    children: [
                      para(
                        [
                          tr(
                            'ข้าพเจ้าขอรับรองว่าได้รับมอบสิ่งของบริจาคตามรายการข้างต้นจาก มูลนิธิร่วมกุศลสมุทรปราการ ไว้เรียบร้อยครบถ้วนถูกต้องแล้ว',
                            { size: 16, color: '334155' }
                          ),
                        ],
                        { align: AlignmentType.CENTER, after: 15 }
                      ),
                      para(
                        [
                          tr(
                            'เพื่อนำไปใช้ประโยชน์ตามวัตถุประสงค์ในการสงเคราะห์ผู้ยากไร้และภารกิจสาธารณประโยชน์อย่างแท้จริง',
                            { size: 16, color: '334155' }
                          ),
                        ],
                        { align: AlignmentType.CENTER, after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
              new TableRow({
                cantSplit: true,
                children: [
                  makeSigCell(sigWidths[0], recipientSigName, 'ผู้รับมอบสิ่งของบริจาค'),
                  makeSigCell(
                    sigWidths[1],
                    'นายกริชพิพัฒน์  สลับทอง',
                    'เจ้าหน้าที่ฝ่ายสังคมสงเคราะห์ (ผู้ส่งมอบ)'
                  ),
                  makeSigCell(
                    sigWidths[2],
                    'นางสาวศาตพร ภูมิโคกรักษ์',
                    'ผู้จัดการมูลนิธิร่วมกุศลสมุทรปราการ (ผู้อนุมัติ)'
                  ),
                ],
              }),
            ],
          }),
          para(
            [
              tr(
                `เอกสารทางการ มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂) • แบบฟอร์ม บจ.01 ขนาดมาตรฐาน A4 • ${makeFooterStamp()}`,
                { size: 14, color: '64748B' }
              ),
            ],
            { align: AlignmentType.CENTER, before: 90, after: 0 }
          ),
        ],
      },
    ],
  });

  return Packer.pack(doc, 'uint8array');
}

export async function exportDonationToWord(record: DonationDistributionRecord) {
  try {
    const bytes = await buildDonationWordBytes(record);
    const label =
      record.recipientType === 'individual'
        ? `${record.individualTitle || ''}${record.individualName || ''}`.trim()
        : (record.agencyName || '').trim();
    return verifyAndDownloadDocx(bytes, `Donation_${record.code || 'form'}_${label}.docx`);
  } catch (err) {
    console.error('Export donation Word error:', err);
    return { ok: false, error: 'เกิดข้อผิดพลาดในการสร้างไฟล์ Word แบบฟอร์ม บจ.01' };
  }
}

// ============================================================================
// 3. แบบ สค.04-QR — ป้ายพิกัด QR Code แผนที่ประจำบ้านผู้ป่วย (A4 Portrait, 1 page)
// ============================================================================
export async function buildHouseQrLabelWordBytes(
  patient: PatientRecord
): Promise<Uint8Array> {
  const marginTbMm = 12;
  const marginLrMm = 13;
  const contentW = A4_SHORT_TWIP - convertMillimetersToTwip(marginLrMm) * 2;

  const [logo, qrImg] = await Promise.all([
    loadImage(LOGO_URL, 56, 56, 'png'),
    loadImage(patient.qrCodeDataUrl, 175, 175, 'png'),
  ]);

  const mobilityText =
    patient.mobilityLevel === 'bedridden'
      ? 'ติดเตียง 100%'
      : patient.mobilityLevel === 'semi_bedridden'
      ? 'กึ่งติดเตียง'
      : 'พอเดินได้';

  const qrColW = Math.round(contentW * 0.42);
  const infoColW = contentW - qrColW;
  const thirdW = Math.floor(contentW / 3);
  const addr = patient.currentAddress;
  const addressStr = `เลขที่ ${addr?.houseNo || '-'}${addr?.buildingVillage ? ` (${addr.buildingVillage})` : ''}${addr?.soi ? ` ซ.${addr.soi}` : ''}${addr?.road ? ` ถ.${addr.road}` : ''} ต.${addr?.subdistrict || '-'} อ.${addr?.district || '-'} จ.${addr?.province || '-'}`;

  const doc = new Document({
    creator: 'BD-Care Medical & Social Care System',
    title: `ป้ายพิกัด QR - ${patient.code} ${patient.fullName}`,
    description: 'ป้ายพิกัดนำทาง GPS ประจำบ้านผู้ป่วย (แบบ สค.04-QR)',
    styles: {
      default: { document: { run: { font: FONT_FAMILY, size: 19, color: '0F172A' } } },
    },
    sections: [
      {
        properties: buildPageProps('portrait', marginTbMm, marginLrMm),
        children: [
          buildOfficialFoundationHeader(
            contentW,
            logo,
            'โครงการใจถึงใจช่วยผู้ป่วยติดเตียงและยากไร้ • ป้ายพิกัดนำทาง GPS ประจำบ้านผู้ป่วย (แบบ สค.04-QR)',
            `รหัสผู้ป่วย: ${patient.code || '-'}`,
            [],
            {
              showAddress: false,
              borderColor: 'blue',
              badgeBg: 'EFF6FF',
              badgeTextColor: '1E3A8A',
              subTitleColor: '1E3A8A',
              logoScale: 1.05,
            }
          ),
          para([tr('', { size: 10 })], { after: 120 }),

          // Main QR Label Card
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: [qrColW, infoColW],
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: qrColW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'EFF6FF', color: 'auto' },
                    borders: {
                      top: SOLID_BLUE_THICK,
                      bottom: SOLID_BLUE_THICK,
                      left: SOLID_BLUE_THICK,
                      right: SOLID_BLUE_LIGHT,
                    },
                    margins: { top: 220, bottom: 220, left: 160, right: 160 },
                    verticalAlign: VerticalAlign.CENTER,
                    children: [
                      ...(qrImg
                        ? [
                            para(
                              [
                                new ImageRun({
                                  type: qrImg.type,
                                  data: qrImg.data,
                                  transformation: { width: qrImg.width, height: qrImg.height },
                                }),
                              ],
                              { align: AlignmentType.CENTER, after: 90 }
                            ),
                          ]
                        : [
                            para([tr('[ไม่มี QR Code พิกัด]', { size: 18, color: '94A3B8' })], {
                              align: AlignmentType.CENTER,
                              before: 420,
                              after: 420,
                            }),
                          ]),
                      para(
                        [
                          tr('สแกนเพื่อเปิด Google Maps นำทาง', {
                            bold: true,
                            size: 18,
                            color: '1E3A8A',
                          }),
                        ],
                        { align: AlignmentType.CENTER, after: 0 }
                      ),
                    ],
                  }),
                  new TableCell({
                    width: { size: infoColW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: SOLID_BLUE_THICK,
                      bottom: SOLID_BLUE_THICK,
                      left: SOLID_BLUE_LIGHT,
                      right: SOLID_BLUE_THICK,
                    },
                    margins: { top: 200, bottom: 200, left: 180, right: 180 },
                    verticalAlign: VerticalAlign.CENTER,
                    children: [
                      para([tr('ชื่อผู้ป่วยในโครงการ:', { size: 17, color: '64748B' })], {
                        after: 20,
                      }),
                      para(
                        [
                          tr(`${patient.title || ''} ${patient.fullName || '-'}`.trim(), {
                            bold: true,
                            size: 32,
                            color: '0F172A',
                          }),
                        ],
                        { after: 55, line: 280 }
                      ),
                      para(
                        [
                          tr(`  ${mobilityText}  `, {
                            bold: true,
                            size: 17,
                            color:
                              patient.mobilityLevel === 'bedridden'
                                ? '991B1B'
                                : patient.mobilityLevel === 'semi_bedridden'
                                ? '92400E'
                                : '065F46',
                          }),
                          ...(patient.admissionDate
                            ? [
                                tr(`   รับเข้าโครงการ: ${formatThaiDate(patient.admissionDate)}`, {
                                  size: 17,
                                  color: '475569',
                                }),
                              ]
                            : []),
                        ],
                        { after: 90 }
                      ),
                      para(
                        [
                          tr('ที่อยู่: ', { bold: true, size: 19 }),
                          tr(addressStr, { size: 19 }),
                        ],
                        { after: 75, line: 245 }
                      ),
                      ...(patient.landmarkNote
                        ? [
                            para(
                              [
                                tr('จุดสังเกต/ทางเข้า: ', { bold: true, size: 18, color: '1E3A8A' }),
                                tr(patient.landmarkNote, { size: 18, color: '334155' }),
                              ],
                              { after: 80, line: 235 }
                            ),
                          ]
                        : []),
                      para(
                        [
                          tr('พิกัด GPS: ', { bold: true, size: 18, color: '475569' }),
                          tr(
                            patient.latitude
                              ? `${patient.latitude.toFixed(5)}, ${patient.longitude?.toFixed(5)}`
                              : '-',
                            { bold: true, size: 18 }
                          ),
                        ],
                        { after: 45 }
                      ),
                      para(
                        [
                          tr('ผู้ดูแล/เบอร์โทร: ', { bold: true, size: 18, color: '475569' }),
                          tr(
                            `${patient.caregiverName || '-'}${
                              patient.caregiverPhone
                                ? ` (${formatPhone(patient.caregiverPhone)})`
                                : ''
                            }`,
                            { bold: true, size: 18 }
                          ),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
            ],
          }),
          para([tr('', { size: 10 })], { after: 120 }),

          // Monthly Assistance Summary Box
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: [thirdW, thirdW, contentW - thirdW * 2],
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    columnSpan: 3,
                    width: { size: contentW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: SOLID_LIGHT,
                      bottom: NO_BORDER,
                      left: SOLID_LIGHT,
                      right: SOLID_LIGHT,
                    },
                    margins: { top: 80, bottom: 25, left: 120, right: 120 },
                    children: [
                      para(
                        [
                          tr('รายการสิ่งของที่ได้รับมอบประจำเดือน (โครงการใจถึงใจ):', {
                            bold: true,
                            size: 19,
                          }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: thirdW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: NO_BORDER,
                      bottom: SOLID_LIGHT,
                      left: SOLID_LIGHT,
                      right: NO_BORDER,
                    },
                    margins: { top: 30, bottom: 80, left: 120, right: 60 },
                    children: [
                      para(
                        [
                          tr('• ข้าวสาร 5 กก.: ', { size: 18 }),
                          tr(`${patient.helpRicePacks || 0} ถุง`, { bold: true, size: 18 }),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                  new TableCell({
                    width: { size: thirdW, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: NO_BORDER,
                      bottom: SOLID_LIGHT,
                      left: NO_BORDER,
                      right: NO_BORDER,
                    },
                    margins: { top: 30, bottom: 80, left: 60, right: 60 },
                    children: [
                      para(
                        [
                          tr('• น้ำดื่มสิงห์: ', { size: 18 }),
                          tr(
                            `${patient.helpWaterPacks || 0} แพ็ค (${
                              patient.helpWaterSize === '600ML' ? '600 ML' : '1.5L'
                            })`,
                            { bold: true, size: 18 }
                          ),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                  new TableCell({
                    width: { size: contentW - thirdW * 2, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: NO_BORDER,
                      bottom: SOLID_LIGHT,
                      left: NO_BORDER,
                      right: SOLID_LIGHT,
                    },
                    margins: { top: 30, bottom: 80, left: 60, right: 120 },
                    children: [
                      para(
                        [
                          tr('• ผ้าอ้อม: ', { size: 18 }),
                          tr(
                            patient.helpDiaperSize !== 'NONE'
                              ? `ไซส์ ${patient.helpDiaperSize} (${patient.helpDiaperPacks} ห่อ)`
                              : 'ไม่ได้รับ',
                            { bold: true, size: 18 }
                          ),
                        ],
                        { after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
            ],
          }),
          para([tr('', { size: 12 })], { after: 340 }),

          // Sign-off row
          new Table({
            width: { size: contentW, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: [Math.floor(contentW / 2), contentW - Math.floor(contentW / 2)],
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: Math.floor(contentW / 2), type: WidthType.DXA },
                    borders: {
                      top: SOLID_LIGHT,
                      bottom: SOLID_BLUE_THICK,
                      left: NO_BORDER,
                      right: NO_BORDER,
                    },
                    margins: { top: 140, bottom: 120, left: 60, right: 60 },
                    children: [
                      para(
                        [tr('...................................................', { size: 17, color: '94A3B8' })],
                        { align: AlignmentType.CENTER, after: 25 }
                      ),
                      para([tr('( นายกริชพิพัฒน์  สลับทอง )', { bold: true, size: 18 })], {
                        align: AlignmentType.CENTER,
                        after: 12,
                      }),
                      para(
                        [tr('เจ้าหน้าที่ฝ่ายสังคมสงเคราะห์ (ผู้สำรวจพิกัด)', { size: 16, color: '475569' })],
                        { align: AlignmentType.CENTER, after: 0 }
                      ),
                    ],
                  }),
                  new TableCell({
                    width: { size: contentW - Math.floor(contentW / 2), type: WidthType.DXA },
                    borders: {
                      top: SOLID_LIGHT,
                      bottom: SOLID_BLUE_THICK,
                      left: NO_BORDER,
                      right: NO_BORDER,
                    },
                    margins: { top: 140, bottom: 120, left: 60, right: 60 },
                    children: [
                      para(
                        [tr('...................................................', { size: 17, color: '94A3B8' })],
                        { align: AlignmentType.CENTER, after: 25 }
                      ),
                      para([tr('( นางสาวศาตพร ภูมิโคกรักษ์ )', { bold: true, size: 18 })], {
                        align: AlignmentType.CENTER,
                        after: 12,
                      }),
                      para(
                        [tr('ผู้จัดการมูลนิธิร่วมกุศลสมุทรปราการ (ผู้อนุมัติ)', { size: 16, color: '475569' })],
                        { align: AlignmentType.CENTER, after: 0 }
                      ),
                    ],
                  }),
                ],
              }),
            ],
          }),
          para(
            [
              tr('แจ้งเหตุฉุกเฉิน/กู้ชีพ: 1669', { bold: true, size: 19, color: 'B91C1C' }),
              tr('     สำนักงานมูลนิธิฯ: ', { size: 18, color: '334155' }),
              tr('02 175 8668, 02 175 8789', { bold: true, size: 18 }),
              tr('     •  แบบ สค.04-QR (A4)', { size: 16, color: '64748B' }),
            ],
            { before: 85, after: 20 }
          ),
          para([tr(FOUNDATION_ADDRESS, { size: 15, color: '64748B' })], { after: 0 }),
        ],
      },
    ],
  });

  return Packer.pack(doc, 'uint8array');
}

export async function exportHouseQrLabelToWord(patient: PatientRecord) {
  try {
    const bytes = await buildHouseQrLabelWordBytes(patient);
    return verifyAndDownloadDocx(
      bytes,
      `SK04_QR_${patient.code || 'label'}_${patient.fullName || ''}.docx`
    );
  } catch (err) {
    console.error('Export QR label Word error:', err);
    return { ok: false, error: 'เกิดข้อผิดพลาดในการสร้างไฟล์ Word ป้ายพิกัด QR' };
  }
}

// ============================================================================
// 4. แผนการส่งมอบสิ่งของสงเคราะห์ & บัญชีลงชื่อรับมอบประจำเดือน (Multi-page A4 Portrait)
// ============================================================================
export interface DeliveryPlanWordOptions {
  patients: PatientRecord[];
  selectedDistrict: string;
  currentMonth: string;
  riceBagsOverride?: number | null;
  riceUnitPrice?: number;
}

function paginateDeliveryPatients(patients: PatientRecord[]): PatientRecord[][] {
  if (patients.length === 0) return [[]];
  const estimateRowHeight = (p: PatientRecord): number => {
    let h = 44;
    const addrLen =
      (p.currentAddress?.houseNo || '').length +
      (p.currentAddress?.buildingVillage || '').length +
      (p.currentAddress?.road || '').length +
      (p.currentAddress?.subdistrict || '').length +
      (p.currentAddress?.district || '').length;
    if (addrLen > 68) h += 11;
    if (p.landmarkNote) h += p.landmarkNote.length > 42 ? 20 : 11;
    const supplyLines =
      (p.helpCashEnabled ? 1 : 0) +
      (p.helpDiaperSize && p.helpDiaperSize !== 'NONE' ? 1 : 0) +
      1 +
      (p.helpWaterSize !== 'NONE' && (p.helpWaterPacks || 0) > 0 ? 1 : 0) +
      (p.helpOtherSupplies ? (p.helpOtherSupplies.length > 34 ? 2 : 1) : 0);
    if (supplyLines >= 4) h += (supplyLines - 3) * 10;
    return h;
  };

  const SAFE_SHEET_HEIGHT = 1030;
  const HEADER_SUBHEADER_THEAD = 124;
  const PAGE1_SUMMARY_HEIGHT = 44;
  const SIGNATURE_FOOTER_HEIGHT = 136;
  const NON_LAST_FOOTER_HEIGHT = 32;

  const getNonLastBudget = (idx: number) =>
    SAFE_SHEET_HEIGHT -
    HEADER_SUBHEADER_THEAD -
    (idx === 0 ? PAGE1_SUMMARY_HEIGHT : 0) -
    NON_LAST_FOOTER_HEIGHT;
  const getLastBudget = (idx: number) =>
    SAFE_SHEET_HEIGHT -
    HEADER_SUBHEADER_THEAD -
    (idx === 0 ? PAGE1_SUMMARY_HEIGHT : 0) -
    SIGNATURE_FOOTER_HEIGHT;

  const result: PatientRecord[][] = [];
  let currentRows: PatientRecord[] = [];
  let currentHeight = 0;

  for (const p of patients) {
    const rowH = estimateRowHeight(p);
    const budget = getNonLastBudget(result.length);
    if (currentRows.length > 0 && (currentHeight + rowH > budget || currentRows.length >= 10)) {
      result.push(currentRows);
      currentRows = [p];
      currentHeight = rowH;
    } else {
      currentRows.push(p);
      currentHeight += rowH;
    }
  }

  if (currentRows.length > 0) {
    const lastIdx = result.length;
    const lastBudget = getLastBudget(lastIdx);
    if (currentHeight > lastBudget && currentRows.length > 1) {
      let keptHeight = 0;
      let splitIdx = currentRows.length;
      for (let i = 0; i < currentRows.length; i++) {
        const rowH = estimateRowHeight(currentRows[i]);
        if (i > 0 && (keptHeight + rowH > getNonLastBudget(lastIdx) || keptHeight + rowH > lastBudget)) {
          splitIdx = i;
          break;
        }
        keptHeight += rowH;
      }
      result.push(currentRows.slice(0, splitIdx));
      result.push(currentRows.slice(splitIdx));
    } else {
      result.push(currentRows);
    }
  }
  return result.length > 0 ? result : [[]];
}

export async function buildDeliveryPlanWordBytes({
  patients,
  selectedDistrict,
  currentMonth,
  riceBagsOverride,
  riceUnitPrice = 0,
}: DeliveryPlanWordOptions): Promise<Uint8Array> {
  const marginTbMm = 6;
  const marginLrMm = 9;
  const contentW = A4_SHORT_TWIP - convertMillimetersToTwip(marginLrMm) * 2;
  const logo = await loadImage(LOGO_URL, 40, 40, 'png');

  const districtLabel =
    selectedDistrict === 'all'
      ? 'ทุกอำเภอ ในจังหวัดสมุทรปราการ'
      : `อำเภอ${selectedDistrict} จังหวัดสมุทรปราการ`;

  const totalCash = patients.reduce(
    (s, p) => s + (p.helpCashEnabled ? p.helpCashAmount : 0),
    0
  );
  const totalRice =
    riceBagsOverride !== null && riceBagsOverride !== undefined
      ? riceBagsOverride
      : patients.reduce((s, p) => s + (p.helpRicePacks || 0), 0);

  let size15L = 0;
  let size600ML = 0;
  const diaperCounts: Record<DiaperSize, number> = {
    S: 0,
    M: 0,
    L: 0,
    XL: 0,
    XXL: 0,
    NONE: 0,
  };
  patients.forEach((p) => {
    if (p.helpWaterSize === '600ML') size600ML += p.helpWaterPacks || 0;
    else if (p.helpWaterSize !== 'NONE') size15L += p.helpWaterPacks || 0;
    if (p.helpDiaperSize && p.helpDiaperSize !== 'NONE') {
      diaperCounts[p.helpDiaperSize] += p.helpDiaperPacks || 0;
    }
  });
  const totalWater = size15L + size600ML;
  const totalDiapers =
    diaperCounts.S + diaperCounts.M + diaperCounts.L + diaperCounts.XL + diaperCounts.XXL;

  const pages = paginateDeliveryPatients(patients);
  const totalPages = pages.length;
  const colW = calcColumnWidths(contentW, [5, 22, 35, 24, 14]);
  const sumW = calcColumnWidths(contentW, [1, 1, 1, 1, 1]);
  const footerStamp = makeFooterStamp();

  const sections = pages.map((pagePatients, pageIdx) => {
    const isLastPage = pageIdx === totalPages - 1;
    const startNo = pages.slice(0, pageIdx).reduce((sum, rows) => sum + rows.length, 0);

    const children: Array<Paragraph | Table> = [
      buildOfficialFoundationHeader(
        contentW,
        logo,
        'โครงการใจถึงใจช่วยผู้ป่วยติดเตียงและยากไร้ • แผนการส่งมอบสิ่งของสงเคราะห์ & บัญชีลงลายมือชื่อรับมอบสิ่งของประจำเดือน',
        'เอกสารโครงการใจถึงใจ',
        [`รอบเดือน: ${currentMonth}`, `หน้า ${pageIdx + 1} จาก ${totalPages}`],
        { showAddress: false, logoScale: 0.9 }
      ),
      para([tr('', { size: 4 })], { after: 30 }),
      // Sub-header strip
      new Table({
        width: { size: contentW, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [Math.round(contentW * 0.48), contentW - Math.round(contentW * 0.48)],
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: Math.round(contentW * 0.48), type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                borders: {
                  top: SOLID_LIGHT,
                  bottom: SOLID_LIGHT,
                  left: SOLID_LIGHT,
                  right: NO_BORDER,
                },
                margins: { top: 30, bottom: 30, left: 75, right: 40 },
                children: [
                  para(
                    [
                      tr('สายส่งมอบ: ', { size: 16, color: '334155' }),
                      tr(districtLabel, { bold: true, size: 16 }),
                    ],
                    { after: 0 }
                  ),
                ],
              }),
              new TableCell({
                width: { size: contentW - Math.round(contentW * 0.48), type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                borders: {
                  top: SOLID_LIGHT,
                  bottom: SOLID_LIGHT,
                  left: NO_BORDER,
                  right: SOLID_LIGHT,
                },
                margins: { top: 30, bottom: 30, left: 40, right: 75 },
                children: [
                  para(
                    [
                      tr('เจ้าหน้าที่ผู้จัดทำ/ลงพื้นที่: ', { size: 15, color: '334155' }),
                      tr('นายกริชพิพัฒน์  สลับทอง', { bold: true, size: 15 }),
                      tr(' (เจ้าหน้าที่ฝ่ายสังคมสงเคราะห์)', { size: 14, color: '475569' }),
                    ],
                    { align: AlignmentType.RIGHT, after: 0 }
                  ),
                ],
              }),
            ],
          }),
        ],
      }),
    ];

    if (pageIdx === 0) {
      children.push(para([tr('', { size: 4 })], { after: 30 }));
      const summaryDefs = [
        { label: 'ผู้ป่วยรับมอบ', value: `${patients.length} ราย`, color: '0F172A', sub: '' },
        {
          label: 'เงินสดรวม',
          value: `${formatCurrency(totalCash)} บ.`,
          color: '047857',
          sub: '',
        },
        {
          label: 'ข้าวสาร (5 กก.)',
          value: `${totalRice} ถุง`,
          color: '92400E',
          sub:
            riceUnitPrice > 0
              ? `(@${formatCurrency(riceUnitPrice)} = ${formatCurrency(totalRice * riceUnitPrice)} บ.)`
              : '',
        },
        {
          label: 'น้ำดื่มสิงห์รวม',
          value: `${totalWater} แพ็ค`,
          color: '155E75',
          sub: `(1.5L:${size15L} • 600ML:${size600ML})`,
        },
        {
          label: 'ผ้าอ้อมผู้ใหญ่',
          value: `${totalDiapers} ห่อ`,
          color: '3730A3',
          sub: `(M:${diaperCounts.M} L:${diaperCounts.L} XL:${diaperCounts.XL} XXL:${diaperCounts.XXL})`,
        },
      ];
      children.push(
        new Table({
          width: { size: contentW, type: WidthType.DXA },
          layout: TableLayoutType.FIXED,
          columnWidths: sumW,
          rows: [
            new TableRow({
              cantSplit: true,
              children: summaryDefs.map((s, idx) =>
                new TableCell({
                  width: { size: sumW[idx], type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, fill: 'EFF6FF', color: 'auto' },
                  borders: {
                    top: SOLID_BLUE_LIGHT,
                    bottom: SOLID_BLUE_LIGHT,
                    left: idx === 0 ? SOLID_BLUE_LIGHT : SOLID_BLUE_LIGHT,
                    right: SOLID_BLUE_LIGHT,
                  },
                  margins: { top: 35, bottom: 35, left: 40, right: 40 },
                  verticalAlign: VerticalAlign.CENTER,
                  children: [
                    para([tr(s.label, { size: 14, color: '475569' })], {
                      align: AlignmentType.CENTER,
                      after: 8,
                      line: 185,
                    }),
                    para([tr(s.value, { bold: true, size: 19, color: s.color })], {
                      align: AlignmentType.CENTER,
                      after: s.sub ? 6 : 0,
                      line: 205,
                    }),
                    ...(s.sub
                      ? [
                          para([tr(s.sub, { size: 12, color: '475569' })], {
                            align: AlignmentType.CENTER,
                            after: 0,
                            line: 165,
                          }),
                        ]
                      : []),
                  ],
                })
              ),
            }),
          ],
        })
      );
    }

    children.push(para([tr('', { size: 4 })], { after: 30 }));

    // Dispatch table
    const headerRow = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: [
        'ลำดับ',
        'รหัส / ชื่อผู้ป่วย',
        'ที่อยู่ส่งมอบ & เบอร์ติดต่อ',
        'รายการสิ่งของส่งมอบ',
        'ลายมือชื่อผู้รับมอบ',
      ].map((h, idx) =>
        new TableCell({
          width: { size: colW[idx], type: WidthType.DXA },
          shading: { type: ShadingType.CLEAR, fill: '1E293B', color: 'auto' },
          borders: {
            top: SOLID_DARK,
            bottom: SOLID_DARK,
            left: idx === 0 ? SOLID_DARK : { style: BorderStyle.SINGLE, size: 4, color: '334155' },
            right: idx === 4 ? SOLID_DARK : { style: BorderStyle.SINGLE, size: 4, color: '334155' },
          },
          margins: { top: 45, bottom: 45, left: 55, right: 55 },
          verticalAlign: VerticalAlign.CENTER,
          children: [
            para([tr(h, { bold: true, size: 15, color: 'FFFFFF' })], {
              align: idx === 0 || idx === 4 ? AlignmentType.CENTER : AlignmentType.LEFT,
              after: 0,
              line: 195,
            }),
          ],
        })
      ),
    });

    const bodyRows: TableRow[] =
      pagePatients.length === 0
        ? [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  columnSpan: 5,
                  width: { size: contentW, type: WidthType.DXA },
                  borders: {
                    top: SOLID_LIGHT,
                    bottom: SOLID_DARK,
                    left: SOLID_DARK,
                    right: SOLID_DARK,
                  },
                  margins: { top: 200, bottom: 200, left: 100, right: 100 },
                  children: [
                    para(
                      [tr('ไม่มีรายการผู้ป่วยที่จะส่งมอบในสายนี้', { italics: true, size: 17, color: '94A3B8' })],
                      { align: AlignmentType.CENTER, after: 0 }
                    ),
                  ],
                }),
              ],
            }),
          ]
        : pagePatients.map((pt, rIdx) => {
            const globalIdx = startNo + rIdx + 1;
            const mobilityText =
              pt.mobilityLevel === 'bedridden'
                ? 'ติดเตียง 100%'
                : pt.mobilityLevel === 'semi_bedridden'
                ? 'กึ่งติดเตียง'
                : 'พอเดินได้';
            const addr = `เลขที่ ${pt.currentAddress?.houseNo || '-'}${pt.currentAddress?.buildingVillage ? ` ${pt.currentAddress.buildingVillage}` : ''}${pt.currentAddress?.road ? ` ถ.${pt.currentAddress.road}` : ''} ต.${pt.currentAddress?.subdistrict || '-'} อ.${pt.currentAddress?.district || '-'}`;

            const supplyLines: Paragraph[] = [];
            if (pt.helpCashEnabled) {
              supplyLines.push(
                para(
                  [
                    tr(`[✓] เงินสด: ${formatCurrency(pt.helpCashAmount)} บ.`, {
                      bold: true,
                      size: 14,
                      color: '065F46',
                    }),
                  ],
                  { after: 6, line: 175 }
                )
              );
            }
            if (pt.helpDiaperSize && pt.helpDiaperSize !== 'NONE') {
              supplyLines.push(
                para(
                  [
                    tr(`[✓] ผ้าอ้อม: ไซส์ ${pt.helpDiaperSize} (${pt.helpDiaperPacks} ห่อ)`, {
                      bold: true,
                      size: 14,
                      color: '1E3A8A',
                    }),
                  ],
                  { after: 6, line: 175 }
                )
              );
            }
            supplyLines.push(
              para([tr(`[✓] ข้าวสาร 5 กก. (${pt.helpRicePacks} ถุง)`, { size: 14 })], {
                after: 6,
                line: 175,
              })
            );
            if (pt.helpWaterSize !== 'NONE' && (pt.helpWaterPacks || 0) > 0) {
              supplyLines.push(
                para(
                  [
                    tr(
                      `[✓] น้ำสิงห์ ${pt.helpWaterSize === '600ML' ? '600ML(12ขวด)' : '1.5L(6ขวด)'} (${pt.helpWaterPacks} แพ็ค)`,
                      { size: 14 }
                    ),
                  ],
                  { after: pt.helpOtherSupplies ? 6 : 0, line: 175 }
                )
              );
            }
            if (pt.helpOtherSupplies) {
              supplyLines.push(
                para([tr(`[✓] อื่นๆ: ${pt.helpOtherSupplies}`, { size: 13, color: '475569' })], {
                  after: 0,
                  line: 170,
                })
              );
            }

            return new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: colW[0], type: WidthType.DXA },
                  borders: {
                    top: SOLID_LIGHT,
                    bottom: SOLID_LIGHT,
                    left: SOLID_DARK,
                    right: SOLID_LIGHT,
                  },
                  margins: { top: 38, bottom: 38, left: 30, right: 30 },
                  verticalAlign: VerticalAlign.TOP,
                  children: [
                    para([tr(String(globalIdx), { bold: true, size: 15 })], {
                      align: AlignmentType.CENTER,
                      after: 0,
                    }),
                  ],
                }),
                new TableCell({
                  width: { size: colW[1], type: WidthType.DXA },
                  borders: {
                    top: SOLID_LIGHT,
                    bottom: SOLID_LIGHT,
                    left: SOLID_LIGHT,
                    right: SOLID_LIGHT,
                  },
                  margins: { top: 38, bottom: 38, left: 55, right: 50 },
                  verticalAlign: VerticalAlign.TOP,
                  children: [
                    para([tr(pt.fullName || '-', { bold: true, size: 16 })], {
                      after: 8,
                      line: 190,
                    }),
                    para(
                      [
                        tr(pt.code || '-', { bold: true, size: 14, color: '1E40AF' }),
                        tr(` • ${mobilityText}`, { size: 14, color: '334155' }),
                      ],
                      { after: 6, line: 180 }
                    ),
                    para(
                      [
                        tr(
                          `บัตร: ${pt.nationalId ? pt.nationalId.slice(0, 10) + '...' : '-'}`,
                          { size: 13, color: '64748B' }
                        ),
                      ],
                      { after: 0, line: 170 }
                    ),
                  ],
                }),
                new TableCell({
                  width: { size: colW[2], type: WidthType.DXA },
                  borders: {
                    top: SOLID_LIGHT,
                    bottom: SOLID_LIGHT,
                    left: SOLID_LIGHT,
                    right: SOLID_LIGHT,
                  },
                  margins: { top: 38, bottom: 38, left: 55, right: 50 },
                  verticalAlign: VerticalAlign.TOP,
                  children: [
                    para([tr(addr, { size: 14, color: '1E293B' })], {
                      after: 6,
                      line: 178,
                    }),
                    ...(pt.landmarkNote
                      ? [
                          para(
                            [
                              tr(`จุดสังเกต: ${pt.landmarkNote}`, {
                                italics: true,
                                size: 13,
                                color: '78350F',
                              }),
                            ],
                            { after: 6, line: 172 }
                          ),
                        ]
                      : []),
                    para(
                      [
                        tr('ผู้ดูแล: ', { size: 13, color: '334155' }),
                        tr(pt.caregiverName || pt.fullName || '-', { bold: true, size: 13 }),
                        ...(pt.caregiverPhone
                          ? [tr(` (${formatPhone(pt.caregiverPhone)})`, { size: 13, color: '334155' })]
                          : []),
                      ],
                      { after: 0, line: 172 }
                    ),
                  ],
                }),
                new TableCell({
                  width: { size: colW[3], type: WidthType.DXA },
                  borders: {
                    top: SOLID_LIGHT,
                    bottom: SOLID_LIGHT,
                    left: SOLID_LIGHT,
                    right: SOLID_LIGHT,
                  },
                  margins: { top: 38, bottom: 38, left: 55, right: 50 },
                  verticalAlign: VerticalAlign.TOP,
                  children: supplyLines,
                }),
                new TableCell({
                  width: { size: colW[4], type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                  borders: {
                    top: SOLID_LIGHT,
                    bottom: SOLID_LIGHT,
                    left: SOLID_LIGHT,
                    right: SOLID_DARK,
                  },
                  margins: { top: 180, bottom: 30, left: 40, right: 40 },
                  verticalAlign: VerticalAlign.BOTTOM,
                  children: [
                    para([tr('......................', { size: 14, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 0,
                    }),
                  ],
                }),
              ],
            });
          });

    children.push(
      new Table({
        width: { size: contentW, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: colW,
        rows: [headerRow, ...bodyRows],
      })
    );

    children.push(para([tr('', { size: 6 })], { after: 55 }));

    if (isLastPage) {
      const halfW = Math.floor(contentW / 2);
      children.push(
        new Table({
          width: { size: contentW, type: WidthType.DXA },
          layout: TableLayoutType.FIXED,
          columnWidths: [halfW, contentW - halfW],
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: halfW, type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                  borders: {
                    top: SOLID_THICK,
                    bottom: SOLID_LIGHT,
                    left: SOLID_LIGHT,
                    right: SOLID_LIGHT,
                  },
                  margins: { top: 65, bottom: 55, left: 60, right: 60 },
                  children: [
                    para([tr('ผู้ส่งมอบ / ผู้จัดทำแผนการส่งมอบ', { bold: true, size: 16 })], {
                      align: AlignmentType.CENTER,
                      after: 180,
                    }),
                    para([tr('................................................', { size: 15, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 12,
                    }),
                    para([tr('( นายกริชพิพัฒน์ สลับทอง )', { bold: true, size: 16 })], {
                      align: AlignmentType.CENTER,
                      after: 8,
                    }),
                    para([tr('เจ้าหน้าที่ฝ่ายสังคมสงเคราะห์', { size: 15, color: '334155' })], {
                      align: AlignmentType.CENTER,
                      after: 8,
                    }),
                    para([tr('วันที่ .......... เดือน ........................ พ.ศ. ............', { size: 13, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 0,
                    }),
                  ],
                }),
                new TableCell({
                  width: { size: contentW - halfW, type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                  borders: {
                    top: SOLID_THICK,
                    bottom: SOLID_LIGHT,
                    left: SOLID_LIGHT,
                    right: SOLID_LIGHT,
                  },
                  margins: { top: 65, bottom: 55, left: 60, right: 60 },
                  children: [
                    para([tr('ผู้ตรวจสอบและอนุมัติการส่งมอบ', { bold: true, size: 16 })], {
                      align: AlignmentType.CENTER,
                      after: 180,
                    }),
                    para([tr('................................................', { size: 15, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 12,
                    }),
                    para([tr('( นางสาวศาตพร ภูมิโคกรักษ์ )', { bold: true, size: 16 })], {
                      align: AlignmentType.CENTER,
                      after: 8,
                    }),
                    para([tr('ผู้จัดการมูลนิธิร่วมกุศลสมุทรปราการ', { size: 15, color: '334155' })], {
                      align: AlignmentType.CENTER,
                      after: 8,
                    }),
                    para([tr('วันที่ .......... เดือน ........................ พ.ศ. ............', { size: 13, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 0,
                    }),
                  ],
                }),
              ],
            }),
          ],
        })
      );
    } else {
      children.push(
        para(
          [
            tr(
              `(มีรายการต่อหน้าถัดไป — ลงชื่อผู้ส่งมอบและผู้อนุมัติในหน้าสุดท้ายแผ่นเดียว หน้า ${totalPages})   •   แผนการส่งมอบสิ่งของสงเคราะห์ มูลนิธิร่วมกุศลสมุทรปราการ`,
              { size: 15, color: '475569' }
            ),
          ],
          { align: AlignmentType.CENTER, before: 40, after: 15 }
        )
      );
    }

    children.push(
      para(
        [
          tr(
            `มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂) • ${FOUNDATION_ADDRESS} • ${footerStamp}`,
            { size: 13, color: '64748B' }
          ),
        ],
        { align: AlignmentType.CENTER, before: 35, after: 0 }
      )
    );

    return {
      properties: buildPageProps('portrait', marginTbMm, marginLrMm),
      children,
    };
  });

  const doc = new Document({
    creator: 'BD-Care Medical & Social Care System',
    title: `แผนการส่งมอบสิ่งของสงเคราะห์_${currentMonth}`,
    description: `แผนการส่งมอบสิ่งของสงเคราะห์และบัญชีลงลายมือชื่อรับมอบ (${districtLabel})`,
    styles: {
      default: { document: { run: { font: FONT_FAMILY, size: 16, color: '0F172A' } } },
    },
    sections,
  });

  return Packer.pack(doc, 'uint8array');
}

export async function exportDeliveryPlanToWord(opts: DeliveryPlanWordOptions) {
  try {
    const bytes = await buildDeliveryPlanWordBytes(opts);
    const distTag = opts.selectedDistrict === 'all' ? 'AllDistricts' : opts.selectedDistrict;
    return {
      ...verifyAndDownloadDocx(bytes, `DeliveryPlan_${distTag}_${opts.currentMonth}.docx`),
      pageCount: paginateDeliveryPatients(opts.patients).length,
    };
  } catch (err) {
    console.error('Export delivery plan Word error:', err);
    return { ok: false, error: 'เกิดข้อผิดพลาดในการสร้างไฟล์ Word แผนการส่งมอบ' };
  }
}

// ============================================================================
// 5. Generic Roster Report Exporter (supports ALL PrintRosterModal reports!)
//    Works for แบบ สค.04-R (Landscape), สค.04-ARCHIVE, ฌศ.01-R, บจ.01-R (Portrait)
// ============================================================================
export interface RosterWordSummaryItem {
  label: string;
  value: string | number;
  sublabel?: string;
}

export interface RosterWordPageData {
  headers: string[];
  colAligns: Array<'left' | 'center' | 'right'>;
  colRatios: number[];
  rows: string[][];
}

export interface RosterWordBuildOptions {
  title: string;
  subtitle: string;
  categoryLabel?: string;
  documentCode?: string;
  summaryItems?: RosterWordSummaryItem[];
  totalItemsCount: number;
  orientation: 'portrait' | 'landscape';
  variant?: 'default' | 'official';
  preparedBy: { name: string; position: string };
  approvedBy: { name: string; position: string };
  pagesData: RosterWordPageData[];
}

function getTextAlignFromElement(el: HTMLElement): 'left' | 'center' | 'right' {
  if (el.classList.contains('text-center')) return 'center';
  if (el.classList.contains('text-right')) return 'right';
  const computed = typeof window !== 'undefined' ? window.getComputedStyle(el).textAlign : '';
  if (computed === 'center') return 'center';
  if (computed === 'right' || computed === 'end') return 'right';
  return 'left';
}

function extractCleanCellText(el: HTMLElement): string {
  // Prefer innerText which respects visual line breaks between block children (<div>, <br>)
  const raw = el.innerText ?? el.textContent ?? '';
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n') || '-';
}

function extractRosterPagesFromContainer(containerElement: HTMLElement): RosterWordPageData[] {
  const sheets = Array.from(containerElement.querySelectorAll<HTMLElement>('.a4-sheet'));
  const restoreDisplay: Array<{ el: HTMLElement; display: string }> = [];

  try {
    // Temporarily reveal hidden tab sheets so every page exports cleanly
    for (const s of sheets) {
      if (window.getComputedStyle(s).display === 'none') {
        restoreDisplay.push({ el: s, display: s.style.display });
        s.style.display = 'block';
      }
    }

    return sheets.map((sheet) => {
      const table = sheet.querySelector('table');
      if (!table) {
        return { headers: ['ลำดับ'], colAligns: ['center'], colRatios: [10], rows: [] };
      }

      const ths = Array.from(table.querySelectorAll<HTMLElement>('thead th'));
      const headers = ths.map((th) => extractCleanCellText(th));
      const colAligns = ths.map((th) => getTextAlignFromElement(th));

      const cols = Array.from(table.querySelectorAll<HTMLElement>('colgroup col'));
      let colRatios: number[] = [];
      if (cols.length === headers.length) {
        colRatios = cols.map((c) => {
          const w = c.style.width || '';
          const num = parseFloat(w);
          return Number.isFinite(num) && num > 0 ? num : 10;
        });
      } else {
        colRatios = ths.map((th) => {
          const rect = th.getBoundingClientRect();
          if (rect.width > 5) return Math.round(rect.width);
          const cls = th.className || '';
          if (cls.includes('w-20')) return 80;
          if (cls.includes('w-24')) return 96;
          if (cls.includes('w-28')) return 112;
          if (cls.includes('w-36')) return 144;
          if (cls.includes('w-40')) return 160;
          if (cls.includes('w-48')) return 192;
          if (cls.includes('w-52')) return 208;
          return 120;
        });
      }

      const trs = Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr'));
      const rows = trs.map((row) => {
        const tds = Array.from(row.querySelectorAll<HTMLElement>('td'));
        if (tds.length === 1 && Number(tds[0].getAttribute('colspan') || '1') > 1) {
          return [extractCleanCellText(tds[0])];
        }
        return tds.map((td) => extractCleanCellText(td));
      });

      return { headers, colAligns, colRatios, rows };
    });
  } finally {
    for (const r of restoreDisplay) {
      r.el.style.display = r.display;
    }
  }
}

export async function buildRosterWordBytes(opts: RosterWordBuildOptions): Promise<Uint8Array> {
  const isLandscape = opts.orientation === 'landscape';
  const isOfficial = opts.variant === 'official';
  const marginTbMm = isLandscape ? 11 : isOfficial ? 13 : 10;
  const marginLrMm = isLandscape ? 11 : isOfficial ? 13 : 11;

  const pageWidthTwip = isLandscape ? A4_LONG_TWIP : A4_SHORT_TWIP;
  const contentW = pageWidthTwip - convertMillimetersToTwip(marginLrMm) * 2;
  const logo = await loadImage(LOGO_URL, 44, 44, 'png');
  const todayStr = formatThaiDate(new Date().toISOString().slice(0, 10));
  const footerStamp = makeFooterStamp();
  const pages = opts.pagesData.length > 0 ? opts.pagesData : [{ headers: ['ลำดับ'], colAligns: ['center' as const], colRatios: [10], rows: [] }];
  const totalPages = pages.length;

  const headerBg = isOfficial ? '0F2D52' : '0F172A';
  const headerBorder = isOfficial ? SOLID_NAVY : SOLID_DARK;
  const cellBorder = isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_LIGHT;
  const zebraFill = isOfficial ? 'F5F7FA' : 'F8FAFC';

  const sections = pages.map((pageData, pageIdx) => {
    const isLastPage = pageIdx === totalPages - 1;
    const colCount = Math.max(1, pageData.headers.length);
    const colW = calcColumnWidths(
      contentW,
      pageData.colRatios.length === colCount
        ? pageData.colRatios
        : new Array(colCount).fill(10)
    );

    const children: Array<Paragraph | Table> = [
      buildOfficialFoundationHeader(
        contentW,
        logo,
        `${opts.title}${opts.categoryLabel || opts.subtitle ? ` • ${opts.categoryLabel || opts.subtitle}` : ''}`,
        opts.documentCode || 'แบบรายงาน A4',
        [
          ...(!isLandscape ? [`หน้า ${pageIdx + 1} จาก ${totalPages}`] : []),
          `วันที่ออกรายงาน: ${todayStr}`,
        ],
        {
          showAddress: false,
          borderColor: isOfficial ? 'navy' : 'dark',
          badgeBg: isOfficial ? '0F2D52' : 'F8FAFC',
          badgeTextColor: isOfficial ? 'FFFFFF' : '0F172A',
          subTitleColor: isOfficial ? '0F172A' : '1E3A8A',
          logoScale: 0.92,
        }
      ),
      para([tr('', { size: 4 })], { after: 35 }),
    ];

    // Summary Strip on Page 1
    if (pageIdx === 0 && opts.summaryItems && opts.summaryItems.length > 0) {
      const sumW = calcColumnWidths(contentW, new Array(opts.summaryItems.length).fill(1));
      children.push(
        new Table({
          width: { size: contentW, type: WidthType.DXA },
          layout: TableLayoutType.FIXED,
          columnWidths: sumW,
          rows: [
            new TableRow({
              cantSplit: true,
              children: opts.summaryItems.map((s, idx) =>
                new TableCell({
                  width: { size: sumW[idx], type: WidthType.DXA },
                  shading: {
                    type: ShadingType.CLEAR,
                    fill: isOfficial ? 'F5F7FA' : 'EFF6FF',
                    color: 'auto',
                  },
                  borders: {
                    top: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_BLUE_LIGHT,
                    bottom: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_BLUE_LIGHT,
                    left: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_BLUE_LIGHT,
                    right: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_BLUE_LIGHT,
                  },
                  margins: { top: 45, bottom: 45, left: 50, right: 50 },
                  verticalAlign: VerticalAlign.CENTER,
                  children: [
                    para([tr(s.label, { size: 15, color: '475569' })], {
                      align: AlignmentType.CENTER,
                      after: 10,
                      line: 190,
                    }),
                    para(
                      [
                        tr(String(s.value), {
                          bold: true,
                          size: 19,
                          color: isOfficial ? '0F2D52' : '0F172A',
                        }),
                      ],
                      {
                        align: AlignmentType.CENTER,
                        after: s.sublabel ? 8 : 0,
                        line: 205,
                      }
                    ),
                    ...(s.sublabel
                      ? [
                          para([tr(s.sublabel, { size: 13, color: '64748B' })], {
                            align: AlignmentType.CENTER,
                            after: 0,
                            line: 175,
                          }),
                        ]
                      : []),
                  ],
                })
              ),
            }),
          ],
        }),
        para([tr('', { size: 4 })], { after: 35 })
      );
    }

    // Data Table
    const mapAlign = (a: 'left' | 'center' | 'right') =>
      a === 'center'
        ? AlignmentType.CENTER
        : a === 'right'
        ? AlignmentType.RIGHT
        : AlignmentType.LEFT;

    const headerRow = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: pageData.headers.map((h, idx) =>
        new TableCell({
          width: { size: colW[idx], type: WidthType.DXA },
          shading: { type: ShadingType.CLEAR, fill: headerBg, color: 'auto' },
          borders: {
            top: headerBorder,
            bottom: headerBorder,
            left: headerBorder,
            right: headerBorder,
          },
          margins: { top: 55, bottom: 55, left: 55, right: 55 },
          verticalAlign: VerticalAlign.CENTER,
          children: multiLineParas(h, {
            align: mapAlign(pageData.colAligns[idx] || 'left'),
            bold: true,
            size: isLandscape ? 15 : 16,
            color: 'FFFFFF',
            line: 195,
          }),
        })
      ),
    });

    const dataRows: TableRow[] =
      pageData.rows.length === 0
        ? [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  columnSpan: colCount,
                  width: { size: contentW, type: WidthType.DXA },
                  borders: {
                    top: cellBorder,
                    bottom: cellBorder,
                    left: cellBorder,
                    right: cellBorder,
                  },
                  margins: { top: 200, bottom: 200, left: 100, right: 100 },
                  children: [
                    para(
                      [
                        tr('ไม่มีข้อมูลรายการที่ตรงกับเงื่อนไข', {
                          italics: true,
                          size: 17,
                          color: '94A3B8',
                        }),
                      ],
                      { align: AlignmentType.CENTER, after: 0 }
                    ),
                  ],
                }),
              ],
            }),
          ]
        : pageData.rows.map((cells, rIdx) => {
            if (cells.length === 1 && colCount > 1) {
              return new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    columnSpan: colCount,
                    width: { size: contentW, type: WidthType.DXA },
                    borders: {
                      top: cellBorder,
                      bottom: cellBorder,
                      left: cellBorder,
                      right: cellBorder,
                    },
                    margins: { top: 180, bottom: 180, left: 80, right: 80 },
                    children: multiLineParas(cells[0], {
                      align: AlignmentType.CENTER,
                      italics: true,
                      size: 16,
                      color: '64748B',
                    }),
                  }),
                ],
              });
            }
            const isEven = rIdx % 2 === 1;
            return new TableRow({
              cantSplit: true,
              height: isOfficial ? { value: 580, rule: 'atLeast' } : undefined,
              children: colW.map((w, cIdx) => {
                const cellText = cells[cIdx] ?? '-';
                return new TableCell({
                  width: { size: w, type: WidthType.DXA },
                  shading: isEven
                    ? { type: ShadingType.CLEAR, fill: zebraFill, color: 'auto' }
                    : undefined,
                  borders: {
                    top: cellBorder,
                    bottom: cellBorder,
                    left: cIdx === 0 && !isOfficial ? SOLID_DARK : cellBorder,
                    right: cIdx === colW.length - 1 && !isOfficial ? SOLID_DARK : cellBorder,
                  },
                  margins: { top: 45, bottom: 45, left: 55, right: 55 },
                  verticalAlign: VerticalAlign.CENTER,
                  children: multiLineParas(cellText, {
                    align: mapAlign(pageData.colAligns[cIdx] || 'left'),
                    bold: cIdx === 0,
                    size: isLandscape ? 14 : 15,
                    color: '0F172A',
                    line: 190,
                  }),
                });
              }),
            });
          });

    children.push(
      new Table({
        width: { size: contentW, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: colW,
        rows: [headerRow, ...dataRows],
      }),
      para([tr('', { size: 6 })], { after: 55 })
    );

    if (isLastPage) {
      const halfW = Math.floor(contentW / 2);
      children.push(
        new Table({
          width: { size: contentW, type: WidthType.DXA },
          layout: TableLayoutType.FIXED,
          columnWidths: [contentW],
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: contentW, type: WidthType.DXA },
                  shading: {
                    type: ShadingType.CLEAR,
                    fill: isOfficial ? 'F5F7FA' : 'F1F5F9',
                    color: 'auto',
                  },
                  borders: {
                    top: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_DARK,
                    bottom: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_DARK,
                    left: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_DARK,
                    right: isOfficial ? SOLID_GRAY_OFFICIAL : SOLID_DARK,
                  },
                  margins: { top: 45, bottom: 45, left: 100, right: 100 },
                  children: [
                    para(
                      [
                        tr(
                          `สรุปรายงาน ${opts.documentCode || 'แบบรายงาน A4'}  •  จำนวนทั้งหมด ${opts.totalItemsCount.toLocaleString()} รายการ`,
                          {
                            bold: true,
                            size: 17,
                            color: isOfficial ? '0F2D52' : '0F172A',
                          }
                        ),
                      ],
                      { align: AlignmentType.CENTER, after: 0 }
                    ),
                  ],
                }),
              ],
            }),
          ],
        }),
        para([tr('', { size: 4 })], { after: 45 }),
        new Table({
          width: { size: contentW, type: WidthType.DXA },
          layout: TableLayoutType.FIXED,
          columnWidths: [halfW, contentW - halfW],
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: halfW, type: WidthType.DXA },
                  shading: {
                    type: ShadingType.CLEAR,
                    fill: isOfficial ? 'F5F7FA' : 'F8FAFC',
                    color: 'auto',
                  },
                  borders: {
                    top: cellBorder,
                    bottom: cellBorder,
                    left: cellBorder,
                    right: cellBorder,
                  },
                  margins: { top: 75, bottom: 60, left: 60, right: 60 },
                  children: [
                    para(
                      [
                        tr('ผู้จัดทำรายงาน / เจ้าหน้าที่รับผิดชอบ', {
                          bold: true,
                          size: 17,
                          color: isOfficial ? '0F2D52' : '0F172A',
                        }),
                      ],
                      { align: AlignmentType.CENTER, after: 200 }
                    ),
                    para([tr('................................................', { size: 15, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 15,
                    }),
                    para([tr(`( ${opts.preparedBy.name} )`, { bold: true, size: 17 })], {
                      align: AlignmentType.CENTER,
                      after: 10,
                    }),
                    para([tr(opts.preparedBy.position, { size: 15, color: '475569' })], {
                      align: AlignmentType.CENTER,
                      after: 10,
                    }),
                    para([tr('วันที่ .......... เดือน ........................ พ.ศ. ............', { size: 14, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 0,
                    }),
                  ],
                }),
                new TableCell({
                  width: { size: contentW - halfW, type: WidthType.DXA },
                  shading: {
                    type: ShadingType.CLEAR,
                    fill: isOfficial ? 'F5F7FA' : 'F8FAFC',
                    color: 'auto',
                  },
                  borders: {
                    top: cellBorder,
                    bottom: cellBorder,
                    left: cellBorder,
                    right: cellBorder,
                  },
                  margins: { top: 75, bottom: 60, left: 60, right: 60 },
                  children: [
                    para(
                      [
                        tr('ผู้ตรวจสอบและรับรองความถูกต้อง', {
                          bold: true,
                          size: 17,
                          color: isOfficial ? '0F2D52' : '0F172A',
                        }),
                      ],
                      { align: AlignmentType.CENTER, after: 200 }
                    ),
                    para([tr('................................................', { size: 15, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 15,
                    }),
                    para([tr(`( ${opts.approvedBy.name} )`, { bold: true, size: 17 })], {
                      align: AlignmentType.CENTER,
                      after: 10,
                    }),
                    para([tr(opts.approvedBy.position, { size: 15, color: '475569' })], {
                      align: AlignmentType.CENTER,
                      after: 10,
                    }),
                    para([tr('วันที่ .......... เดือน ........................ พ.ศ. ............', { size: 14, color: '64748B' })], {
                      align: AlignmentType.CENTER,
                      after: 0,
                    }),
                  ],
                }),
              ],
            }),
          ],
        })
      );
    } else {
      children.push(
        para(
          [
            tr(
              `(ดูสรุปรายงานและลงนามรับรองในหน้าสุดท้าย - หน้า ${totalPages})   •   รายงานทางการ มูลนิธิร่วมกุศลสมุทรปราการ`,
              { size: 15, color: '475569' }
            ),
          ],
          { align: AlignmentType.CENTER, before: 40, after: 15 }
        )
      );
    }

    children.push(
      para(
        [
          tr(
            `มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂) • ${FOUNDATION_ADDRESS} • ${footerStamp}`,
            { size: 13, color: '64748B' }
          ),
        ],
        { align: AlignmentType.CENTER, before: 40, after: 0 }
      )
    );

    return {
      properties: buildPageProps(opts.orientation, marginTbMm, marginLrMm),
      children,
    };
  });

  const doc = new Document({
    creator: 'BD-Care Medical & Social Care System',
    title: opts.title,
    description: `${opts.documentCode || 'แบบรายงาน A4'} - ${opts.subtitle}`,
    styles: {
      default: { document: { run: { font: FONT_FAMILY, size: 16, color: '0F172A' } } },
    },
    sections,
  });

  return Packer.pack(doc, 'uint8array');
}

export async function exportRosterContainerToWord(
  opts: Omit<RosterWordBuildOptions, 'pagesData'> & {
    containerElement: HTMLElement | null;
    fileName?: string;
  }
) {
  if (!opts.containerElement) {
    return { ok: false, error: 'ไม่พบเนื้อหารายงานสำหรับสร้างไฟล์ Word' };
  }
  try {
    const pagesData = extractRosterPagesFromContainer(opts.containerElement);
    const bytes = await buildRosterWordBytes({
      ...opts,
      pagesData,
    });
    const outName =
      opts.fileName ||
      `${opts.documentCode || 'report'}_${new Date().toISOString().slice(0, 10)}.docx`;
    return {
      ...verifyAndDownloadDocx(bytes, outName),
      pageCount: pagesData.length,
    };
  } catch (err) {
    console.error('Export roster Word error:', err);
    return { ok: false, error: 'เกิดข้อผิดพลาดในการสร้างไฟล์ Word รายงาน' };
  }
}
