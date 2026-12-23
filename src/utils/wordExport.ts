import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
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
import { PatientRecord } from '../types';
import {
  formatCurrency,
  formatNationalId,
  formatPhone,
  formatThaiDate,
  getEffectiveStatusDate,
  getStatusDateLabel,
} from './idCard';
import { triggerBlobDownload } from './pdf';

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FONT_FAMILY = 'Sarabun';

// A4 Portrait exact dimensions (210mm x 297mm) with 9mm top/bottom and 12mm left/right margins
// Content width = 186mm ≈ 10545 twips
const A4_WIDTH_TWIP = convertMillimetersToTwip(210);
const A4_HEIGHT_TWIP = convertMillimetersToTwip(297);
const MARGIN_TB_TWIP = convertMillimetersToTwip(9);
const MARGIN_LR_TWIP = convertMillimetersToTwip(12);
const CONTENT_WIDTH_TWIP = A4_WIDTH_TWIP - MARGIN_LR_TWIP * 2;

const SOLID_DARK_BORDER = {
  style: BorderStyle.SINGLE,
  size: 6,
  color: '0F172A',
};

const SOLID_THICK_BORDER = {
  style: BorderStyle.SINGLE,
  size: 12,
  color: '0F172A',
};

const SOLID_LIGHT_BORDER = {
  style: BorderStyle.SINGLE,
  size: 4,
  color: 'CBD5E1',
};

const NO_BORDER = {
  style: BorderStyle.NONE,
  size: 0,
  color: 'FFFFFF',
};

const DOTTED_BORDER = {
  style: BorderStyle.DASHED,
  size: 4,
  color: '94A3B8',
};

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
  if (!naturalW || !naturalH) {
    return { width: maxW, height: maxH };
  }
  const ratio = Math.min(maxW / naturalW, maxH / naturalH);
  return {
    width: Math.max(16, Math.round(naturalW * ratio)),
    height: Math.max(16, Math.round(naturalH * ratio)),
  };
}

async function loadImageToNormalizedBytes(
  src: string | undefined,
  maxW: number,
  maxH: number,
  preferFormat: 'png' | 'jpg' = 'jpg'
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

      const naturalW = img.naturalWidth || maxW;
      const naturalH = img.naturalHeight || maxH;
      const fitted = fitDimensions(naturalW, naturalH, maxW, maxH);

      // Render into canvas at 2x display resolution for crisp printing inside Word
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

      const targetMime = preferFormat === 'png' ? 'image/png' : 'image/jpeg';
      const outBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), targetMime, 0.92)
      );
      if (!outBlob) return null;

      const buffer = await outBlob.arrayBuffer();
      return {
        data: new Uint8Array(buffer),
        type: preferFormat,
        width: fitted.width,
        height: fitted.height,
      };
    } finally {
      if (revokeAfter) {
        URL.revokeObjectURL(loadUrl);
      }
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
    size?: number; // half-points (20 = 10pt, 22 = 11pt)
    color?: string;
    font?: string;
  }
): TextRun {
  return new TextRun({
    text,
    bold: options?.bold,
    italics: options?.italics,
    underline: options?.underline ? {} : undefined,
    size: options?.size ?? 19, // 9.5pt compact official form sizing
    color: options?.color ?? '0F172A',
    font: options?.font ?? FONT_FAMILY,
  });
}

function p(
  children: Array<TextRun | ExternalHyperlink>,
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
      after: options?.after ?? 35,
      line: options?.line ?? 240,
    },
    children,
  });
}

function labeledLine(
  pairs: Array<{ label: string; value: string; boldValue?: boolean; colorValue?: string }>,
  size = 19,
  after = 30
): Paragraph {
  const runs: TextRun[] = [];
  pairs.forEach((item, idx) => {
    if (idx > 0) {
      runs.push(tr('   ', { size }));
    }
    runs.push(tr(`${item.label} `, { bold: true, size }));
    runs.push(
      tr(item.value, {
        bold: item.boldValue,
        color: item.colorValue ?? '0F172A',
        size,
      })
    );
  });
  return p(runs, { after });
}

function getPatientStatusLabel(status: PatientRecord['status']): string {
  switch (status) {
    case 'active':
      return 'อยู่ในโครงการ';
    case 'pending':
      return 'รอพิจารณา';
    case 'deceased':
      return 'ถึงแก่กรรม (ปิดเคส)';
    case 'moved':
      return 'ย้ายที่อยู่ (ปิดเคส)';
    case 'rejected':
      return 'ไม่ผ่านโครงการ';
    default:
      return '-';
  }
}

function getMobilityLabel(level: PatientRecord['mobilityLevel']): string {
  if (level === 'bedridden') return 'ติดเตียง 100%';
  if (level === 'semi_bedridden') return 'กึ่งติดเตียง';
  return 'พอเดินได้';
}

function buildSectionPageProps() {
  return {
    type: SectionType.NEXT_PAGE,
    page: {
      size: {
        width: A4_WIDTH_TWIP,
        height: A4_HEIGHT_TWIP,
        orientation: PageOrientation.PORTRAIT,
      },
      margin: {
        top: MARGIN_TB_TWIP,
        bottom: MARGIN_TB_TWIP,
        left: MARGIN_LR_TWIP,
        right: MARGIN_LR_TWIP,
      },
    },
  };
}

function buildPage1HeaderTable(
  patient: PatientRecord,
  logoImg: NormalizedImage | null
): Table {
  const leftW = Math.round(CONTENT_WIDTH_TWIP * 0.76);
  const rightW = CONTENT_WIDTH_TWIP - leftW;

  const leftParagraphs: Paragraph[] = [
    p(
      [
        ...(logoImg
          ? [
              new ImageRun({
                type: logoImg.type,
                data: logoImg.data,
                transformation: { width: logoImg.width, height: logoImg.height },
              }) as unknown as TextRun,
              tr('  ', { size: 22 }),
            ]
          : []),
        tr('มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂)', { bold: true, size: 24 }),
      ],
      { after: 20 }
    ),
    p([tr('โครงการใจถึงใจช่วยผู้ป่วยยากไร้และติดเตียง', { bold: true, size: 20 })], { after: 15 }),
    p(
      [
        tr(
          '57/1 ซอยท้ายบ้าน 17 (ซอยมูลนิธิ) ถนนท้ายบ้าน ตำบลปากน้ำ อำเภอเมืองสมุทรปราการ จังหวัดสมุทรปราการ 10270 โทร.02 175 8668, 02 175 8789',
          { size: 15, color: '475569' }
        ),
      ],
      { after: 20 }
    ),
  ];

  const rightParagraphs: Paragraph[] = [
    p([tr('  แบบ สค.04  ', { bold: true, size: 22 })], {
      align: AlignmentType.RIGHT,
      after: 30,
    }),
    p(
      [
        tr('รหัสโครงการ: ', { size: 17, color: '334155' }),
        tr(patient.code || '-', { bold: true, size: 18 }),
      ],
      { align: AlignmentType.RIGHT, after: 15 }
    ),
    p([tr('หน้าที่ 1 จาก 3', { bold: true, size: 17, color: '334155' })], {
      align: AlignmentType.RIGHT,
      after: 20,
    }),
  ];

  return new Table({
    width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [leftW, rightW],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: leftW, type: WidthType.DXA },
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
              bottom: SOLID_THICK_BORDER,
            },
            margins: { top: 0, bottom: 80, left: 0, right: 80 },
            verticalAlign: VerticalAlign.CENTER,
            children: leftParagraphs,
          }),
          new TableCell({
            width: { size: rightW, type: WidthType.DXA },
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
              bottom: SOLID_THICK_BORDER,
            },
            margins: { top: 0, bottom: 80, left: 80, right: 0 },
            verticalAlign: VerticalAlign.CENTER,
            children: rightParagraphs,
          }),
        ],
      }),
    ],
  });
}

