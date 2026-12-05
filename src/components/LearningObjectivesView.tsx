import React, { useEffect, useRef, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Save, Download, FileText, CheckCircle2, Target } from 'lucide-react';
import { apiFetch, registerAutoSaveFlusher } from '../utils/api';
import {
  downloadLearningObjectivesTemplateExcel,
  exportLearningObjectivesExcel,
  pickCell,
  readSpreadsheetRows,
} from '../utils/excelTransfer';
import { canEditSubject, getSubjectAccessNotice } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import { FileTransferBar } from './FileTransferBar';
import type {
  AuthUser,
  Meeting,
  SchoolClass,
  SchoolSettings,
  Semester,
  Subject,
} from '../types/melverse';

export function LearningObjectivesView({
  user,
  classes,
  subjects,
  semesters,
  settings,
  subjectId,
  classId,
  semesterId,
  academicYearId,
  onSelectSubject,
  onSelectClass,
  embedded = false,
  onSavedMeetings,
}: {
  user: AuthUser;
  classes: SchoolClass[];
  subjects: Subject[];
  semesters?: Semester[];
  settings?: SchoolSettings;
  subjectId: number;
  classId: number;
  semesterId: number;
  academicYearId: number;
  onSelectSubject: (id: number) => void;
  onSelectClass: (id: number) => void;
  embedded?: boolean;
  onSavedMeetings?: () => void;
}) {
  const canEdit = canEditSubject(user, subjectId);
  const subjectLockNotice = getSubjectAccessNotice(user, subjects, subjectId);
  const [rows, setRows] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [applyAllClasses, setApplyAllClasses] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'dirty' | 'saving' | 'saved'>('idle');
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const rowsRef = useRef<Meeting[]>([]);
  const dirtyRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ctxRef = useRef({
    classId,
    subjectId,
    semesterId,
    academicYearId,
    applyAllClasses,
    canEdit,
  });
  ctxRef.current = {
    classId,
    subjectId,
    semesterId,
    academicYearId,
    applyAllClasses,
    canEdit,
  };

  const activeSubject = subjects.find((s) => s.id === subjectId);
  const activeClass = classes.find((c) => c.id === classId);
  const activeSemester = semesters?.find((s) => s.id === semesterId);

  const notify = (ok: boolean, text: string) => {
    setBanner({ ok, text });
    setTimeout(() => setBanner(null), 4500);
  };

  const flushMeetings = async (force = false) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const ctx = ctxRef.current;
    const entries = rowsRef.current;
    if (!ctx.canEdit || entries.length === 0) return;
    if (!force && !dirtyRef.current) return;

    dirtyRef.current = false;
    setAutoSaveStatus('saving');
    try {
      await apiFetch<{ saved: number; classCount: number }>('/api/learning-objectives', {
        method: 'POST',
        body: JSON.stringify({
          class_id: ctx.classId,
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
          apply_to_all_classes: ctx.applyAllClasses,
          entries,
        }),
      });
      setAutoSaveStatus('saved');
      onSavedMeetings?.();
    } catch (err) {
      dirtyRef.current = true;
      setAutoSaveStatus('dirty');
      notify(false, `Auto-save TP gagal: ${(err as Error).message}`);
    }
  };

  const scheduleAutoSave = () => {
    dirtyRef.current = true;
    setAutoSaveStatus('dirty');
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      void flushMeetings();
    }, 600);
  };

  useEffect(() => {
    return registerAutoSaveFlusher(() => flushMeetings());
  }, []);

  const loadMeetings = async () => {
    setLoading(true);
    try {
      const q = `class_id=${classId}&subject_id=${subjectId}&semester_id=${semesterId}&academic_year_id=${academicYearId}`;
      const data = await apiFetch<Meeting[]>(`/api/learning-objectives?${q}`);
      dirtyRef.current = false;
      rowsRef.current = data;
      setRows(data);
      setAutoSaveStatus('idle');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMeetings();
    return () => {
      void flushMeetings();
    };
  }, [classId, subjectId, semesterId, academicYearId]);

  const handleSaveAll = async () => {
    if (!canEdit) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setSaving(true);
    dirtyRef.current = false;
    try {
      const res = await apiFetch<{ saved: number; classCount: number }>('/api/learning-objectives', {
        method: 'POST',
        body: JSON.stringify({
          class_id: classId,
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          apply_to_all_classes: applyAllClasses,
          entries: rows,
        }),
      });
      setAutoSaveStatus('saved');
      notify(
        true,
        `Tujuan Pembelajaran 20 pertemuan berhasil disimpan (${res.classCount > 1 ? `${res.classCount} kelas` : `Kelas ${activeClass?.name || ''}`}).`
      );
      onSavedMeetings?.();
      loadMeetings();
    } catch (err) {
      dirtyRef.current = true;
      notify(false, (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const raw = await readSpreadsheetRows(file);
      if (raw.length === 0) {
        notify(false, 'Berkas kosong atau format baris tidak terbaca.');
        return;
      }

      const mapped = raw.map((r, idx) => {
        const meetingRaw =
          pickCell(r, 'Pertemuan Ke', 'Kode Pertemuan', 'Pertemuan', 'No', 'meeting_number') || String(idx + 1);
        return {
          meeting_number: meetingRaw,
          meeting_date: pickCell(r, 'Tanggal', 'Tanggal Pertemuan', 'meeting_date', 'date'),
          topic: pickCell(r, 'Materi Pokok / Topik', 'Materi Pokok', 'Topik', 'Materi', 'topic'),
          learning_objective: pickCell(r, 'Tujuan Pembelajaran', 'TP', 'learning_objective'),
          teaching_method: pickCell(r, 'Metode / Aktivitas', 'Metode', 'Aktivitas', 'teaching_method'),
        };
      });

      const res = await apiFetch<{ updatedMeetings: number; classCount: number; skipped: string[] }>(
        '/api/learning-objectives/import-bulk',
        {
          method: 'POST',
          body: JSON.stringify({
            class_id: classId,
            subject_id: subjectId,
            semester_id: semesterId,
            academic_year_id: academicYearId,
            apply_to_all_classes: applyAllClasses,
            rows: mapped,
          }),
        }
      );

      notify(
        true,
        `Berhasil mengunggah ${res.updatedMeetings} pertemuan Tujuan Pembelajaran${
          res.classCount > 1 ? ` ke ${res.classCount} kelas` : ''
        }${res.skipped.length > 0 ? ` (${res.skipped.length} baris di luar P01–P20 dilewati)` : '.'}`
      );
      onSavedMeetings?.();
      loadMeetings();
    } catch (err) {
      notify(false, `Gagal mengunggah berkas: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const exportPDF = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('SMP NEGERI 1 KOTA SORONG · PERANGKAT TUJUAN PEMBELAJARAN (20 PERTEMUAN / SEMESTER)', 14, 14);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Mata Pelajaran: ${activeSubject?.name || ''} · Kelas: ${activeClass?.name || ''} · Semester ${
        activeSemester?.name || 'Ganjil'
      } TP 2026/2027`,
      14,
      20
    );

    autoTable(doc, {
      startY: 25,
      head: [['No', 'Pertemuan', 'Tanggal', 'Materi Pokok / Topik', 'Tujuan Pembelajaran', 'Metode / Aktivitas']],
      body: rows.map((r, idx) => [
        idx + 1,
        `Pertemuan ${String(r.meeting_number).padStart(2, '0')}`,
        r.meeting_date || '—',
        r.topic || '—',
        r.learning_objective || '—',
        r.teaching_method || '—',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 28 },
        2: { cellWidth: 24 },
        3: { cellWidth: 55 },
        4: { cellWidth: 110 },
      },
      headStyles: { fillColor: [23, 50, 92], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 140;
    const pageWidth = doc.internal.pageSize.getWidth();
    const signY = Math.min(finalY + 10, doc.internal.pageSize.getHeight() - 28);
    if (settings) {
      doc.setFontSize(8.5);
      doc.text('Kepala SMP Negeri 1 Kota Sorong', 18, signY);
      doc.setFont('helvetica', 'bold');
      doc.text(settings.principal_name, 18, signY + 14);
      doc.setFont('helvetica', 'normal');
      doc.text(`NIP. ${settings.principal_nip}`, 18, signY + 18);

      const rightX = pageWidth - 78;
      doc.text(`Kota Sorong, ${new Date().toLocaleDateString('id-ID')}`, rightX, signY);
      doc.setFont('helvetica', 'bold');
      doc.text(activeSubject?.teacher_name || user.full_name, rightX, signY + 14);
    }

    doc.save(`Tujuan_Pembelajaran_20_Pertemuan_${activeClass?.name || 'Kelas'}_${activeSubject?.name || 'Mapel'}.pdf`);
  };

  const filledCount = rows.filter((r) => (r.learning_objective || '').trim() !== '' || (r.topic || '').trim() !== '').length;

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-[#0284C7]/10 text-[#0284C7] shrink-0">
              <Target className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#17325C]">
                Tujuan Pembelajaran · 20 Pertemuan dalam 1 Semester
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pemetaan Materi Pokok, Tujuan Pembelajaran (TP), dan Metode untuk Pertemuan 01 s.d. 20 · Terhubung otomatis ke header Tugas 20 Pertemuan
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={subjectId}
              onChange={(e) => onSelectSubject(Number(e.target.value))}
              className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={classId}
              onChange={(e) => onSelectClass(Number(e.target.value))}
              className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Kelas {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <FileTransferBar
        title="Template & Upload Berkas Tujuan Pembelajaran (20 Pertemuan / Semester)"
        formatHint="Kolom: Pertemuan Ke (1–20), Kode Pertemuan (P01–P20), Tanggal (YYYY-MM-DD), Materi Pokok / Topik, Tujuan Pembelajaran, Metode / Aktivitas"
        templateLabel="Download Template TP 20 Pertemuan (.xlsx)"
        uploadLabel="Upload Berkas TP (.xlsx/.csv)"
        onDownloadTemplate={() =>
          downloadLearningObjectivesTemplateExcel(
            rows,
            activeSubject?.name || 'Mapel',
            activeClass?.name || 'Kelas',
            activeSemester?.name || 'Semester'
          )
        }
        onUploadFile={handleUploadFile}
        canUpload={canEdit}
        uploading={uploading}
        sampleRows={SAMPLE_EXAMPLES.learning_objectives}
        readOnlyNotice={subjectLockNotice}
      />

      {banner && (
        <div
          className={`px-4 py-2.5 rounded-lg text-xs font-medium border flex items-center gap-2 ${
            banner.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{banner.text}</span>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-slate-600">
              Mapel <strong className="text-slate-900">{activeSubject?.name}</strong> · Kelas{' '}
              <strong className="text-slate-900">{activeClass?.name}</strong> ·{' '}
              <span className="font-mono font-semibold text-[#0284C7]">{filledCount}/20 Pertemuan Terisi</span>
            </span>
            {canEdit && (
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={applyAllClasses}
                  onChange={(e) => setApplyAllClasses(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Terapkan ke semua {classes.length} kelas pada mapel ini saat simpan / upload</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportLearningObjectivesExcel(
                  rows,
                  activeSubject?.name || 'Mapel',
                  activeClass?.name || 'Kelas',
                  activeSemester?.name || 'Semester'
                )
              }
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Excel
            </button>
            <button
              type="button"
              onClick={exportPDF}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              Unduh PDF
            </button>
            {canEdit && (
              <>
                <span
                  className={`text-[11px] font-semibold ${
                    autoSaveStatus === 'saving'
                      ? 'text-sky-700'
                      : autoSaveStatus === 'dirty'
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {autoSaveStatus === 'saving'
                    ? 'Menyimpan otomatis...'
                    : autoSaveStatus === 'dirty'
                    ? 'Menunggu simpan...'
                    : 'Tersimpan otomatis'}
                </span>
                <button
                  type="button"
                  disabled={saving || loading}
                  onClick={handleSaveAll}
                  className="px-4 py-1.5 rounded-lg bg-[#17325C] hover:bg-[#1E4078] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Menyimpan...' : 'Simpan 20 Pertemuan'}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="overflow-x-auto melverse-scroll">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-700">
                <th className="py-2.5 px-3 text-center font-semibold w-24">Pertemuan</th>
                <th className="py-2.5 px-3 text-left font-semibold w-36">Tanggal</th>
                <th className="py-2.5 px-3 text-left font-semibold min-w-[200px]">Materi Pokok / Topik</th>
                <th className="py-2.5 px-3 text-left font-semibold min-w-[320px]">Tujuan Pembelajaran (TP)</th>
                <th className="py-2.5 px-3 text-left font-semibold min-w-[180px]">Metode / Aktivitas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Memuat 20 pertemuan tujuan pembelajaran...
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr key={row.meeting_number} className="hover:bg-slate-50/80 align-top">
                    <td className="py-2.5 px-3 text-center">
                      <span className="inline-block px-2 py-1 rounded bg-[#17325C]/10 text-[#17325C] font-mono font-bold text-[11px]">
                        P{String(row.meeting_number).padStart(2, '0')}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="date"
                        disabled={!canEdit}
                        value={row.meeting_date || ''}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx] = { ...next[idx], meeting_date: e.target.value };
                          rowsRef.current = next;
                          setRows(next);
                          scheduleAutoSave();
                        }}
                        onBlur={() => {
                          if (dirtyRef.current) void flushMeetings();
                        }}
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={row.topic || ''}
                        placeholder={`Materi Pertemuan ${row.meeting_number}...`}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx] = { ...next[idx], topic: e.target.value };
                          rowsRef.current = next;
                          setRows(next);
                          scheduleAutoSave();
                        }}
                        onBlur={() => {
                          if (dirtyRef.current) void flushMeetings();
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <textarea
                        rows={2}
                        disabled={!canEdit}
                        value={row.learning_objective || ''}
                        placeholder="Peserta didik mampu memahami, menganalisis, dan menerapkan..."
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx] = { ...next[idx], learning_objective: e.target.value };
                          rowsRef.current = next;
                          setRows(next);
                          scheduleAutoSave();
                        }}
                        onBlur={() => {
                          if (dirtyRef.current) void flushMeetings();
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white leading-relaxed"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={row.teaching_method || ''}
                        placeholder="Diskusi, Eksperimen, Proyek..."
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx] = { ...next[idx], teaching_method: e.target.value };
                          rowsRef.current = next;
                          setRows(next);
                          scheduleAutoSave();
                        }}
                        onBlur={() => {
                          if (dirtyRef.current) void flushMeetings();
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
