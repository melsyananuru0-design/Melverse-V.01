import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  ArrowUpDown,
  Printer,
  Download,
  FileText,
  Save,
  Eye,
  MessageCircle,
  CheckCircle2,
  Send,
  EyeOff,
  Globe,
} from 'lucide-react';
import {
  apiFetch,
  exportRecapitulationExcel,
  exportRecapitulationPDF,
  formatScore,
  registerAutoSaveFlusher,
} from '../utils/api';
import {
  downloadGradeWeightsTemplateExcel,
  downloadRecapUploadTemplateExcel,
  pickCell,
  pickNumCell,
  readSpreadsheetRows,
} from '../utils/excelTransfer';
import { FileTransferBar } from './FileTransferBar';
import { canEditSubject, getSubjectAccessNotice } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import type {
  AuthUser,
  FinalGradeRow,
  GradePublicationStatus,
  GradeWeight,
  GradeWeightHistory,
  SchoolClass,
  SchoolSettings,
  Semester,
  Subject,
} from '../types/melverse';

export function GradeProcessingAndRecapView({
  mode,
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
  onOpenProfile,
}: {
  mode: 'grade_processing' | 'recapitulation';
  user: AuthUser;
  classes: SchoolClass[];
  subjects: Subject[];
  semesters: Semester[];
  settings: SchoolSettings;
  subjectId: number;
  classId: number | null;
  semesterId: number;
  academicYearId: number;
  onSelectSubject: (id: number) => void;
  onSelectClass: (id: number | null) => void;
  onOpenProfile: (studentId: number) => void;
}) {
  const canEdit = canEditSubject(user, subjectId);
  const subjectLockNotice = getSubjectAccessNotice(user, subjects, subjectId);

  // Weight state
  const [weights, setWeights] = useState<GradeWeight>({
    subject_id: subjectId,
    academic_year_id: academicYearId,
    semester_id: semesterId,
    w_initial: 5,
    w_assignments: 25,
    w_critical: 15,
    w_daily: 15,
    w_midterm: 15,
    w_final: 25,
  });
  const [weightHistory, setWeightHistory] = useState<GradeWeightHistory[]>([]);
  const [reason, setReason] = useState('Penyesuaian bobot penilaian kurikulum 2026/2027');
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Recapitulation state
  const [rows, setRows] = useState<FinalGradeRow[]>([]);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'name' | 'desc' | 'asc'>('name');
  const [uploading, setUploading] = useState(false);
  const [recapDirty, setRecapDirty] = useState(false);
  const [savingRecap, setSavingRecap] = useState(false);
  const [weightsDirty, setWeightsDirty] = useState(false);
  const [pubStatus, setPubStatus] = useState<GradePublicationStatus | null>(null);
  const [pubBusy, setPubBusy] = useState(false);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const focusedRecapValRef = useRef<string>('');

  const ctxRef = useRef({ mode, subjectId, semesterId, academicYearId, canEdit });
  ctxRef.current = { mode, subjectId, semesterId, academicYearId, canEdit };

  const weightsRef = useRef<GradeWeight>(weights);
  const reasonRef = useRef<string>(reason);
  const weightsDirtyRef = useRef(false);
  const weightsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const rowsRef = useRef<FinalGradeRow[]>(rows);
  const dirtyRecapIdsRef = useRef<Set<number>>(new Set());
  const recapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeSubject = subjects.find((s) => s.id === subjectId);
  const activeSemester = semesters.find((s) => s.id === semesterId);

  const calcTotalWeight = (w: GradeWeight) =>
    Number(
      (
        Number(w.w_initial || 0) +
        Number(w.w_assignments || 0) +
        Number(w.w_critical || 0) +
        Number(w.w_daily || 0) +
        Number(w.w_midterm || 0) +
        Number(w.w_final || 0)
      ).toFixed(2)
    );

  const flushWeightsAuto = async (forceCtx?: typeof ctxRef.current) => {
    const ctx = forceCtx || ctxRef.current;
    if (weightsTimerRef.current) {
      clearTimeout(weightsTimerRef.current);
      weightsTimerRef.current = null;
    }
    if (!ctx.canEdit || !weightsDirtyRef.current) return;
    const wSnapshot = weightsRef.current;
    const total = calcTotalWeight(wSnapshot);
    if (Math.abs(total - 100) > 0.01) return;

    weightsDirtyRef.current = false;
    try {
      await apiFetch('/api/grade-weights', {
        method: 'PUT',
        body: JSON.stringify({
          ...wSnapshot,
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
          reason: reasonRef.current,
        }),
      });
      if (
        ctxRef.current.subjectId === ctx.subjectId &&
        ctxRef.current.semesterId === ctx.semesterId &&
        ctxRef.current.academicYearId === ctx.academicYearId
      ) {
        setWeightsDirty(false);
        setStatusMsg({
          ok: true,
          text: 'Bobot nilai tersimpan otomatis (100%) & Nilai Akhir dihitung ulang.',
        });
      }
    } catch (err) {
      weightsDirtyRef.current = true;
      setStatusMsg({ ok: false, text: (err as Error).message });
    }
  };

  const scheduleWeightsAutoSave = (nextWeights: GradeWeight) => {
    weightsRef.current = nextWeights;
    weightsDirtyRef.current = true;
    setWeightsDirty(true);
    if (weightsTimerRef.current) clearTimeout(weightsTimerRef.current);
    const total = calcTotalWeight(nextWeights);
    if (ctxRef.current.canEdit && Math.abs(total - 100) < 0.01) {
      weightsTimerRef.current = setTimeout(() => {
        flushWeightsAuto();
      }, 650);
    }
  };

  const flushRecapDirty = async (forceCtx?: typeof ctxRef.current) => {
    const ctx = forceCtx || ctxRef.current;
    if (recapTimerRef.current) {
      clearTimeout(recapTimerRef.current);
      recapTimerRef.current = null;
    }
    if (!ctx.canEdit || dirtyRecapIdsRef.current.size === 0) return;

    const dirtyIds = Array.from(dirtyRecapIdsRef.current);
    const snapshot = rowsRef.current
      .filter((r) => dirtyIds.includes(r.student_id))
      .map((r) => ({
        student_id: r.student_id,
        class_id: r.class_id,
        initial_score: r.initial_score,
        midterm_score: r.midterm_score,
        final_exam_score: r.final_exam_score,
      }));
    if (snapshot.length === 0) {
      dirtyRecapIdsRef.current.clear();
      return;
    }
    dirtyIds.forEach((id) => dirtyRecapIdsRef.current.delete(id));

    try {
      const res = await apiFetch<{ updated: number; updatedRows?: Partial<FinalGradeRow>[] }>(
        '/api/recapitulation/batch',
        {
          method: 'POST',
          body: JSON.stringify({
            subject_id: ctx.subjectId,
            semester_id: ctx.semesterId,
            academic_year_id: ctx.academicYearId,
            rows: snapshot,
          }),
        }
      );

      if (
        res.updatedRows &&
        res.updatedRows.length > 0 &&
        ctxRef.current.subjectId === ctx.subjectId &&
        ctxRef.current.semesterId === ctx.semesterId &&
        ctxRef.current.academicYearId === ctx.academicYearId
      ) {
        const byStudent = new Map(res.updatedRows.map((u) => [Number(u.student_id), u]));
        setRows((prev) => {
          const next = prev.map((row) => {
            const u = byStudent.get(row.student_id);
            if (!u) return row;
            const stillDirty = dirtyRecapIdsRef.current.has(row.student_id);
            return {
              ...row,
              ...(stillDirty
                ? {}
                : {
                    initial_score: u.initial_score ?? row.initial_score,
                    midterm_score: u.midterm_score ?? row.midterm_score,
                    final_exam_score: u.final_exam_score ?? row.final_exam_score,
                  }),
              final_score: u.final_score ?? row.final_score,
              predicate: u.predicate ?? row.predicate,
              is_passed: u.is_passed ?? row.is_passed,
              completeness_status: u.completeness_status ?? row.completeness_status,
            };
          });
          rowsRef.current = next;
          return next;
        });
      }

      if (dirtyRecapIdsRef.current.size === 0) {
        setRecapDirty(false);
        setStatusMsg({ ok: true, text: `Auto-Save: ${res.updated} nilai siswa tersimpan ke database & Admin.` });
      }
    } catch (err) {
      dirtyIds.forEach((id) => dirtyRecapIdsRef.current.add(id));
      setRecapDirty(true);
      setStatusMsg({ ok: false, text: (err as Error).message });
    }
  };

  const scheduleRecapAutoSave = () => {
    if (recapTimerRef.current) clearTimeout(recapTimerRef.current);
    recapTimerRef.current = setTimeout(() => {
      flushRecapDirty();
    }, 450);
  };

  useEffect(() => {
    return registerAutoSaveFlusher(async () => {
      await Promise.all([flushRecapDirty(), flushWeightsAuto()]);
    });
  }, []);

  const loadWeights = async () => {
    const res = await apiFetch<{ weight: GradeWeight; history: GradeWeightHistory[] }>(
      `/api/grade-weights?subject_id=${subjectId}&semester_id=${semesterId}&academic_year_id=${academicYearId}`
    );
    weightsRef.current = res.weight;
    weightsDirtyRef.current = false;
    setWeights(res.weight);
    setWeightsDirty(false);
    setWeightHistory(res.history);
  };

  const loadPublicationStatus = async () => {
    const params = new URLSearchParams({
      subject_id: String(subjectId),
      semester_id: String(semesterId),
      academic_year_id: String(academicYearId),
    });
    if (classId) params.set('class_id', String(classId));
    const status = await apiFetch<GradePublicationStatus>(`/api/publications?${params.toString()}`);
    setPubStatus(status);
    setConfirmUnpublish(false);
  };

  const loadRecap = async () => {
    const params = new URLSearchParams({
      subject_id: String(subjectId),
      semester_id: String(semesterId),
      academic_year_id: String(academicYearId),
      sort,
    });
    if (classId) params.set('class_id', String(classId));
    if (search.trim()) params.set('search', search.trim());
    const data = await apiFetch<FinalGradeRow[]>(`/api/recapitulation?${params.toString()}`);
    rowsRef.current = data;
    dirtyRecapIdsRef.current.clear();
    setRows(data);
    setRecapDirty(false);
    await loadPublicationStatus();
  };

  useEffect(() => {
    const capturedCtx = { mode, subjectId, semesterId, academicYearId, canEdit };
    if (mode === 'grade_processing') {
      loadWeights();
    } else {
      loadRecap();
    }
    return () => {
      if (capturedCtx.mode === 'grade_processing') {
        flushWeightsAuto(capturedCtx);
      } else {
        flushRecapDirty(capturedCtx);
      }
    };
  }, [mode, subjectId, classId, semesterId, academicYearId, search, sort]);

  const totalWeight = calcTotalWeight(weights);

  const handleSaveWeights = async (e: React.FormEvent) => {
    e.preventDefault();
    if (weightsTimerRef.current) {
      clearTimeout(weightsTimerRef.current);
      weightsTimerRef.current = null;
    }
    try {
      await apiFetch('/api/grade-weights', {
        method: 'PUT',
        body: JSON.stringify({
          ...weights,
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          reason,
        }),
      });
      weightsDirtyRef.current = false;
      setWeightsDirty(false);
      setStatusMsg({
        ok: true,
        text: 'Bobot nilai berhasil disimpan (100%) dan seluruh Nilai Akhir siswa telah dihitung ulang.',
      });
      loadWeights();
    } catch (err) {
      setStatusMsg({ ok: false, text: (err as Error).message });
    }
  };

  const handleInlineEdit = async (
    row: FinalGradeRow,
    field: 'initial_score' | 'midterm_score' | 'final_exam_score',
    rawVal: string
  ) => {
    if (!canEdit) return;
    if (recapTimerRef.current) {
      clearTimeout(recapTimerRef.current);
      recapTimerRef.current = null;
    }
    const val = rawVal.trim() === '' ? null : Math.max(0, Math.min(100, Number(rawVal)));
    dirtyRecapIdsRef.current.delete(row.student_id);
    try {
      const res = await apiFetch<{ success: boolean; updated?: Partial<FinalGradeRow> }>('/api/recapitulation/inline', {
        method: 'PATCH',
        body: JSON.stringify({
          student_id: row.student_id,
          class_id: row.class_id,
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          field,
          value: val,
        }),
      });
      if (res.updated) {
        setRows((prev) => {
          const next = prev.map((item) =>
            item.student_id === row.student_id
              ? {
                  ...item,
                  [field]: val,
                  final_score: res.updated?.final_score ?? item.final_score,
                  predicate: res.updated?.predicate ?? item.predicate,
                  is_passed: res.updated?.is_passed ?? item.is_passed,
                  completeness_status: res.updated?.completeness_status ?? item.completeness_status,
                }
              : item
          );
          rowsRef.current = next;
          return next;
        });
      }
      if (dirtyRecapIdsRef.current.size === 0) setRecapDirty(false);
      setStatusMsg({ ok: true, text: `Auto-Save berhasil untuk ${row.student_name}` });
    } catch (err) {
      dirtyRecapIdsRef.current.add(row.student_id);
      setRecapDirty(true);
      setStatusMsg({ ok: false, text: (err as Error).message });
    }
  };

  const handleBatchSaveRecap = async () => {
    if (!canEdit) return;
    if (recapTimerRef.current) {
      clearTimeout(recapTimerRef.current);
      recapTimerRef.current = null;
    }
    setSavingRecap(true);
    try {
      const res = await apiFetch<{ updated: number }>('/api/recapitulation/batch', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          rows: rowsRef.current.map((r) => ({
            student_id: r.student_id,
            class_id: r.class_id,
            initial_score: r.initial_score,
            midterm_score: r.midterm_score,
            final_exam_score: r.final_exam_score,
          })),
        }),
      });
      dirtyRecapIdsRef.current.clear();
      setRecapDirty(false);
      setStatusMsg({
        ok: true,
        text: `SIMPAN NILAI berhasil: ${res.updated} siswa tersimpan ke database server & Nilai Akhir dihitung ulang.`,
      });
      loadRecap();
    } catch (err) {
      setStatusMsg({ ok: false, text: (err as Error).message });
    } finally {
      setSavingRecap(false);
    }
  };

  const handlePublishGrades = async () => {
    if (!canEdit) return;
    setPubBusy(true);
    try {
      await flushRecapDirty();
      const res = await apiFetch<{ published_classes: number }>('/api/publications/publish', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: subjectId,
          class_id: classId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
        }),
      });
      setStatusMsg({
        ok: true,
        text: `PUBLIKASIKAN NILAI berhasil: Nilai ${activeSubject?.name || 'Mapel'} (${res.published_classes} kelas) kini dapat dilihat siswa di Portal Hasil Belajar Siswa.`,
      });
      await loadPublicationStatus();
    } catch (err) {
      setStatusMsg({ ok: false, text: (err as Error).message });
    } finally {
      setPubBusy(false);
    }
  };

  const handleUnpublishGrades = async () => {
    if (!canEdit) return;
    setPubBusy(true);
    try {
      const res = await apiFetch<{ unpublished_classes: number }>('/api/publications/unpublish', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: subjectId,
          class_id: classId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
        }),
      });
      setConfirmUnpublish(false);
      setStatusMsg({
        ok: true,
        text: `TARIK PUBLIKASI berhasil: Nilai ${activeSubject?.name || 'Mapel'} (${res.unpublished_classes} kelas) disembunyikan dari Portal Siswa tanpa menghapus data di database.`,
      });
      await loadPublicationStatus();
    } catch (err) {
      setStatusMsg({ ok: false, text: (err as Error).message });
    } finally {
      setPubBusy(false);
    }
  };

  const handleQuickWa = async (row: FinalGradeRow) => {
    const msg = `Yth. ${row.parent_name || 'Wali Murid'}, Nilai ${activeSubject?.name || 'Mapel'} ananda ${row.student_name} (${row.class_name}): Nilai Akhir ${formatScore(row.final_score)} (${row.predicate}, ${row.is_passed ? 'Tuntas' : 'Perlu Bimbingan'}). Info dari SMP Negeri 1 Kota Sorong.`;
    const res = await apiFetch<{ delivery_status: string }>('/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({
        student_id: row.student_id,
        student_name: row.student_name,
        class_name: row.class_name,
        recipient_name: row.parent_name || 'Wali Murid',
        recipient_phone: row.parent_whatsapp || '6281248100101',
        notification_type: 'nilai_baru',
        message_body: msg,
      }),
    });
    setStatusMsg({ ok: true, text: `WhatsApp ke wali ${row.student_name} diproses (${res.delivery_status}).` });
  };

  const handleUploadWeightsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const mapped = raw.map((r) => ({
        code: pickCell(r, 'Kode Mapel', 'Mata Pelajaran', 'code'),
        w_initial: pickNumCell(r, 'Asesmen Awal (%)', 'Asesmen Awal', 'w_initial') ?? 0,
        w_assignments: pickNumCell(r, 'Tugas 20 Pertemuan (%)', 'Tugas 20 Pertemuan', 'w_assignments') ?? 0,
        w_critical: pickNumCell(r, 'Penalaran Kritis (%)', 'Penalaran Kritis', 'w_critical') ?? 0,
        w_daily: pickNumCell(r, 'Ulangan Harian (%)', 'Ulangan Harian', 'w_daily') ?? 0,
        w_midterm: pickNumCell(r, 'UTS (%)', 'UTS', 'w_midterm') ?? 0,
        w_final: pickNumCell(r, 'AAS/UAS (%)', 'AAS/UAS', 'w_final') ?? 0,
        reason: pickCell(r, 'Alasan Perubahan', 'reason') || 'Impor konfigurasi bobot Excel',
      }));
      const res = await apiFetch<{ updated: number; errors: string[] }>('/api/grade-weights/import-bulk', {
        method: 'PUT',
        body: JSON.stringify({
          semester_id: semesterId,
          academic_year_id: academicYearId,
          rows: mapped,
        }),
      });
      setStatusMsg({
        ok: res.updated > 0,
        text: `Impor bobot selesai: ${res.updated} mata pelajaran diperbarui${res.errors.length > 0 ? ` (${res.errors.join('; ')})` : '.'}`,
      });
      loadWeights();
    } catch (err) {
      setStatusMsg({ ok: false, text: (err as Error).message });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleUploadRecapFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const mapped = raw.map((r) => ({
        nisn: pickCell(r, 'NISN', 'nisn'),
        full_name: pickCell(r, 'Nama Siswa', 'Nama Lengkap', 'full_name'),
        initial_score: pickNumCell(r, 'Asesmen Awal', 'initial_score'),
        midterm_score: pickNumCell(r, 'UTS', 'midterm_score'),
        final_exam_score: pickNumCell(r, 'AAS/UAS', 'AAS', 'UAS', 'final_exam_score'),
        teacher_note: pickCell(r, 'Catatan Guru', 'Catatan', 'teacher_note'),
      }));
      const res = await apiFetch<{ updated: number; duplicates: string[]; unmatched: string[] }>(
        '/api/grades/import-bulk',
        {
          method: 'POST',
          body: JSON.stringify({
            subject_id: subjectId,
            semester_id: semesterId,
            academic_year_id: academicYearId,
            rows: mapped,
          }),
        }
      );
      setStatusMsg({
        ok: true,
        text: `Unggah rekap selesai: ${res.updated} siswa diperbarui, ${res.duplicates.length} duplikat dilewati, ${res.unmatched.length} NISN tidak cocok.`,
      });
      loadRecap();
    } catch (err) {
      setStatusMsg({ ok: false, text: (err as Error).message });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-5">
      {statusMsg && (
        <div
          className={`px-4 py-2.5 rounded-lg text-xs font-medium border flex items-center gap-2 no-print ${
            statusMsg.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {statusMsg.text}
        </div>
      )}

      {/* ==================== PENGOLAHAN NILAI & BOBOT ==================== */}
      {mode === 'grade_processing' && (
        <div className="space-y-5">
          <FileTransferBar
            title="Template & Upload Berkas Konfigurasi Bobot Mapel"
            formatHint="Kolom: Kode Mapel, Mata Pelajaran, Asesmen Awal (%), Tugas 20 Pertemuan (%), Penalaran Kritis (%), Ulangan Harian (%), UTS (%), AAS/UAS (%) — Total tepat 100%"
            templateLabel="Download Template Bobot (.xlsx)"
            uploadLabel="Upload Berkas Bobot"
            onDownloadTemplate={() => downloadGradeWeightsTemplateExcel(subjects, subjectId, weights)}
            onUploadFile={handleUploadWeightsFile}
            canUpload={canEdit}
            uploading={uploading}
            sampleRows={SAMPLE_EXAMPLES.grade_weights}
            readOnlyNotice={subjectLockNotice}
          />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSaveWeights}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Konfigurasi Bobot Penilaian Otomatis</h2>
                <p className="text-xs text-slate-500 mt-0.5">Total bobot harus selalu tepat 100%</p>
              </div>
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
            </div>

            <div className="space-y-3 text-xs">
              {[
                { key: 'w_initial', label: '1. Asesmen Awal (Diagnostik)', defaultNote: 'Awal: 5%' },
                { key: 'w_assignments', label: '2. Rata-rata Tugas 20 Pertemuan', defaultNote: 'Awal: 25%' },
                { key: 'w_critical', label: '3. Penalaran Kritis', defaultNote: 'Awal: 15%' },
                { key: 'w_daily', label: '4. Rata-rata Ulangan Harian', defaultNote: 'Awal: 15%' },
                { key: 'w_midterm', label: '5. Ujian Tengah Semester (UTS)', defaultNote: 'Awal: 15%' },
                { key: 'w_final', label: '6. Asesmen Akhir Semester (AAS/UAS)', defaultNote: 'Awal: 25%' },
              ].map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-4 py-2 border-b border-slate-100">
                  <div>
                    <div className="font-semibold text-slate-800">{item.label}</div>
                    <div className="text-[11px] text-slate-400">{item.defaultNote}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      disabled={!canEdit}
                      value={(weights as Record<string, any>)[item.key]}
                      onChange={(e) => {
                        const next = { ...weights, [item.key]: Number(e.target.value) };
                        setWeights(next);
                        scheduleWeightsAutoSave(next);
                      }}
                      onBlur={() => {
                        flushWeightsAuto();
                      }}
                      className="w-20 px-2.5 py-1.5 text-right font-mono font-semibold border border-slate-300 rounded-md"
                    />
                    <span className="font-mono text-slate-500">%</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
              <div>
                <span className="font-semibold text-slate-700">Total Akumulasi Bobot</span>
                {canEdit && (
                  <div className={`text-[11px] font-medium ${weightsDirty ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {weightsDirty
                      ? Math.abs(totalWeight - 100) < 0.01
                        ? 'Menyimpan otomatis...'
                        : 'Total harus 100% agar tersimpan'
                      : 'Tersimpan otomatis'}
                  </div>
                )}
              </div>
              <span
                className={`font-mono font-bold text-base ${
                  Math.abs(totalWeight - 100) < 0.01 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {totalWeight}%
              </span>
            </div>

            {canEdit && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan / Alasan Perubahan</label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => {
                      reasonRef.current = e.target.value;
                      setReason(e.target.value);
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = {
                        ...weights,
                        w_initial: 5,
                        w_assignments: 25,
                        w_critical: 15,
                        w_daily: 15,
                        w_midterm: 15,
                        w_final: 25,
                      };
                      setWeights(next);
                      scheduleWeightsAutoSave(next);
                    }}
                    className="px-3.5 py-2.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Reset Default (5/25/15/15/15/25)
                  </button>
                  <button
                    type="submit"
                    disabled={Math.abs(totalWeight - 100) > 0.01}
                    className="flex-1 py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Simpan Bobot & Hitung Ulang Nilai
                  </button>
                </div>
              </>
            )}
          </form>

          <div className="lg:col-span-6 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Rumus & Aturan Pengolahan Nilai Melverse V.01</h3>
              <p className="text-xs font-mono bg-slate-50 p-3 rounded-lg border border-slate-200 text-slate-800 leading-relaxed">
                Nilai Akhir = (Awal × {weights.w_initial}%) + (Tugas × {weights.w_assignments}%) + (Kritis ×{' '}
                {weights.w_critical}%) + (UH × {weights.w_daily}%) + (UTS × {weights.w_midterm}%) + (AAS ×{' '}
                {weights.w_final}%)
              </p>
              <ul className="text-xs text-slate-600 space-y-1.5 list-disc pl-4">
                <li>Hanya komponen yang sudah dinilai yang masuk ke pembobotan berjalan (nilai kosong tidak diubah menjadi nol).</li>
                <li>Jika terdapat komponen wajib yang masih kosong, status tetap ditandai <span className="font-semibold text-amber-700">BELUM LENGKAP</span>.</li>
                <li>Predikat (Sangat Baik, Baik, Cukup, Perlu Bimbingan) dan Ketuntasan terhadap KKTP ({activeSubject?.kktp ?? 75}) ditampilkan terpisah.</li>
              </ul>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Riwayat Perubahan Bobot</h3>
              {weightHistory.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada perubahan dari bobot standar awal.</p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
                  {weightHistory.map((h) => (
                    <div key={h.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <div className="font-semibold text-slate-800">{h.changed_by}</div>
                        <div className="text-slate-500">{h.reason}</div>
                      </div>
                      <div className="text-right font-mono text-[11px] text-slate-600">
                        <div>
                          {h.w_initial}/{h.w_assignments}/{h.w_critical}/{h.w_daily}/{h.w_midterm}/{h.w_final}%
                        </div>
                        <div className="text-slate-400">{h.changed_at}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          </div>
        </div>
      )}

      {/* ==================== TABEL REKAPITULASI NILAI SISWA ==================== */}
      {mode === 'recapitulation' && (
        <div className="space-y-4">
          <FileTransferBar
            title="Template & Upload Berkas Rekapitulasi Nilai & Catatan Guru"
            formatHint="Kolom: NISN, Nama Siswa, Kelas, Asesmen Awal (0–100), UTS (0–100), AAS/UAS (0–100), Catatan Guru"
            onDownloadTemplate={() =>
              downloadRecapUploadTemplateExcel(
                rows,
                activeSubject?.name || 'Mapel',
                classId ? classes.find((c) => c.id === classId)?.name || 'Kelas' : 'Semua_Kelas'
              )
            }
            onUploadFile={handleUploadRecapFile}
            canUpload={canEdit}
            uploading={uploading}
            sampleRows={SAMPLE_EXAMPLES.recapitulation}
            readOnlyNotice={subjectLockNotice}
          />
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-container">
          <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 no-print">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Tabel Rekapitulasi Nilai Akhir · {activeSubject?.name}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                KKTP: {activeSubject?.kktp ?? 75} · Klik langsung sel Asesmen Awal, UTS, atau AAS untuk mengedit atau tekan Simpan Semua Rekapitulasi
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <>
                  <span
                    className={`text-[11px] font-semibold ${
                      recapDirty ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {recapDirty ? 'Perubahan belum disimpan' : 'Auto-Save Aktif'}
                  </span>
                  <button
                    type="button"
                    onClick={handleBatchSaveRecap}
                    disabled={savingRecap || rows.length === 0}
                    className="px-3.5 py-2 rounded-lg bg-[#17325C] hover:bg-[#1E4078] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingRecap ? 'Menyimpan...' : 'SIMPAN NILAI'}
                  </button>
                  <button
                    type="button"
                    onClick={handlePublishGrades}
                    disabled={pubBusy || rows.length === 0}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {pubBusy ? 'Memproses...' : 'PUBLIKASIKAN NILAI'}
                  </button>
                  {!confirmUnpublish ? (
                    <button
                      type="button"
                      onClick={() => setConfirmUnpublish(true)}
                      disabled={pubBusy || rows.length === 0}
                      className="px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      TARIK PUBLIKASI
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300">
                      <span className="text-[11px] font-semibold text-amber-900">Sembunyikan dari siswa?</span>
                      <button
                        type="button"
                        onClick={handleUnpublishGrades}
                        disabled={pubBusy}
                        className="px-2.5 py-1 rounded bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold"
                      >
                        Ya, Tarik
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmUnpublish(false)}
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700"
                      >
                        Batal
                      </button>
                    </div>
                  )}
                </>
              )}
              <button
                onClick={() => window.print()}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak Tabel
              </button>
              <button
                onClick={() =>
                  exportRecapitulationExcel(rows, activeSubject?.name || 'Mapel', activeSemester?.name || 'Ganjil')
                }
                className="px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Ekspor Excel
              </button>
              <button
                onClick={() =>
                  exportRecapitulationPDF(rows, {
                    title: 'REKAPITULASI NILAI AKHIR SISWA',
                    subjectName: activeSubject?.name || '',
                    className: classId ? classes.find((c) => c.id === classId)?.name || '' : 'Semua Kelas',
                    semesterName: activeSemester?.name || 'Ganjil',
                    teacherName: activeSubject?.teacher_name || '',
                    principalName: settings.principal_name,
                    principalNip: settings.principal_nip,
                    orientation: 'landscape',
                  })
                }
                className="px-3 py-2 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                Ekspor PDF
              </button>
            </div>
          </div>

          {/* Publication Status Strip */}
          {pubStatus && (
            <div
              className={`px-5 py-2.5 border-b text-xs flex flex-wrap items-center justify-between gap-2 no-print ${
                pubStatus.is_published
                  ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex items-center gap-2">
                <Globe className={`w-4 h-4 shrink-0 ${pubStatus.is_published ? 'text-emerald-700' : 'text-slate-500'}`} />
                <span className="font-bold">
                  Status Publikasi Portal Siswa:{' '}
                  <span className={pubStatus.is_published ? 'text-emerald-700' : 'text-amber-800'}>
                    {pubStatus.is_published ? 'SUDAH DIPUBLIKASIKAN' : 'BELUM DIPUBLIKASIKAN'}
                  </span>
                </span>
                {pubStatus.class_id === null && pubStatus.total_classes_count !== undefined && (
                  <span className="text-[11px] text-slate-600">
                    ({pubStatus.published_classes_count ?? 0}/{pubStatus.total_classes_count} kelas dipublikasikan)
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-600">
                {pubStatus.is_published && pubStatus.published_by
                  ? `Diumumkan oleh ${pubStatus.published_by}${pubStatus.published_at ? ` · ${pubStatus.published_at}` : ''}`
                  : pubStatus.unpublished_by
                  ? `Terakhir ditarik oleh ${pubStatus.unpublished_by}${pubStatus.unpublished_at ? ` · ${pubStatus.unpublished_at}` : ''} (nilai tetap aman di database)`
                  : 'Siswa belum dapat melihat nilai mapel ini sebelum guru menekan PUBLIKASIKAN NILAI.'}
              </div>
            </div>
          )}

          {/* Search & Filters */}
          <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-3 no-print">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama siswa atau NISN..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <select
              value={subjectId}
              onChange={(e) => onSelectSubject(Number(e.target.value))}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (KKTP {s.kktp})
                </option>
              ))}
            </select>

            <select
              value={classId ?? ''}
              onChange={(e) => onSelectClass(e.target.value ? Number(e.target.value) : null)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Semua Kelas</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Kelas {c.name}
                </option>
              ))}
            </select>

            <button
              onClick={() => setSort((s) => (s === 'name' ? 'desc' : s === 'desc' ? 'asc' : 'name'))}
              className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 flex items-center gap-1.5"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              {sort === 'name' ? 'Urut Nama' : sort === 'desc' ? 'Nilai Tertinggi' : 'Nilai Terendah'}
            </button>
          </div>

          <div className="overflow-x-auto melverse-scroll">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-700">
                  <th className="py-2.5 px-3 text-left font-semibold">No</th>
                  <th className="py-2.5 px-3 text-left font-semibold">NISN</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Nama Siswa</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Kelas</th>
                  <th className="py-2.5 px-2 text-right font-semibold">Asesmen Awal</th>
                  <th className="py-2.5 px-2 text-right font-semibold">Rata Tugas</th>
                  <th className="py-2.5 px-2 text-right font-semibold">Penalaran Kritis</th>
                  <th className="py-2.5 px-2 text-right font-semibold">Rata UH</th>
                  <th className="py-2.5 px-2 text-right font-semibold">UTS</th>
                  <th className="py-2.5 px-2 text-right font-semibold">AAS</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Nilai Akhir</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Predikat · Ketuntasan</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Status</th>
                  <th className="py-2.5 px-3 text-right font-semibold no-print">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, idx) => (
                  <tr key={r.student_id} className="hover:bg-slate-50/90">
                    <td className="py-2 px-3 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{r.nisn}</td>
                    <td className="py-2 px-3 font-semibold text-[#0F294A]">
                      <button onClick={() => onOpenProfile(r.student_id)} className="hover:underline text-left">
                        {r.student_name}
                      </button>
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-700">{r.class_name}</td>
                    <td className="py-1.5 px-2 text-right">
                      {canEdit ? (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={r.initial_score ?? ''}
                          onFocus={(e) => {
                            focusedRecapValRef.current = e.target.value;
                          }}
                          onChange={(e) => {
                            const val =
                              e.target.value === ''
                                ? null
                                : Math.max(0, Math.min(100, Number(e.target.value)));
                            setRows((prev) => {
                              const next = prev.map((row) =>
                                row.student_id === r.student_id
                                  ? { ...row, initial_score: val }
                                  : row
                              );
                              rowsRef.current = next;
                              return next;
                            });
                            dirtyRecapIdsRef.current.add(r.student_id);
                            setRecapDirty(true);
                            scheduleRecapAutoSave();
                          }}
                          onBlur={(e) => {
                            if (
                              focusedRecapValRef.current.trim() !== e.target.value.trim() ||
                              dirtyRecapIdsRef.current.has(r.student_id)
                            ) {
                              handleInlineEdit(r, 'initial_score', e.target.value);
                            }
                          }}
                          className="w-14 text-right font-mono py-1 px-1.5 border border-transparent hover:border-slate-300 focus:border-teal-600 rounded"
                        />
                      ) : (
                        <span className="font-mono">{formatScore(r.initial_score)}</span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right font-mono text-slate-700">{formatScore(r.assignment_avg)}</td>
                    <td className="py-2 px-2 text-right font-mono text-slate-700">{formatScore(r.critical_avg)}</td>
                    <td className="py-2 px-2 text-right font-mono text-slate-700">{formatScore(r.daily_avg)}</td>
                    <td className="py-1.5 px-2 text-right">
                      {canEdit ? (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={r.midterm_score ?? ''}
                          onFocus={(e) => {
                            focusedRecapValRef.current = e.target.value;
                          }}
                          onChange={(e) => {
                            const val =
                              e.target.value === ''
                                ? null
                                : Math.max(0, Math.min(100, Number(e.target.value)));
                            setRows((prev) => {
                              const next = prev.map((row) =>
                                row.student_id === r.student_id
                                  ? { ...row, midterm_score: val }
                                  : row
                              );
                              rowsRef.current = next;
                              return next;
                            });
                            dirtyRecapIdsRef.current.add(r.student_id);
                            setRecapDirty(true);
                            scheduleRecapAutoSave();
                          }}
                          onBlur={(e) => {
                            if (
                              focusedRecapValRef.current.trim() !== e.target.value.trim() ||
                              dirtyRecapIdsRef.current.has(r.student_id)
                            ) {
                              handleInlineEdit(r, 'midterm_score', e.target.value);
                            }
                          }}
                          className="w-14 text-right font-mono py-1 px-1.5 border border-transparent hover:border-slate-300 focus:border-teal-600 rounded"
                        />
                      ) : (
                        <span className="font-mono">{formatScore(r.midterm_score)}</span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {canEdit ? (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={r.final_exam_score ?? ''}
                          onFocus={(e) => {
                            focusedRecapValRef.current = e.target.value;
                          }}
                          onChange={(e) => {
                            const val =
                              e.target.value === ''
                                ? null
                                : Math.max(0, Math.min(100, Number(e.target.value)));
                            setRows((prev) => {
                              const next = prev.map((row) =>
                                row.student_id === r.student_id
                                  ? { ...row, final_exam_score: val }
                                  : row
                              );
                              rowsRef.current = next;
                              return next;
                            });
                            dirtyRecapIdsRef.current.add(r.student_id);
                            setRecapDirty(true);
                            scheduleRecapAutoSave();
                          }}
                          onBlur={(e) => {
                            if (
                              focusedRecapValRef.current.trim() !== e.target.value.trim() ||
                              dirtyRecapIdsRef.current.has(r.student_id)
                            ) {
                              handleInlineEdit(r, 'final_exam_score', e.target.value);
                            }
                          }}
                          className="w-14 text-right font-mono py-1 px-1.5 border border-transparent hover:border-slate-300 focus:border-teal-600 rounded"
                        />
                      ) : (
                        <span className="font-mono">{formatScore(r.final_exam_score)}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-[#0F294A] tabular-nums">
                      {formatScore(r.final_score)}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-slate-800">{r.predicate}</div>
                      <div className={`text-[11px] ${r.is_passed ? 'text-emerald-700' : 'text-red-700'}`}>
                        {r.final_score !== null ? (r.is_passed ? 'Tuntas KKTP' : 'Belum Tuntas') : '—'}
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`text-[11px] font-semibold ${
                          r.completeness_status === 'LENGKAP' ? 'text-teal-700' : 'text-amber-700'
                        }`}
                      >
                        {r.completeness_status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right no-print">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => onOpenProfile(r.student_id)}
                          title="Profil Perkembangan Siswa"
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleQuickWa(r)}
                          title="Kirim WhatsApp Wali Murid"
                          className="p-1.5 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