function buildCompactSubHeaderTable(
  heading: string,
  pageNumber: 2 | 3,
  patientCode: string,
  logoImg: NormalizedImage | null
): Table {
  const leftW = Math.round(CONTENT_WIDTH_TWIP * 0.74);
  const rightW = CONTENT_WIDTH_TWIP - leftW;

  return new Table({
    width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [leftW, rightW],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: leftW, type: WidthType.DXA },
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
              bottom: SOLID_THICK_BORDER,
            },
            margins: { top: 0, bottom: 80, left: 0, right: 80 },
            verticalAlign: VerticalAlign.CENTER,
            children: [
              p(
                [
                  ...(logoImg
                    ? [
                        new ImageRun({
                          type: logoImg.type,
                          data: logoImg.data,
                          transformation: {
                            width: Math.round(logoImg.width * 0.78),
                            height: Math.round(logoImg.height * 0.78),
                          },
                        }) as unknown as TextRun,
                        tr('  ', { size: 20 }),
                      ]
                    : []),
                  tr(heading, { bold: true, size: 23 }),
                ],
                { after: 15 }
              ),
              p(
                [
                  tr(
                    'โครงการใจถึงใจช่วยผู้ป่วยยากไร้และติดเตียง มูลนิธิร่วมกุศลสมุทรปราการ',
                    { size: 17, color: '475569' }
                  ),
                ],
                { after: 10 }
              ),
            ],
          }),
          new TableCell({
            width: { size: rightW, type: WidthType.DXA },
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
              bottom: SOLID_THICK_BORDER,
            },
            margins: { top: 0, bottom: 80, left: 80, right: 0 },
            verticalAlign: VerticalAlign.CENTER,
            children: [
              p([tr('แบบ สค.04', { bold: true, size: 20 })], {
                align: AlignmentType.RIGHT,
                after: 20,
              }),
              p(
                [
                  tr(`หน้าที่ ${pageNumber} จาก 3 • รหัส: `, { size: 17, color: '334155' }),
                  tr(patientCode || '-', { bold: true, size: 18 }),
                ],
                { align: AlignmentType.RIGHT, after: 10 }
              ),
            ],
          }),
        ],
      }),
    ],
  });
}

function buildEconomicsTable(patient: PatientRecord): Table {
  const labelW = Math.round(CONTENT_WIDTH_TWIP * 0.65);
  const valueW = CONTENT_WIDTH_TWIP - labelW;
  const netIncome = Number(patient.netIncome || 0);

  const makeRow = (
    label: string,
    value: string,
    opts?: {
      sectionHeader?: boolean;
      indent?: boolean;
      bold?: boolean;
      fill?: string;
      valueColor?: string;
    }
  ): TableRow => {
    if (opts?.sectionHeader) {
      return new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            columnSpan: 2,
            width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: SOLID_DARK_BORDER,
              bottom: SOLID_DARK_BORDER,
              left: SOLID_DARK_BORDER,
              right: SOLID_DARK_BORDER,
            },
            margins: { top: 30, bottom: 30, left: 90, right: 90 },
            children: [p([tr(label, { bold: true, size: 17, color: '1E293B' })], { after: 0 })],
          }),
        ],
      });
    }

    return new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: labelW, type: WidthType.DXA },
          shading: opts?.fill
            ? { type: ShadingType.CLEAR, fill: opts.fill, color: 'auto' }
            : undefined,
          borders: {
            top: SOLID_DARK_BORDER,
            bottom: SOLID_DARK_BORDER,
            left: SOLID_DARK_BORDER,
            right: SOLID_DARK_BORDER,
          },
          margins: {
            top: 25,
            bottom: 25,
            left: opts?.indent ? 190 : 90,
            right: 90,
          },
          children: [
            p(
              [
                tr(label, {
                  bold: opts?.bold,
                  size: 17,
                  color: opts?.indent ? '334155' : '0F172A',
                }),
              ],
              { after: 0 }
            ),
          ],
        }),
        new TableCell({
          width: { size: valueW, type: WidthType.DXA },
          shading: opts?.fill
            ? { type: ShadingType.CLEAR, fill: opts.fill, color: 'auto' }
            : undefined,
          borders: {
            top: SOLID_DARK_BORDER,
            bottom: SOLID_DARK_BORDER,
            left: SOLID_DARK_BORDER,
            right: SOLID_DARK_BORDER,
          },
          margins: { top: 25, bottom: 25, left: 90, right: 90 },
          children: [
            p(
              [
                tr(value, {
                  bold: opts?.bold,
                  size: 17,
                  color: opts?.valueColor ?? '0F172A',
                }),
              ],
              { align: AlignmentType.RIGHT, after: 0 }
            ),
          ],
        }),
      ],
    });
  };

  const rows: TableRow[] = [
    makeRow('รายได้ครอบครัวต่อเดือน:', `${formatCurrency(patient.incomeSalary)} บาท`, {
      bold: true,
    }),
    makeRow('เบี้ยผู้พิการ:', `${formatCurrency(patient.incomeDisability)} บาท`),
    makeRow('เบี้ยชราภาพ:', `${formatCurrency(patient.incomeElderly)} บาท`),
    makeRow('บัตรสวัสดิการแห่งรัฐ:', `${formatCurrency(patient.incomeStateWelfare)} บาท`),
    makeRow('รายได้อื่นๆ:', `${formatCurrency(patient.incomeOther)} บาท`),
    makeRow('รายการสำรวจค่าใช้จ่ายผู้ป่วย & ภาระหนี้สิน:', '', { sectionHeader: true }),
    makeRow(
      '- ค่าเช่าบ้าน / ที่อยู่อาศัย:',
      `${formatCurrency(patient.expenseRentHouse || 0)} บาท`,
      { indent: true }
    ),
    makeRow('- ค่าเช่าที่ดิน:', `${formatCurrency(patient.expenseRentLand || 0)} บาท`, {
      indent: true,
    }),
    makeRow(
      '- ค่าดำรงชีพ (อาหารและของใช้จำเป็น):',
      `${formatCurrency(patient.expenseLiving || 0)} บาท`,
      { indent: true }
    ),
    makeRow(
      '- ค่าเดินทาง (แพทย์นัด/ไปโรงพยาบาล):',
      `${formatCurrency(patient.expenseMedicalTravel || 0)} บาท`,
      { indent: true }
    ),
    makeRow('- หนี้สิน / ภาระหนี้:', `${formatCurrency(patient.expenseDebt || 0)} บาท`, {
      indent: true,
    }),
  ];

  if (patient.expenseOther) {
    rows.push(
      makeRow('- ค่าใช้จ่ายอื่นๆ:', `${formatCurrency(patient.expenseOther)} บาท`, {
        indent: true,
      })
    );
  }

  rows.push(
    makeRow('รวมค่าใช้จ่ายต่อเดือน:', `${formatCurrency(patient.monthlyExpense)} บาท`, {
      bold: true,
      fill: 'FEF2F2',
      valueColor: 'B91C1C',
    }),
    makeRow(
      'รายได้สุทธิประจำเดือน (คำนวณอัตโนมัติ):',
      `${formatCurrency(netIncome)} บาท${netIncome < 0 ? ' (ขาดดุล/ติดลบ)' : ''}`,
      {
        bold: true,
        fill: 'F1F5F9',
        valueColor: netIncome < 0 ? 'B91C1C' : '0F172A',
      }
    )
  );

  return new Table({
    width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [labelW, valueW],
    rows,
  });
}

