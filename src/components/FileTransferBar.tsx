import React, { useState } from 'react';
import { Download, Upload, FileSpreadsheet, Eye, ChevronUp, Lock } from 'lucide-react';
import type { SampleRow } from '../utils/sampleExamples';

export function FileTransferBar({
  title,
  formatHint,
  templateLabel = 'Download Template (.xlsx)',
  uploadLabel = 'Upload Berkas (.xlsx/.csv)',
  onDownloadTemplate,
  onUploadFile,
  canUpload = true,
  uploading = false,
  sampleRows,
  readOnlyNotice,
}: {
  title: string;
  formatHint: string;
  templateLabel?: string;
  uploadLabel?: string;
  onDownloadTemplate: () => void;
  onUploadFile?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  canUpload?: boolean;
  uploading?: boolean;
  sampleRows?: SampleRow[];
  readOnlyNotice?: string | null;
}) {
  const [showSample, setShowSample] = useState(false);
  const sampleHeaders = sampleRows && sampleRows.length > 0 ? Object.keys(sampleRows[0]) : [];

  return (
    <div className="bg-white/95 border border-slate-200 rounded-xl px-4 py-3 space-y-3 no-print">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="p-2 rounded-lg bg-[#0284C7]/10 text-[#0284C7] shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-[#17325C]">{title}</div>
            <div className="text-[11px] text-slate-600 mt-0.5">{formatHint}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {sampleRows && sampleRows.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSample((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              {showSample ? <ChevronUp className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showSample ? 'Tutup Contoh' : 'Lihat Contoh Pengisian'}
            </button>
          )}

          <button
            type="button"
            onClick={onDownloadTemplate}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#0284C7]" />
            {templateLabel}
          </button>

          {canUpload && onUploadFile && (
            <label className="px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Mengunggah...' : uploadLabel}
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                disabled={uploading}
                onChange={onUploadFile}
                className="hidden"
              />
            </label>
          )}
        </div>
      </div>

      {readOnlyNotice && (
        <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          <span>{readOnlyNotice}</span>
        </div>
      )}

      {showSample && sampleRows && sampleRows.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-2">
          <div className="text-[11px] font-bold text-[#7C3E1D]">
            Contoh Pengisian Format Resmi (juga tersedia pada sheet “Contoh Pengisian” di file .xlsx):
          </div>
          <div className="overflow-x-auto melverse-scroll bg-white border border-slate-200 rounded-lg">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                  {sampleHeaders.map((h) => (
                    <th key={h} className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap border-r border-slate-200 last:border-r-0">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sampleRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {sampleHeaders.map((h) => (
                      <td key={h} className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap border-r border-slate-100 last:border-r-0">
                        {row[h] === '' || row[h] === undefined ? '—' : String(row[h])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
