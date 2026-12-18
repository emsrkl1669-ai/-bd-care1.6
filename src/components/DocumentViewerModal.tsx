import React, { useEffect, useState } from 'react';
import { X, Download, FileText, Image as ImageIcon, AlertTriangle, ExternalLink } from 'lucide-react';
import { useUiFeedback } from './UiFeedback';
import { downloadDocumentSafely, preparePdfBlobFromDataUrl } from '../utils/pdf';

export interface ViewerDocumentLike {
  id: string;
  title?: string;
  fileName: string;
  fileType: string;
  dataUrl: string;
  fileSize?: number;
  uploadDate?: string;
}

interface DocumentViewerModalProps {
  document: ViewerDocumentLike | null;
  isOpen: boolean;
  onClose: () => void;
}

export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({
  document,
  isOpen,
  onClose,
}) => {
  const { showToast } = useUiFeedback();
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isCheckingPdf, setIsCheckingPdf] = useState(false);

  const isPdf = Boolean(
    document &&
      (document.fileType?.toLowerCase().includes('pdf') ||
        document.fileName?.toLowerCase().endsWith('.pdf') ||
        document.dataUrl?.toLowerCase().startsWith('data:application/pdf'))
  );
  const isImage = Boolean(
    document &&
      (document.fileType?.toLowerCase().includes('image') ||
        /\.(jpg|jpeg|png|webp|gif)$/i.test(document.fileName || ''))
  );

  useEffect(() => {
    if (!isOpen || !document || !isPdf || !document.dataUrl) {
      setPdfBlobUrl(null);
      setPdfPageCount(null);
      setPdfError(null);
      setIsCheckingPdf(false);
      return;
    }

    let revoked = false;
    let createdUrl: string | null = null;
    setIsCheckingPdf(true);
    setPdfError(null);

    preparePdfBlobFromDataUrl(document.dataUrl)
      .then((res) => {
        if (revoked) return;
        if (!res.valid) {
          setPdfBlobUrl(null);
          setPdfPageCount(null);
          setPdfError(res.error || 'ไฟล์ PDF ไม่สมบูรณ์หรืออาจเสียหาย');
          return;
        }
        createdUrl = URL.createObjectURL(res.blob);
        setPdfBlobUrl(createdUrl);
        setPdfPageCount(res.pageCount ?? null);
      })
      .finally(() => {
        if (!revoked) setIsCheckingPdf(false);
      });

    return () => {
      revoked = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [isOpen, document, isPdf]);

  if (!isOpen || !document) return null;

  const handleDownload = async () => {
    const result = await downloadDocumentSafely(document);
    if (!result.ok) {
      showToast(result.error || 'ไม่สามารถดาวน์โหลดไฟล์ได้', 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-2 sm:p-4">
      <div className="bg-white rounded-2xl overflow-hidden max-w-5xl w-full max-h-[92dvh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {isPdf ? (
              <FileText className="w-5 h-5 text-red-400 shrink-0" />
            ) : (
              <ImageIcon className="w-5 h-5 text-blue-400 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-sm truncate">{document.title || document.fileName}</h3>
                {isPdf && pdfPageCount !== null && (
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 px-1.5 py-0.5 rounded font-semibold shrink-0">
                    PDF สมบูรณ์ ({pdfPageCount} หน้า)
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {document.fileName}
                {document.uploadDate ? ` • ${document.uploadDate}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isPdf && pdfBlobUrl && (
              <a
                href={pdfBlobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-xs font-medium rounded-lg transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">เปิดแท็บใหม่</span>
              </a>
            )}
            {document.dataUrl && !pdfError && (
              <button
                type="button"
                onClick={handleDownload}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                ดาวน์โหลด
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Viewer Content */}
        <div className="flex-1 bg-slate-100 overflow-auto flex items-center justify-center p-2.5 sm:p-4 min-h-[260px] sm:min-h-[400px]">
          {isImage ? (
            document.dataUrl ? (
              <img
                src={document.dataUrl}
                alt={document.title || document.fileName}
                className="max-h-[75dvh] max-w-full object-contain rounded-lg shadow-md bg-white"
              />
            ) : (
              <div className="text-center p-8 text-slate-500">
                <ImageIcon className="w-12 h-12 mx-auto text-slate-400 mb-2" />
                <p>ไม่พบข้อมูลรูปภาพตัวอย่าง</p>
              </div>
            )
          ) : isPdf ? (
            isCheckingPdf ? (
              <div className="text-center p-8 text-slate-600 text-sm">
                กำลังตรวจสอบความสมบูรณ์ของไฟล์ PDF...
              </div>
            ) : pdfError ? (
              <div className="text-center p-8 bg-white rounded-xl shadow-xs border border-red-200 max-w-md">
                <AlertTriangle className="w-12 h-12 mx-auto text-red-500 mb-3" />
                <h4 className="font-semibold text-slate-900 mb-1">ไม่สามารถเปิดไฟล์ PDF นี้ได้</h4>
                <p className="text-xs text-red-700 mb-2">{pdfError}</p>
                <p className="text-[11px] text-slate-500">
                  กรุณาอัปโหลดไฟล์ PDF ต้นฉบับที่สมบูรณ์ใหม่อีกครั้ง
                </p>
              </div>
            ) : pdfBlobUrl ? (
              <iframe
                src={pdfBlobUrl}
                title={document.title || document.fileName}
                className="w-full h-[70vh] rounded-lg border border-slate-300 bg-white"
              />
            ) : (
              <div className="text-center p-8 bg-white rounded-xl shadow-xs border border-slate-200 max-w-sm">
                <FileText className="w-16 h-16 mx-auto text-red-500 mb-3" />
                <h4 className="font-semibold text-slate-800 mb-1">{document.title || document.fileName}</h4>
                <p className="text-xs text-slate-500 mb-4">{document.fileName}</p>
                <p className="text-[11px] text-amber-700">ไม่พบข้อมูลไฟล์ในหน่วยความจำ</p>
              </div>
            )
          ) : (
            <div className="text-center p-8 text-slate-500">
              <FileText className="w-12 h-12 mx-auto text-slate-400 mb-2" />
              <p>ไฟล์นามสกุลนี้ไม่สามารถเปิดพรีวิวในเบราว์เซอร์ได้</p>
              <button
                type="button"
                onClick={handleDownload}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-xs rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                ดาวน์โหลดไฟล์
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