function buildReliefBoxTable(patient: PatientRecord): Table {
  const halfW = Math.round(CONTENT_WIDTH_TWIP / 2);
  const waterSizeText =
    patient.helpWaterSize === '600ML'
      ? 'ขนาด 600 ML. (แพ็ค 12 ขวด)'
      : patient.helpWaterSize === 'NONE'
      ? ' (ไม่รับ)'
      : 'ขนาด 1.5L (แพ็ค 6 ขวด)';

  return new Table({
    width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [halfW, CONTENT_WIDTH_TWIP - halfW],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            columnSpan: 2,
            width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: SOLID_DARK_BORDER,
              left: SOLID_DARK_BORDER,
              right: SOLID_DARK_BORDER,
              bottom: NO_BORDER,
            },
            margins: { top: 55, bottom: 25, left: 100, right: 100 },
            children: [
              p(
                [
                  tr('มูลนิธิร่วมกุศลสมุทรปราการ ให้การช่วยเหลือดังนี้:', {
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
            width: { size: halfW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: NO_BORDER,
              left: SOLID_DARK_BORDER,
              right: NO_BORDER,
              bottom: NO_BORDER,
            },
            margins: { top: 20, bottom: 20, left: 100, right: 60 },
            children: [
              p(
                [
                  tr('1. เงินสดช่วยเหลือ: ', { size: 18 }),
                  tr(
                    patient.helpCashEnabled
                      ? formatCurrency(patient.helpCashAmount)
                      : '0.00',
                    { bold: true, size: 18 }
                  ),
                  tr(' บาท/เดือน', { size: 18 }),
                ],
                { after: 0 }
              ),
            ],
          }),
          new TableCell({
            width: { size: CONTENT_WIDTH_TWIP - halfW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: SOLID_DARK_BORDER,
              bottom: NO_BORDER,
            },
            margins: { top: 20, bottom: 20, left: 60, right: 100 },
            children: [
              p(
                [
                  tr('2. ผ้าอ้อมผู้ใหญ่ขนาด: ', { size: 18 }),
                  tr(
                    patient.helpDiaperSize === 'NONE' ? '-' : patient.helpDiaperSize,
                    { bold: true, size: 18 }
                  ),
                  tr(' จำนวน ', { size: 18 }),
                  tr(String(patient.helpDiaperPacks || 0), { bold: true, size: 18 }),
                  tr(' ห่อ/เดือน', { size: 18 }),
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
            width: { size: halfW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: NO_BORDER,
              left: SOLID_DARK_BORDER,
              right: NO_BORDER,
              bottom: NO_BORDER,
            },
            margins: { top: 20, bottom: 20, left: 100, right: 60 },
            children: [
              p(
                [
                  tr('3. ข้าวสารถุงละ 5 กก. จำนวน: ', { size: 18 }),
                  tr(String(patient.helpRicePacks || 0), { bold: true, size: 18 }),
                  tr(' ถุง/เดือน', { size: 18 }),
                ],
                { after: 0 }
              ),
            ],
          }),
          new TableCell({
            width: { size: CONTENT_WIDTH_TWIP - halfW, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: SOLID_DARK_BORDER,
              bottom: NO_BORDER,
            },
            margins: { top: 20, bottom: 20, left: 60, right: 100 },
            children: [
              p(
                [
                  tr(`4. น้ำดื่มสิงห์${waterSizeText} จำนวน: `, { size: 18 }),
                  tr(
                    String(
                      patient.helpWaterSize === 'NONE' ? 0 : patient.helpWaterPacks || 0
                    ),
                    { bold: true, size: 18 }
                  ),
                  tr(' แพ็ค/เดือน', { size: 18 }),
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
            columnSpan: 2,
            width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
            borders: {
              top: NO_BORDER,
              left: SOLID_DARK_BORDER,
              right: SOLID_DARK_BORDER,
              bottom: SOLID_DARK_BORDER,
            },
            margins: { top: 20, bottom: 55, left: 100, right: 100 },
            children: [
              p(
                [
                  tr('5. อื่นๆ: ', { size: 18 }),
                  tr(patient.helpOtherSupplies || '-', { bold: true, size: 18 }),
                ],
                { after: 0 }
              ),
            ],
          }),
        ],
      }),
    ],
  });
}

function buildPage1SignaturesTable(patient: PatientRecord): Table {
  const colW = Math.floor(CONTENT_WIDTH_TWIP / 3);
  const lastW = CONTENT_WIDTH_TWIP - colW * 2;

  const makeSigCell = (
    width: number,
    name: string,
    position: string,
    roleLabel: string
  ): TableCell =>
    new TableCell({
      width: { size: width, type: WidthType.DXA },
      borders: {
        top: SOLID_LIGHT_BORDER,
        bottom: NO_BORDER,
        left: NO_BORDER,
        right: NO_BORDER,
      },
      margins: { top: 140, bottom: 0, left: 40, right: 40 },
      children: [
        p([tr('................................................', { size: 17, color: '94A3B8' })], {
          align: AlignmentType.CENTER,
          after: 25,
        }),
        p([tr(`(${name})`, { bold: true, size: 18 })], {
          align: AlignmentType.CENTER,
          after: 15,
        }),
        p([tr(position, { size: 16, color: '475569' })], {
          align: AlignmentType.CENTER,
          after: 10,
        }),
        p([tr(roleLabel, { size: 15, color: '64748B' })], {
          align: AlignmentType.CENTER,
          after: 0,
        }),
      ],
    });

  return new Table({
    width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [colW, colW, lastW],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          makeSigCell(
            colW,
            patient.interviewerName || 'นายกริชพิพัฒน์ สลับทอง',
            patient.interviewerPosition || 'เจ้าหน้าที่ฝ่ายสังคมสงเคราะห์',
            'ผู้สัมภาษณ์และลงพื้นที่'
          ),
          makeSigCell(
            colW,
            patient.approverName || 'นางสาวศาตพร ภูมิโคกรักษ์',
            patient.approverPosition || 'ผู้จัดการมูลนิธิร่วมกุศลสมุทรปราการ',
            'ผู้พิจารณาอนุมัติ'
          ),
          makeSigCell(
            lastW,
            patient.presidentName || 'นายไพวงศ์ ชำนินาวากุล',
            patient.presidentPosition || 'ประธานมูลนิธิร่วมกุศลสมุทรปราการ',
            'ประธานโครงการ/ผู้อนุมัติ'
          ),
        ],
      }),
    ],
  });
}

function buildPhotoCell(
  width: number,
  img: NormalizedImage | null,
  title: string,
  caption: string | undefined,
  placeholder: string
): TableCell {
  const children: Paragraph[] = [];
  if (img) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 60 },
        children: [
          new ImageRun({
            type: img.type,
            data: img.data,
            transformation: { width: img.width, height: img.height },
          }),
        ],
      })
    );
  } else {
    children.push(
      p([tr(placeholder, { italics: true, size: 17, color: '94A3B8' })], {
        align: AlignmentType.CENTER,
        before: 520,
        after: 520,
      })
    );
  }

  children.push(
    p([tr(title, { bold: true, size: 18, color: '1E293B' })], {
      align: AlignmentType.CENTER,
      after: caption ? 20 : 0,
    })
  );

  if (caption) {
    children.push(
      p([tr(caption, { size: 16, color: '475569' })], {
        align: AlignmentType.CENTER,
        after: 0,
      })
    );
  }

  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
    borders: {
      top: SOLID_LIGHT_BORDER,
      bottom: SOLID_LIGHT_BORDER,
      left: SOLID_LIGHT_BORDER,
      right: SOLID_LIGHT_BORDER,
    },
    margins: { top: 90, bottom: 90, left: 90, right: 90 },
    verticalAlign: VerticalAlign.CENTER,
    children,
  });
}

function buildDocumentCell(
  width: number,
  slotLabel: string,
  placeholderLabel: string,
  subPlaceholder: string,
  docRecord: PatientRecord['documents'][number] | undefined,
  img: NormalizedImage | null
): TableCell {
  const statusText = docRecord ? '✓ แนบแล้ว' : 'ติดสำเนาจริง';
  const statusColor = docRecord ? '047857' : '94A3B8';

  const children: Paragraph[] = [
    p(
      [
        tr(slotLabel, { bold: true, size: 18 }),
        tr(`   [${statusText}]`, { bold: Boolean(docRecord), size: 16, color: statusColor }),
      ],
      { after: 50 }
    ),
  ];

  if (img) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 20, after: 50 },
        children: [
          new ImageRun({
            type: img.type,
            data: img.data,
            transformation: { width: img.width, height: img.height },
          }),
        ],
      })
    );
  } else if (docRecord) {
    children.push(
      p(
        [
          tr('📄 ไฟล์แนบอิเล็กทรอนิกส์ในระบบ', {
            bold: true,
            size: 17,
            color: '1D4ED8',
          }),
        ],
        { align: AlignmentType.CENTER, before: 240, after: 25 }
      ),
      p([tr(docRecord.fileName || docRecord.title || 'เอกสารแนบ', { size: 16, color: '334155' })], {
        align: AlignmentType.CENTER,
        after: 240,
      })
    );
  } else {
    children.push(
      p([tr(placeholderLabel, { size: 17, color: '64748B' })], {
        align: AlignmentType.CENTER,
        before: 250,
        after: 20,
      }),
      p([tr(subPlaceholder, { size: 15, color: '94A3B8' })], {
        align: AlignmentType.CENTER,
        after: 250,
      })
    );
  }

  children.push(
    p(
      [
        tr('รับรองสำเนาถูกต้อง: ...................................................', {
          size: 16,
          color: '64748B',
        }),
      ],
      { align: AlignmentType.CENTER, after: 0 }
    )
  );

  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
    borders: {
      top: SOLID_LIGHT_BORDER,
      bottom: SOLID_LIGHT_BORDER,
      left: SOLID_LIGHT_BORDER,
      right: SOLID_LIGHT_BORDER,
    },
    margins: { top: 80, bottom: 80, left: 90, right: 90 },
    verticalAlign: VerticalAlign.CENTER,
    children,
  });
}

export function ensureDocxFileName(
  fileName?: string,
  fallbackBase: string = 'SK04_patient'
): string {
  const clean = (fileName || fallbackBase || 'SK04_patient')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_');
  if (!clean) return 'SK04_patient.docx';
  return clean.toLowerCase().endsWith('.docx') ? clean : `${clean}.docx`;
}

/**
 * Generates an authentic ISO/IEC 29500 (.docx) Word document containing all 3 pages of Form สค.04
 * with explicit A4 Portrait page setup and section page breaks so Page 1 (Profile/Economics/Signatures),
 * Page 2 (Photos/GPS/QR), and Page 3 (4 Supporting Documents) stay cleanly separated automatically.
 */
export async function buildPatientWordBytes(patient: PatientRecord): Promise<Uint8Array> {
  const [logoImg, photo1Img, photo2Img, qrImg] = await Promise.all([
    loadImageToNormalizedBytes('/assets/aistudio/382492-Photoroom_4c9e02f3.png', 52, 52, 'png'),
    loadImageToNormalizedBytes(patient.photos?.[0]?.dataUrl, 290, 210, 'jpg'),
    loadImageToNormalizedBytes(patient.photos?.[1]?.dataUrl, 290, 210, 'jpg'),
    loadImageToNormalizedBytes(patient.qrCodeDataUrl, 145, 145, 'png'),
  ]);

  const idCardDoc = patient.documents?.find((d) => d.category === 'id_card');
  const houseRegDoc = patient.documents?.find((d) => d.category === 'house_reg');
  const disabilityDoc = patient.documents?.find((d) => d.category === 'disability_card');
  const medicalDoc = patient.documents?.find(
    (d) => d.category === 'medical_cert' || d.category === 'other'
  );

  const [idCardImg, houseRegImg, disabilityImg, medicalImg] = await Promise.all([
    idCardDoc?.fileType?.includes('image')
      ? loadImageToNormalizedBytes(idCardDoc.dataUrl, 260, 155, 'jpg')
      : Promise.resolve(null),
    houseRegDoc?.fileType?.includes('image')
      ? loadImageToNormalizedBytes(houseRegDoc.dataUrl, 260, 155, 'jpg')
      : Promise.resolve(null),
    disabilityDoc?.fileType?.includes('image')
      ? loadImageToNormalizedBytes(disabilityDoc.dataUrl, 260, 155, 'jpg')
      : Promise.resolve(null),
    medicalDoc?.fileType?.includes('image')
      ? loadImageToNormalizedBytes(medicalDoc.dataUrl, 260, 155, 'jpg')
      : Promise.resolve(null),
  ]);

  const idAddr = patient.idAddress || {
    houseNo: '-',
    moo: '-',
    trok: '-',
    soi: '-',
    road: '-',
    subdistrict: '-',
    district: '-',
    province: '-',
  };
  const curAddr = patient.currentAddress || {
    houseNo: '-',
    buildingVillage: '-',
    trok: '-',
    soi: '-',
    road: '-',
    subdistrict: '-',
    district: '-',
    province: '-',
  };

  const effectiveStatusDate = getEffectiveStatusDate(patient);
  const statusDateLabel = getStatusDateLabel(patient.status);
  const isArchivedStatus =
    patient.status === 'deceased' ||
    patient.status === 'moved' ||
    patient.status === 'rejected';

  const statusNoticeBanner: Array<Paragraph | Table> = [];
  if (isArchivedStatus) {
    const noticeFill =
      patient.status === 'deceased'
        ? 'FEE2E2'
        : patient.status === 'moved'
        ? 'FEF3C7'
        : 'F1F5F9';
    const noticeColor =
      patient.status === 'deceased'
        ? 'B91C1C'
        : patient.status === 'moved'
        ? 'B45309'
        : '334155';
    statusNoticeBanner.push(
      new Table({
        width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [CONTENT_WIDTH_TWIP],
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: noticeFill, color: 'auto' },
                borders: {
                  top: SOLID_LIGHT_BORDER,
                  bottom: SOLID_LIGHT_BORDER,
                  left: SOLID_LIGHT_BORDER,
                  right: SOLID_LIGHT_BORDER,
                },
                margins: { top: 45, bottom: 45, left: 100, right: 100 },
                children: [
                  p(
                    [
                      tr(`สถานะทะเบียนประวัติ: ${getPatientStatusLabel(patient.status)}`, {
                        bold: true,
                        size: 18,
                        color: noticeColor,
                      }),
                      ...(effectiveStatusDate
                        ? [
                            tr(` • ${statusDateLabel}: ${formatThaiDate(effectiveStatusDate)}`, {
                              bold: true,
                              size: 17,
                              color: noticeColor,
                            }),
                          ]
                        : []),
                      ...(patient.statusReason
                        ? [tr(` • เหตุผล: ${patient.statusReason}`, { size: 17, color: noticeColor })]
                        : []),
                    ],
                    { align: AlignmentType.CENTER, after: 0 }
                  ),
                ],
              }),
            ],
          }),
        ],
      })
    );
  }

  // ==================== PAGE 1 CHILDREN ====================
  const page1Children: Array<Paragraph | Table> = [
    buildPage1HeaderTable(patient, logoImg),
    p([tr('ประวัติผู้ป่วยยากไร้', { bold: true, underline: true, size: 22 })], {
      align: AlignmentType.CENTER,
      before: 70,
      after: 50,
    }),
    ...statusNoticeBanner,
    labeledLine(
      [
        { label: 'วันที่รับเข้าโครงการ:', value: formatThaiDate(patient.admissionDate) },
        {
          label: 'สถานะ:',
          value:
            isArchivedStatus && effectiveStatusDate
              ? `${getPatientStatusLabel(patient.status)} (${statusDateLabel}: ${formatThaiDate(effectiveStatusDate)})`
              : getPatientStatusLabel(patient.status),
          boldValue: true,
        },
      ],
      18,
      25
    ),
    labeledLine(
      [
        {
          label: 'ชื่อ-สกุล:',
          value: `${patient.title || ''} ${patient.fullName || '-'}`.trim(),
        },
        { label: 'อายุ:', value: `${patient.age ?? 0} ปี` },
        { label: 'เกิดวันที่:', value: formatThaiDate(patient.birthDate) },
      ],
      18,
      25
    ),
    labeledLine(
      [
        {
          label: 'เลขที่บัตรประจำตัวประชาชน:',
          value: formatNationalId(patient.nationalId) || '-',
          boldValue: true,
        },
      ],
      18,
      25
    ),
    labeledLine(
      [
        { label: 'เบอร์โทรศัพท์ผู้ป่วย:', value: formatPhone(patient.phone) || '-' },
        {
          label: 'ผู้ประสานงาน/ผู้ดูแล:',
          value: `${patient.caregiverName || '-'}${
            patient.caregiverRelation ? ` (${patient.caregiverRelation})` : ''
          }${patient.caregiverPhone ? ` โทร ${formatPhone(patient.caregiverPhone)}` : ''}`,
        },
      ],
      18,
      25
    ),
    p(
      [
        tr('ที่อยู่ตามบัตรประชาชน: ', { bold: true, size: 18 }),
        tr(
          `เลขที่ ${idAddr.houseNo || '-'} ม.${idAddr.moo || '-'} ตรอก ${idAddr.trok || '-'} ซอย ${idAddr.soi || '-'} ถนน ${idAddr.road || '-'} ตำบล ${idAddr.subdistrict || '-'} อำเภอ ${idAddr.district || '-'} จังหวัด ${idAddr.province || '-'}`,
          { size: 18 }
        ),
      ],
      { after: 25 }
    ),
    p(
      [
        tr('ที่อยู่ปัจจุบัน: ', { bold: true, size: 18 }),
        tr(
          `${patient.isSameAddress ? '(ที่อยู่เดียวกันกับบัตรประชาชน/ทะเบียนบ้าน) ' : ''}เลขที่ ${curAddr.houseNo || '-'} ตึก/อาคาร/หมู่บ้าน ${curAddr.buildingVillage || '-'} ตรอก ${curAddr.trok || '-'} ซอย ${curAddr.soi || '-'} ถนน ${curAddr.road || '-'} ตำบล ${curAddr.subdistrict || '-'} อำเภอ ${curAddr.district || '-'} จังหวัด ${curAddr.province || '-'}`,
          { size: 18 }
        ),
      ],
      { after: 25 }
    ),
    p(
      [
        tr('ระดับการเจ็บป่วย: ', { bold: true, size: 18 }),
        tr(getMobilityLabel(patient.mobilityLevel), {
          bold: true,
          underline: true,
          size: 18,
        }),
        tr('  •  ', { size: 18 }),
        tr('โรคประจำตัว/อาการเจ็บป่วย: ', { bold: true, size: 18 }),
        tr(
          `${patient.chronicDiseases || '-'}${
            patient.symptomsDetail ? ` (${patient.symptomsDetail})` : ''
          }`,
          { size: 18 }
        ),
      ],
      { after: 25 }
    ),
    labeledLine(
      [
        {
          label: 'บัตรประจำตัวผู้พิการ:',
          value: patient.disabilityCard?.hasCard
            ? `${patient.disabilityCard.type || 'ประเภท 3'} เลขที่: ${
                patient.disabilityCard.cardNumber || '-'
              }`
            : 'ไม่มีบัตรประจำตัวผู้พิการ',
        },
        {
          label: 'สมาชิกในครอบครัว:',
          value: `${patient.familyMembersTotal ?? 0} คน (ชาย ${
            patient.familyMembersMale ?? 0
          }, หญิง ${patient.familyMembersFemale ?? 0})`,
        },
      ],
      18,
      45
    ),
    p([tr('สภาพเศรษฐกิจครอบครัว:', { bold: true, size: 18 })], { after: 30 }),
    buildEconomicsTable(patient),
    ...(patient.economicNote
      ? [
          p(
            [
              tr(`* หมายเหตุเศรษฐกิจ: ${patient.economicNote}`, {
                italics: true,
                size: 17,
                color: '334155',
              }),
            ],
            { before: 25, after: 45 }
          ),
        ]
      : [p([tr('', { size: 8 })], { after: 30 })]),
    buildReliefBoxTable(patient),
    ...(patient.socialWorkerOpinion || patient.vulnerabilityScore
      ? [
          p([tr('', { size: 8 })], { after: 25 }),
          new Table({
            width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
            layout: TableLayoutType.FIXED,
            columnWidths: [CONTENT_WIDTH_TWIP],
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
                    shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                    borders: {
                      top: SOLID_LIGHT_BORDER,
                      bottom: SOLID_LIGHT_BORDER,
                      left: SOLID_LIGHT_BORDER,
                      right: SOLID_LIGHT_BORDER,
                    },
                    margins: { top: 45, bottom: 45, left: 90, right: 90 },
                    children: [
                      p(
                        [
                          tr('การประเมิน 4 มิติ & ความเห็นเจ้าหน้าที่ฝ่ายสังคมสงเคราะห์:', {
                            bold: true,
                            size: 17,
                          }),
                          tr(
                            `   ดัชนีความเปราะบาง: ${patient.vulnerabilityScore ?? 0}/100 (${
                              patient.vulnerabilityLevel || 'เปราะบางปานกลาง'
                            })`,
                            { bold: true, size: 16, color: '1E293B' }
                          ),
                        ],
                        { after: 20 }
                      ),
                      p(
                        [
                          tr(
                            patient.socialWorkerOpinion ||
                              'เห็นสมควรรับเข้าโครงการเพื่อสงเคราะห์สิ่งของยังชีพประจำเดือน',
                            { size: 17, color: '1E293B' }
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
        ]
      : []),
    p([tr('', { size: 10 })], { after: 35 }),
    buildPage1SignaturesTable(patient),
  ];

  // ==================== PAGE 2 CHILDREN ====================
  const halfW = Math.floor(CONTENT_WIDTH_TWIP / 2);
  const rightHalfW = CONTENT_WIDTH_TWIP - halfW;
  const qrColW = Math.round(CONTENT_WIDTH_TWIP * 0.42);
  const gpsColW = CONTENT_WIDTH_TWIP - qrColW;

  const mapsLinkRuns: Array<TextRun | ExternalHyperlink> = patient.googleMapsUrl
    ? [
        new ExternalHyperlink({
          link: patient.googleMapsUrl,
          children: [
            new TextRun({
              text: patient.googleMapsUrl,
              style: 'Hyperlink',
              size: 16,
              font: FONT_FAMILY,
              color: '1D4ED8',
              underline: {},
            }),
          ],
        }),
      ]
    : [tr('-', { size: 17, color: '64748B' })];

  const page2Children: Array<Paragraph | Table> = [
    buildCompactSubHeaderTable(
      'ภาพผู้ป่วย/บ้านผู้ป่วย/พิกัดบ้านผู้ป่วย',
      2,
      patient.code,
      logoImg
    ),
    p(
      [
        tr('ผู้ป่วย: ', { bold: true, size: 19 }),
        tr(`${patient.title || ''} ${patient.fullName || '-'}`, { size: 19 }),
        tr('  |  ', { size: 19, color: '64748B' }),
        tr('ที่อยู่: ', { bold: true, size: 19 }),
        tr(
          `เลขที่ ${curAddr.houseNo || '-'} ต.${curAddr.subdistrict || '-'} อ.${curAddr.district || '-'} จ.${curAddr.province || '-'}`,
          { size: 19 }
        ),
      ],
      { before: 100, after: 120 }
    ),
    new Table({
      width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      columnWidths: [halfW, rightHalfW],
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            buildPhotoCell(
              halfW,
              photo1Img,
              'ภาพถ่ายผู้ป่วย / อาการเจ็บป่วย',
              patient.photos?.[0]?.caption,
              '[พื้นที่ติดภาพถ่ายผู้ป่วย / อาการเจ็บป่วย]'
            ),
            buildPhotoCell(
              rightHalfW,
              photo2Img,
              'ภาพสภาพบ้าน / สภาพแวดล้อมที่อยู่อาศัย',
              patient.photos?.[1]?.caption,
              '[พื้นที่ติดภาพบ้าน / ทางเข้าที่อยู่อาศัย]'
            ),
          ],
        }),
      ],
    }),
    p([tr('', { size: 12 })], { after: 120 }),
    new Table({
      width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      columnWidths: [qrColW, gpsColW],
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              columnSpan: 2,
              width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              borders: {
                top: SOLID_THICK_BORDER,
                bottom: SOLID_LIGHT_BORDER,
                left: SOLID_THICK_BORDER,
                right: SOLID_THICK_BORDER,
              },
              margins: { top: 70, bottom: 70, left: 110, right: 110 },
              children: [
                p(
                  [
                    tr('พิกัดบ้านผู้ป่วย (GPS) และ QR Code สำหรับนำทาง Google Maps', {
                      bold: true,
                      size: 19,
                    }),
                    tr('   (สแกนด้วยกล้องมือถือเพื่อเปิดแผนที่)', {
                      size: 16,
                      color: '1D4ED8',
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
              width: { size: qrColW, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'FFFFFF', color: 'auto' },
              borders: {
                top: SOLID_LIGHT_BORDER,
                bottom: SOLID_THICK_BORDER,
                left: SOLID_THICK_BORDER,
                right: SOLID_LIGHT_BORDER,
              },
              margins: { top: 120, bottom: 120, left: 100, right: 100 },
              verticalAlign: VerticalAlign.CENTER,
              children: [
                ...(qrImg
                  ? [
                      new Paragraph({
                        alignment: AlignmentType.CENTER,
                        spacing: { before: 20, after: 60 },
                        children: [
                          new ImageRun({
                            type: qrImg.type,
                            data: qrImg.data,
                            transformation: { width: qrImg.width, height: qrImg.height },
                          }),
                        ],
                      }),
                    ]
                  : [
                      p([tr('ยังไม่ได้ระบุพิกัด GPS', { size: 17, color: '94A3B8' })], {
                        align: AlignmentType.CENTER,
                        before: 350,
                        after: 350,
                      }),
                    ]),
                p([tr('Google Maps พิกัดบ้านผู้ป่วย', { bold: true, size: 16, color: '334155' })], {
                  align: AlignmentType.CENTER,
                  after: 0,
                }),
              ],
            }),
            new TableCell({
              width: { size: gpsColW, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              borders: {
                top: SOLID_LIGHT_BORDER,
                bottom: SOLID_THICK_BORDER,
                left: SOLID_LIGHT_BORDER,
                right: SOLID_THICK_BORDER,
              },
              margins: { top: 120, bottom: 120, left: 120, right: 120 },
              verticalAlign: VerticalAlign.CENTER,
              children: [
                labeledLine(
                  [
                    {
                      label: 'พิกัดละติจูด (Lat):',
                      value: patient.latitude ? patient.latitude.toFixed(6) : '-',
                    },
                  ],
                  19,
                  40
                ),
                labeledLine(
                  [
                    {
                      label: 'พิกัดลองจิจูด (Lng):',
                      value: patient.longitude ? patient.longitude.toFixed(6) : '-',
                    },
                  ],
                  19,
                  40
                ),
                p([tr('ลิงก์ Google Maps:', { bold: true, size: 18 })], { after: 20 }),
                p(mapsLinkRuns, { after: 60 }),
                p([tr('จุดสังเกตและเส้นทางเข้าบ้าน:', { bold: true, size: 18 })], {
                  after: 30,
                }),
                p(
                  [
                    tr(patient.landmarkNote || 'ไม่มีข้อมูลจุดสังเกต', {
                      size: 18,
                      color: '1E293B',
                    }),
                  ],
                  { after: 0 }
                ),
              ],
            }),
          ],
        }),
      ],
    }),
    p(
      [
        tr(
          'เอกสารโครงการใจถึงใจช่วยผู้ป่วยติดเตียงและยากไร้ มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂)',
          { size: 16, color: '64748B' }
        ),
      ],
      { align: AlignmentType.CENTER, before: 240, after: 0 }
    ),
  ];

  // ==================== PAGE 3 CHILDREN ====================
  const checklistMark = (hasDoc: boolean) => (hasDoc ? '[✓]' : '[  ]');
  const hasIdCard = Boolean(idCardDoc);
  const hasHouseReg = Boolean(houseRegDoc);
  const hasDisability = Boolean(disabilityDoc);
  const hasMedical = Boolean(medicalDoc);

  const page3Children: Array<Paragraph | Table> = [
    buildCompactSubHeaderTable('เอกสารประกอบของผู้ป่วย', 3, patient.code, logoImg),
    p(
      [
        tr('ผู้ป่วย: ', { bold: true, size: 19 }),
        tr(`${patient.title || ''} ${patient.fullName || '-'}`, { size: 19 }),
        tr('  |  ', { size: 19, color: '64748B' }),
        tr('เลขประจำตัวประชาชน: ', { bold: true, size: 19 }),
        tr(formatNationalId(patient.nationalId) || '-', { size: 19 }),
      ],
      { before: 90, after: 90 }
    ),
    new Table({
      width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      columnWidths: [halfW, rightHalfW],
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              columnSpan: 2,
              width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              borders: {
                top: SOLID_DARK_BORDER,
                left: SOLID_DARK_BORDER,
                right: SOLID_DARK_BORDER,
                bottom: NO_BORDER,
              },
              margins: { top: 65, bottom: 25, left: 100, right: 100 },
              children: [
                p(
                  [
                    tr('รายการเอกสารหลักฐานสำคัญ 4 รายการ (ตรวจสอบความถูกต้อง):', {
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
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: halfW, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              borders: {
                top: NO_BORDER,
                left: SOLID_DARK_BORDER,
                right: NO_BORDER,
                bottom: NO_BORDER,
              },
              margins: { top: 20, bottom: 20, left: 100, right: 60 },
              children: [
                p(
                  [
                    tr(`${checklistMark(hasIdCard)} `, { bold: true, size: 18 }),
                    tr('1. สำเนาบัตรประจำตัวประชาชน', { size: 18 }),
                  ],
                  { after: 0 }
                ),
              ],
            }),
            new TableCell({
              width: { size: rightHalfW, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              borders: {
                top: NO_BORDER,
                left: NO_BORDER,
                right: SOLID_DARK_BORDER,
                bottom: NO_BORDER,
              },
              margins: { top: 20, bottom: 20, left: 60, right: 100 },
              children: [
                p(
                  [
                    tr(`${checklistMark(hasHouseReg)} `, { bold: true, size: 18 }),
                    tr('2. สำเนาทะเบียนบ้าน', { size: 18 }),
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
              width: { size: halfW, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              borders: {
                top: NO_BORDER,
                left: SOLID_DARK_BORDER,
                right: NO_BORDER,
                bottom: SOLID_DARK_BORDER,
              },
              margins: { top: 20, bottom: 65, left: 100, right: 60 },
              children: [
                p(
                  [
                    tr(`${checklistMark(hasDisability)} `, { bold: true, size: 18 }),
                    tr('3. สำเนาสมุด/บัตรประจำตัวคนพิการ', { size: 18 }),
                  ],
                  { after: 0 }
                ),
              ],
            }),
            new TableCell({
              width: { size: rightHalfW, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              borders: {
                top: NO_BORDER,
                left: NO_BORDER,
                right: SOLID_DARK_BORDER,
                bottom: SOLID_DARK_BORDER,
              },
              margins: { top: 20, bottom: 65, left: 60, right: 100 },
              children: [
                p(
                  [
                    tr(`${checklistMark(hasMedical)} `, { bold: true, size: 18 }),
                    tr('4. ใบรับรองแพทย์ / ประวัติการรักษา', { size: 18 }),
                  ],
                  { after: 0 }
                ),
              ],
            }),
          ],
        }),
      ],
    }),
    p([tr('', { size: 10 })], { after: 80 }),
    new Table({
      width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      columnWidths: [halfW, rightHalfW],
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            buildDocumentCell(
              halfW,
              '1. สำเนาบัตรประจำตัวประชาชน',
              'ช่องสำหรับติดสำเนาบัตรประชาชน',
              '(พร้อมรับรองสำเนาถูกต้อง)',
              idCardDoc,
              idCardImg
            ),
            buildDocumentCell(
              rightHalfW,
              '2. สำเนาทะเบียนบ้าน',
              'ช่องสำหรับติดสำเนาทะเบียนบ้าน',
              '(พร้อมรับรองสำเนาถูกต้อง)',
              houseRegDoc,
              houseRegImg
            ),
          ],
        }),
        new TableRow({
          cantSplit: true,
          children: [
            buildDocumentCell(
              halfW,
              '3. สำเนาสมุด/บัตรคนพิการ',
              'ช่องสำหรับติดสำเนาบัตรคนพิการ',
              '(หากมี / พร้อมรับรองสำเนาถูกต้อง)',
              disabilityDoc,
              disabilityImg
            ),
            buildDocumentCell(
              rightHalfW,
              '4. ใบรับรองแพทย์ / ประวัติการรักษา',
              'ช่องสำหรับติดใบรับรองแพทย์',
              '(หรือเอกสารรับรองจากผู้นำชุมชน)',
              medicalDoc,
              medicalImg
            ),
          ],
        }),
      ],
    }),
    p([tr('', { size: 12 })], { after: 90 }),
    new Table({
      width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      columnWidths: [CONTENT_WIDTH_TWIP],
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: CONTENT_WIDTH_TWIP, type: WidthType.DXA },
              borders: {
                top: SOLID_THICK_BORDER,
                bottom: DOTTED_BORDER,
                left: NO_BORDER,
                right: NO_BORDER,
              },
              margins: { top: 90, bottom: 70, left: 40, right: 40 },
              children: [
                p(
                  [
                    tr(
                      'แบบฟอร์ม สค.04 ได้รับการตรวจสอบและรับรองความถูกต้องโดย มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂)',
                      { bold: true, size: 18 }
                    ),
                  ],
                  { align: AlignmentType.CENTER, after: 45 }
                ),
                p(
                  [
                    tr('ผู้ตรวจสอบเอกสาร: ', { size: 17, color: '475569' }),
                    tr(patient.interviewerName || 'เจ้าหน้าที่ฝ่ายสังคมสงเคราะห์', {
                      bold: true,
                      size: 17,
                    }),
                    tr(
                      '     ลงชื่อ: .......................................... ผู้ตรวจสอบ     ',
                      { size: 17, color: '475569' }
                    ),
                    tr('วันที่จัดพิมพ์: ', { size: 17, color: '475569' }),
                    tr(formatThaiDate(new Date().toISOString().slice(0, 10)), {
                      bold: true,
                      size: 17,
                    }),
                  ],
                  { align: AlignmentType.CENTER, after: 35 }
                ),
                p(
                  [
                    tr(
                      'มูลนิธิร่วมกุศลสมุทรปราการ (北欖天德善堂) • 57/1 ซอยท้ายบ้าน 17 (ซอยมูลนิธิ) ถนนท้ายบ้าน ตำบลปากน้ำ อำเภอเมืองสมุทรปราการ จังหวัดสมุทรปราการ 10270 โทร.02 175 8668, 02 175 8789',
                      { size: 14, color: '64748B' }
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
  ];

  const doc = new Document({
    creator: 'BD-Care Medical & Social Care System',
    title: `แบบ สค.04 - ${patient.code} ${patient.fullName}`,
    description: 'ประวัติผู้ป่วยยากไร้และติดเตียง มูลนิธิร่วมกุศลสมุทรปราการ (แบบ สค.04 ครบ 3 หน้า)',
    styles: {
      default: {
        document: {
          run: {
            font: FONT_FAMILY,
            size: 19,
            color: '0F172A',
          },
        },
      },
    },
    sections: [
      {
        properties: buildSectionPageProps(),
        children: page1Children,
      },
      {
        properties: buildSectionPageProps(),
        children: page2Children,
      },
      {
        properties: buildSectionPageProps(),
        children: page3Children,
      },
    ],
  });

  return Packer.pack(doc, 'uint8array');
}

export async function exportPatientToWord(
  patient: PatientRecord
): Promise<{ ok: boolean; fileName?: string; error?: string }> {
  try {
    const bytes = await buildPatientWordBytes(patient);
    if (!bytes || bytes.length < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      return {
        ok: false,
        error: 'ไม่สามารถสร้างโครงสร้างไฟล์ Word (.docx) ได้อย่างสมบูรณ์',
      };
    }

    const ab = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(ab).set(bytes);
    const blob = new Blob([ab], { type: DOCX_MIME });

    const fileName = ensureDocxFileName(
      `SK04_${patient.code || 'patient'}_${patient.fullName || ''}`
    );
    triggerBlobDownload(blob, fileName);
    return { ok: true, fileName };
  } catch (err) {
    console.error('Export patient Word error:', err);
    return {
      ok: false,
      error: 'เกิดข้อผิดพลาดในการสร้างไฟล์ Word กรุณาลองใหม่อีกครั้ง',
    };
  }
}
