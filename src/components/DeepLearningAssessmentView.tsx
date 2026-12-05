import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Save,
  Plus,
  Trash2,
  Search,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { apiFetch, exportDeepLearningExcel, exportDeepLearningPDF, formatScore, registerAutoSaveFlusher } from '../utils/api';
import {
  downloadDeepLearningTemplateExcel,
  pickCell,
  pickNumCell,
  readSpreadsheetRows,
} from '../utils/excelTransfer';
import { FileTransferBar } from './FileTransferBar';
import { canEditSubject, getSubjectAccessNotice } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import {
  DEEP_LEARNING_PRINCIPLES,
  GRADUATE_PROFILE_DIMENSIONS,
  LEARNING_EXPERIENCES,
} from '../utils/deepLearningMeta';
import { GraduateProfileRadarChart, HorizontalBarChart } from './Charts';
import type {
  AuthUser,
  DeepLearningAssessmentRow,
  DeepLearningObservation,
  DeepLearningPrinciple,
  DeepLearningSummary,
  GraduateProfileKey,
  LearningExperienceStage,
  SchoolClass,
  SchoolSettings,
  Semester,
  Subject,
} from '../types/melverse';

interface DeepLearningApiResponse {
  rows: DeepLearningAssessmentRow[];
  observations: DeepLearningObservation[];
  summary: DeepLearningSummary;
}

const DIM_LABEL_MAP: Record<GraduateProfileKey, string> = GRADUATE_PROFILE_DIMENSIONS.reduce(
  (acc, d) => ({ ...acc, [d.key]: d.shortLabel }),
  {} as Record<GraduateProfileKey, string>
);

export function DeepLearningAssessmentView({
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
  const [subTab, setSubTab] = useState<'matrix' | 'detail' | 'observations'>('matrix');
  const [rows, setRows] = useState<DeepLearningAssessmentRow[]>([]);
  const [observations, setObservations] = useState<DeepLearningObservation[]>([]);
  const [summary, setSummary] = useState<DeepLearningSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [uploading, setUploading] = useState(false);
  const [matrixDirty, setMatrixDirty] = useState(false);
  const [savingMatrix, setSavingMatrix] = useState(false);
  const focusedMatrixValRef = useRef<string>('');

  // Detail Editor State
  const [selectedStudentId, setSelectedStudentId] = useState<number>(0);
  const [formState, setFormState] = useState<DeepLearningAssessmentRow | null>(null);
  const [savingDetail, setSavingDetail] = useState(false);
  const [detailDirty, setDetailDirty] = useState(false);

  // Observation Form State
  const [obsForm, setObsForm] = useState<{
    student_id: number;
    principle_type: DeepLearningPrinciple;
    experience_stage: LearningExperienceStage;
    profile_dimensions: GraduateProfileKey[];
    score: number;
    teacher_observation: string;
    student_reflection: string;
    assessed_at: string;
  }>({
    student_id: 0,
    principle_type: 'Bermakna',
    experience_stage: 'Mengaplikasi',
    profile_dimensions: ['p_penalaran_kritis', 'p_kolaborasi'],
    score: 88,
    teacher_observation: '',
    student_reflection: '',
    assessed_at: new Date().toISOString().slice(0, 10),
  });

  const canEdit = user.role === 'wali_kelas' || canEditSubject(user, subjectId);
  const subjectLockNotice = getSubjectAccessNotice(user, subjects, subjectId);
  const activeSubject = subjects.find((s) => s.id === subjectId);
  const activeSemester = semesters.find((s) => s.id === semesterId);
  const activeClass = classes.find((c) => c.id === classId);

  const ctxRef = useRef({ subjectId, semesterId, academicYearId, canEdit, subTab });
  ctxRef.current = { subjectId, semesterId, academicYearId, canEdit, subTab };

  const rowsRef = useRef<DeepLearningAssessmentRow[]>(rows);
  const dirtyMatrixIdsRef = useRef<Set<number>>(new Set());
  const matrixTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const formStateRef = useRef<DeepLearningAssessmentRow | null>(formState);
  const detailDirtyRef = useRef(false);
  const detailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushMatrixDirty = async (forceCtx?: typeof ctxRef.current) => {
    const ctx = forceCtx || ctxRef.current;
    if (matrixTimerRef.current) {
      clearTimeout(matrixTimerRef.current);
      matrixTimerRef.current = null;
    }
    if (!ctx.canEdit || dirtyMatrixIdsRef.current.size === 0) return;

    const dirtyIds = Array.from(dirtyMatrixIdsRef.current);
    const snapshot = rowsRef.current.filter((r) => dirtyIds.includes(r.student_id));
    if (snapshot.length === 0) {
      dirtyMatrixIdsRef.current.clear();
      return;
    }
    dirtyIds.forEach((id) => dirtyMatrixIdsRef.current.delete(id));

    try {
      const res = await apiFetch<{
        updated: number;
        updatedRows?: Array<{
          student_id: number;
          profile_avg: number | null;
          principles_avg: number | null;
          experience_avg: number | null;
          integrated_score: number | null;
          predicate: string;
        }>;
      }>('/api/deep-learning/batch', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
          rows: snapshot,
        }),
      });

      if (
        res.updatedRows &&
        res.updatedRows.length > 0 &&
        ctxRef.current.subjectId === ctx.subjectId &&
        ctxRef.current.semesterId === ctx.semesterId &&
        ctxRef.current.academicYearId === ctx.academicYearId
      ) {
        const byStudent = new Map(res.updatedRows.map((u) => [u.student_id, u]));
        setRows((prev) => {
          const next = prev.map((r) => {
            const m = byStudent.get(r.student_id);
            return m
              ? {
                  ...r,
                  profile_avg: m.profile_avg,
                  principles_avg: m.principles_avg,
                  experience_avg: m.experience_avg,
                  integrated_score: m.integrated_score,
                  predicate: m.predicate,
                }
              : r;
          });
          rowsRef.current = next;
          return next;
        });
      }

      if (dirtyMatrixIdsRef.current.size === 0) {
        setMatrixDirty(false);
        setNotice(`Matriks 8 Profil & PM tersimpan otomatis (${res.updated} siswa).`);
      }
    } catch (err) {
      dirtyIds.forEach((id) => dirtyMatrixIdsRef.current.add(id));
      setMatrixDirty(true);
      setNotice(`Gagal auto-save matriks: ${(err as Error).message}`);
    }
  };

  const scheduleMatrixAutoSave = () => {
    if (matrixTimerRef.current) clearTimeout(matrixTimerRef.current);
    matrixTimerRef.current = setTimeout(() => {
      flushMatrixDirty();
    }, 500);
  };

  const flushDetail = async (forceCtx?: typeof ctxRef.current) => {
    const ctx = forceCtx || ctxRef.current;
    if (detailTimerRef.current) {
      clearTimeout(detailTimerRef.current);
      detailTimerRef.current = null;
    }
    const snapshot = formStateRef.current;
    if (!ctx.canEdit || !detailDirtyRef.current || !snapshot) return;

    detailDirtyRef.current = false;
    try {
      const metrics = await apiFetch<{
        success: boolean;
        profile_avg: number | null;
        principles_avg: number | null;
        experience_avg: number | null;
        integrated_score: number | null;
        predicate: string;
      }>('/api/deep-learning/upsert', {
        method: 'POST',
        body: JSON.stringify({
          ...snapshot,
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
        }),
      });

      if (
        ctxRef.current.subjectId === ctx.subjectId &&
        ctxRef.current.semesterId === ctx.semesterId &&
        ctxRef.current.academicYearId === ctx.academicYearId
      ) {
        setRows((prev) => {
          const next = prev.map((r) =>
            r.student_id === snapshot.student_id
              ? {
                  ...snapshot,
                  profile_avg: metrics.profile_avg,
                  principles_avg: metrics.principles_avg,
                  experience_avg: metrics.experience_avg,
                  integrated_score: metrics.integrated_score,
                  predicate: metrics.predicate,
                }
              : r
          );
          rowsRef.current = next;
          return next;
        });

        setFormState((prev) => {
          if (!prev || prev.student_id !== snapshot.student_id) return prev;
          const next = {
            ...prev,
            profile_avg: metrics.profile_avg,
            principles_avg: metrics.principles_avg,
            experience_avg: metrics.experience_avg,
            integrated_score: metrics.integrated_score,
            predicate: metrics.predicate,
          };
          formStateRef.current = next;
          return next;
        });

        if (!detailDirtyRef.current) {
          setDetailDirty(false);
          setNotice(`Penilaian terintegrasi ${snapshot.student_name} tersimpan otomatis.`);
        }
      }
    } catch (err) {
      detailDirtyRef.current = true;
      setDetailDirty(true);
      setNotice(`Gagal auto-save penilaian detail: ${(err as Error).message}`);
    }
  };

  const updateFormState = (next: DeepLearningAssessmentRow) => {
    formStateRef.current = next;
    detailDirtyRef.current = true;
    setFormState(next);
    setDetailDirty(true);
    if (detailTimerRef.current) clearTimeout(detailTimerRef.current);
    detailTimerRef.current = setTimeout(() => {
      flushDetail();
    }, 550);
  };

  useEffect(() => {
    return registerAutoSaveFlusher(async () => {
      await Promise.all([flushMatrixDirty(), flushDetail()]);
    });
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        subject_id: String(subjectId),
        semester_id: String(semesterId),
        academic_year_id: String(academicYearId),
      });
      if (classId) params.set('class_id', String(classId));

      const res = await apiFetch<DeepLearningApiResponse>(`/api/deep-learning?${params.toString()}`);
      rowsRef.current = res.rows;
      dirtyMatrixIdsRef.current.clear();
      setRows(res.rows);
      setObservations(res.observations);
      setSummary(res.summary);
      setMatrixDirty(false);

      if (res.rows.length > 0) {
        const targetId =
          selectedStudentId && res.rows.some((r) => r.student_id === selectedStudentId)
            ? selectedStudentId
            : res.rows[0].student_id;
        setSelectedStudentId(targetId);
        const found = res.rows.find((r) => r.student_id === targetId) || res.rows[0];
        const copy = { ...found };
        formStateRef.current = copy;
        detailDirtyRef.current = false;
        setFormState(copy);
        setDetailDirty(false);
        if (!obsForm.student_id || !res.rows.some((r) => r.student_id === obsForm.student_id)) {
          setObsForm((prev) => ({ ...prev, student_id: res.rows[0].student_id }));
        }
      } else {
        formStateRef.current = null;
        detailDirtyRef.current = false;
        setFormState(null);
        setDetailDirty(false);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const capturedCtx = { subjectId, semesterId, academicYearId, canEdit, subTab };
    loadData();
    return () => {
      flushMatrixDirty(capturedCtx);
      flushDetail(capturedCtx);
    };
  }, [subjectId, classId, semesterId, academicYearId]);

  const selectStudentForDetail = async (studentId: number) => {
    await flushDetail();
    setSelectedStudentId(studentId);
    const found = rowsRef.current.find((r) => r.student_id === studentId);
    if (found) {
      const copy = { ...found };
      formStateRef.current = copy;
      detailDirtyRef.current = false;
      setFormState(copy);
      setDetailDirty(false);
    }
  };

  const handleInlineUpdate = async (
    row: DeepLearningAssessmentRow,
    field: keyof DeepLearningAssessmentRow,
    rawVal: string
  ) => {
    if (!canEdit) return;
    const numeric = rawVal === '' ? null : Math.max(0, Math.min(100, Number(rawVal)));
    dirtyMatrixIdsRef.current.delete(row.student_id);
    try {
      const metrics = await apiFetch<{
        success: boolean;
        profile_avg: number | null;
        principles_avg: number | null;
        experience_avg: number | null;
        integrated_score: number | null;
        predicate: string;
      }>('/api/deep-learning/inline', {
        method: 'PATCH',
        body: JSON.stringify({
          student_id: row.student_id,
          class_id: row.class_id,
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          field,
          value: numeric,
        }),
      });
      setRows((prev) => {
        const next = prev.map((r) =>
          r.student_id === row.student_id
            ? {
                ...r,
                [field]: numeric,
                profile_avg: metrics.profile_avg,
                principles_avg: metrics.principles_avg,
                experience_avg: metrics.experience_avg,
                integrated_score: metrics.integrated_score,
                predicate: metrics.predicate,
              }
            : r
        );
        rowsRef.current = next;
        return next;
      });
      setNotice(`Nilai ${String(field)} untuk ${row.student_name} tersimpan otomatis.`);
      if (dirtyMatrixIdsRef.current.size === 0) setMatrixDirty(false);
    } catch (err) {
      dirtyMatrixIdsRef.current.add(row.student_id);
      setMatrixDirty(true);
      setNotice(`Gagal menyimpan ${String(field)}: ${(err as Error).message}`);
    }
  };

  const handleBatchSaveMatrix = async () => {
    if (!canEdit) return;
    if (matrixTimerRef.current) {
      clearTimeout(matrixTimerRef.current);
      matrixTimerRef.current = null;
    }
    setSavingMatrix(true);
    try {
      const res = await apiFetch<{ updated: number }>('/api/deep-learning/batch', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          rows: rowsRef.current,
        }),
      });
      dirtyMatrixIdsRef.current.clear();
      setMatrixDirty(false);
      setNotice(`Semua nilai Matriks 8 Profil Lulusan & PM (${res.updated} siswa) berhasil disimpan permanen.`);
      loadData();
    } catch (err) {
      setNotice(`Gagal menyimpan matriks: ${(err as Error).message}`);
    } finally {
      setSavingMatrix(false);
    }
  };

  const handleSaveDetail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formStateRef.current || !canEdit) return;
    if (detailTimerRef.current) {
      clearTimeout(detailTimerRef.current);
      detailTimerRef.current = null;
    }
    setSavingDetail(true);
    try {
      await apiFetch('/api/deep-learning/upsert', {
        method: 'POST',
        body: JSON.stringify({
          ...formStateRef.current,
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
        }),
      });
      detailDirtyRef.current = false;
      setDetailDirty(false);
      setNotice(`Penilaian terintegrasi 8 Profil Lulusan & Pembelajaran Mendalam untuk ${formStateRef.current.student_name} berhasil disimpan.`);
      loadData();
    } finally {
      setSavingDetail(false);
    }
  };

  const handleAddObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !obsForm.student_id) return;
    const st = rows.find((r) => r.student_id === obsForm.student_id);
    if (!st) return;
    await apiFetch('/api/deep-learning/observations', {
      method: 'POST',
      body: JSON.stringify({
        ...obsForm,
        class_id: st.class_id,
        subject_id: subjectId,
        semester_id: semesterId,
        academic_year_id: academicYearId,
      }),
    });
    setObsForm((prev) => ({ ...prev, teacher_observation: '', student_reflection: '' }));
    setNotice(`Observasi terintegrasi untuk ${st.student_name} berhasil dicatat.`);
    loadData();
  };

  const handleDeleteObservation = async (id: number) => {
    await apiFetch(`/api/deep-learning/observations/${id}`, { method: 'DELETE' });
    setNotice('Catatan observasi telah dihapus.');
    loadData();
  };

  const handleUploadDeepLearning = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const mapped = raw.map((r) => ({
        nisn: pickCell(r, 'NISN', 'nisn'),
        p_keimanan: pickNumCell(r, 'Beriman & Akhlak Mulia', 'Keimanan', 'p_keimanan'),
        p_kewargaan: pickNumCell(r, 'Kewargaan', 'p_kewargaan'),
        p_penalaran_kritis: pickNumCell(r, 'Penalaran Kritis', 'p_penalaran_kritis'),
        p_kreativitas: pickNumCell(r, 'Kreativitas', 'p_kreativitas'),
        p_kolaborasi: pickNumCell(r, 'Kolaborasi', 'p_kolaborasi'),
        p_kemandirian: pickNumCell(r, 'Kemandirian', 'p_kemandirian'),
        p_kesehatan: pickNumCell(r, 'Kesehatan', 'p_kesehatan'),
        p_komunikasi: pickNumCell(r, 'Komunikasi', 'p_komunikasi'),
        pr_berkesadaran: pickNumCell(r, 'Prinsip: Berkesadaran', 'Berkesadaran', 'pr_berkesadaran'),
        pr_bermakna: pickNumCell(r, 'Prinsip: Bermakna', 'Bermakna', 'pr_bermakna'),
        pr_menggembirakan: pickNumCell(r, 'Prinsip: Menggembirakan', 'Menggembirakan', 'pr_menggembirakan'),
        exp_memahami: pickNumCell(r, 'Pengalaman: Memahami', 'Memahami', 'exp_memahami'),
        exp_mengaplikasi: pickNumCell(r, 'Pengalaman: Mengaplikasi', 'Mengaplikasi', 'exp_mengaplikasi'),
        exp_merefleksikan: pickNumCell(r, 'Pengalaman: Merefleksikan', 'Merefleksikan', 'exp_merefleksikan'),
        integration_note: pickCell(r, 'Catatan Integrasi', 'integration_note'),
      }));
      const res = await apiFetch<{ updated: number; unmatched: string[] }>('/api/deep-learning/import-bulk', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          rows: mapped,
        }),
      });
      setNotice(
        `Unggah berkas 8 Profil & Pembelajaran Mendalam selesai: ${res.updated} siswa diperbarui (${res.unmatched.length} NISN tidak cocok).`
      );
      loadData();
    } catch (err) {
      setNotice(`Gagal mengunggah berkas: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const toggleObsDimension = (key: GraduateProfileKey) => {
    setObsForm((prev) => {
      const exists = prev.profile_dimensions.includes(key);
      const next = exists
        ? prev.profile_dimensions.filter((k) => k !== key)
        : [...prev.profile_dimensions, key];
      return { ...prev, profile_dimensions: next.length > 0 ? next : [key] };
    });
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.student_name.toLowerCase().includes(q) ||
        r.nisn.toLowerCase().includes(q) ||
        r.class_name.toLowerCase().includes(q)
    );
  }, [rows, search]);

  const detailRadarItems = useMemo(() => {
    if (!formState) return [];
    return GRADUATE_PROFILE_DIMENSIONS.map((d) => ({
      label: d.shortLabel,
      value: Number(formState[d.key] ?? 0),
    }));
  }, [formState]);

  const computeAlignmentScore = (
    row: DeepLearningAssessmentRow,
    dimKey: GraduateProfileKey,
    linkedPrinciples: DeepLearningPrinciple[],
    linkedExperiences: LearningExperienceStage[]
  ) => {
    const dimScore = row[dimKey];
    const pMap: Record<DeepLearningPrinciple, number | null> = {
      Berkesadaran: row.pr_berkesadaran,
      Bermakna: row.pr_bermakna,
      Menggembirakan: row.pr_menggembirakan,
    };
    const eMap: Record<LearningExperienceStage, number | null> = {
      Memahami: row.exp_memahami,
      Mengaplikasi: row.exp_mengaplikasi,
      Merefleksikan: row.exp_merefleksikan,
    };
    const vals = [
      dimScore,
      ...linkedPrinciples.map((p) => pMap[p]),
      ...linkedExperiences.map((e) => eMap[e]),
    ].filter((v): v is number => v !== null && v !== undefined);
    if (vals.length === 0) return null;
    return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1));
  };

  return (
    <div className="space-y-5">
      {/* Contextual Header & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#17325C]">
            Penilaian 8 Profil Lulusan & Pembelajaran Mendalam Terintegrasi
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Integrasi 8 Dimensi Profil Lulusan · 3 Prinsip (Berkesadaran, Bermakna, Menggembirakan) · 3 Pengalaman Belajar (Memahami, Mengaplikasi, Merefleksikan)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={subjectId}
            onChange={(e) => onSelectSubject(Number(e.target.value))}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={classId ?? ''}
            onChange={(e) => onSelectClass(e.target.value ? Number(e.target.value) : null)}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="">Semua Kelas</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                Kelas {c.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => exportDeepLearningExcel(rows, activeSubject?.name || 'Mapel', activeSemester?.name || 'Ganjil')}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            onClick={() =>
              exportDeepLearningPDF(rows, {
                subjectName: activeSubject?.name || '',
                className: activeClass?.name || 'Semua Kelas',
                semesterName: activeSemester?.name || 'Ganjil',
                teacherName: activeSubject?.teacher_name || user.full_name,
                principalName: settings.principal_name,
                principalNip: settings.principal_nip,
              })
            }
            className="px-3 py-2 rounded-lg bg-[#17325C] hover:bg-[#1E4078] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF A4
          </button>
        </div>
      </div>

      <FileTransferBar
        title="Template & Upload Berkas 8 Profil Lulusan & Pembelajaran Mendalam"
        formatHint="Kolom: NISN, Nama Siswa, 8 Dimensi Profil (0–100), 3 Prinsip PM (Berkesadaran/Bermakna/Menggembirakan), 3 Pengalaman (Memahami/Mengaplikasi/Merefleksikan), Catatan Integrasi"
        onDownloadTemplate={() =>
          downloadDeepLearningTemplateExcel(rows, activeSubject?.name || 'Mapel', activeClass?.name || 'Semua_Kelas')
        }
        onUploadFile={handleUploadDeepLearning}
        canUpload={canEdit}
        uploading={uploading}
        sampleRows={SAMPLE_EXAMPLES.deep_learning}
        readOnlyNotice={subjectLockNotice}
      />

      {notice && (
        <div className="px-4 py-2.5 rounded-lg bg-sky-50 border border-sky-200 text-xs font-medium text-[#17325C] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#0284C7] shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Segmented Sub-Tab Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            onClick={async () => {
              await Promise.all([flushMatrixDirty(), flushDetail()]);
              setSubTab('matrix');
            }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'matrix' ? 'bg-[#17325C] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            1. Matriks Kelas & Input Cepat
          </button>
          <button
            onClick={async () => {
              await flushMatrixDirty();
              setSubTab('detail');
            }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'detail' ? 'bg-[#0284C7] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            2. Penilaian Terintegrasi per Siswa
          </button>
          <button
            onClick={async () => {
              await Promise.all([flushMatrixDirty(), flushDetail()]);
              setSubTab('observations');
            }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'observations' ? 'bg-[#D97706] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            3. Log Observasi Kelas ({observations.length})
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama / NISN / kelas..."
            className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-56"
          />
        </div>
      </div>

      {/* Overview Radar & Averages */}
      {summary && subTab === 'matrix' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5">
            <GraduateProfileRadarChart
              items={summary.dimensions.map((d) => ({
                label: DIM_LABEL_MAP[d.key] || d.label,
                value: d.average,
              }))}
              title="Peta Rata-rata 8 Profil Lulusan"
              subtitle={`Dinilai: ${summary.assessed_count}/${rows.length} siswa · Indeks Terintegrasi: ${summary.avg_integrated.toFixed(2)}`}
            />
          </div>
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <HorizontalBarChart
              title="3 Prinsip Pembelajaran Mendalam"
              subtitle="Penilaian guru terhadap suasana & keterlibatan murid"
              items={summary.principles.map((p, idx) => ({
                label: p.label,
                value: p.average,
                color: ['#17325C', '#0284C7', '#D97706'][idx % 3],
              }))}
            />
            <HorizontalBarChart
              title="3 Pengalaman Belajar Murid"
              subtitle="Tahapan konstruksi konsep hingga refleksi diri"
              items={summary.experiences.map((ex, idx) => ({
                label: ex.label,
                value: ex.average,
                color: ['#0284C7', '#7C3E1D', '#B91C1C'][idx % 3],
              }))}
            />
            <div className="sm:col-span-2 bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-slate-500">Indeks Terintegrasi</div>
                <div className="text-2xl font-bold font-mono text-[#17325C] mt-1 tabular-nums">
                  {summary.avg_integrated.toFixed(2)}
                </div>
                <div className="text-[11px] text-slate-400">50% Profil · 25% Prinsip · 25% Pengalaman</div>
              </div>
              <div>
                <div className="text-slate-500">Dimensi Tertinggi</div>
                <div className="text-sm font-bold text-[#0284C7] mt-1.5">
                  {[...summary.dimensions].sort((a, b) => b.average - a.average)[0]?.label || '—'}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Skor {[...summary.dimensions].sort((a, b) => b.average - a.average)[0]?.average.toFixed(1) || '0'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Prinsip Terkuat</div>
                <div className="text-sm font-bold text-[#D97706] mt-1.5">
                  {[...summary.principles].sort((a, b) => b.average - a.average)[0]?.label || '—'}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Skor {[...summary.principles].sort((a, b) => b.average - a.average)[0]?.average.toFixed(1) || '0'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Pengalaman Terbaik</div>
                <div className="text-sm font-bold text-[#7C3E1D] mt-1.5">
                  {[...summary.experiences].sort((a, b) => b.average - a.average)[0]?.label || '—'}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Skor {[...summary.experiences].sort((a, b) => b.average - a.average)[0]?.average.toFixed(1) || '0'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: MATRIX SPREADSHEET */}
      {subTab === 'matrix' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <span className="font-semibold text-slate-800">
                Matriks Penilaian 8 Profil Lulusan, 3 Prinsip & 3 Pengalaman Belajar ({filteredRows.length} siswa)
              </span>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {canEdit
                  ? 'Ubah angka (0–100) langsung pada sel atau klik nama siswa untuk penilaian detail & catatan.'
                  : 'Mode pantau · Klik nama siswa untuk melihat profil lengkap.'}
              </p>
            </div>
            {canEdit && (
              <div className="flex items-center gap-2.5">
                <span
                  className={`text-[11px] font-semibold ${
                    matrixDirty ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {matrixDirty ? 'Perubahan belum disimpan massal' : 'Semua data tersimpan'}
                </span>
                <button
                  type="button"
                  onClick={handleBatchSaveMatrix}
                  disabled={savingMatrix || rows.length === 0}
                  className="px-3.5 py-2 rounded-lg bg-[#17325C] hover:bg-[#1E4078] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingMatrix ? 'Menyimpan...' : 'Simpan Semua Matriks'}
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto melverse-scroll">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-[#17325C] text-white">
                  <th rowSpan={2} className="border border-slate-600/50 py-2 px-2.5 text-left sticky left-0 bg-[#17325C] z-10 min-w-[165px]">
                    Nama Siswa
                  </th>
                  <th rowSpan={2} className="border border-slate-600/50 py-2 px-2 text-center">Kls</th>
                  <th colSpan={8} className="border border-slate-600/50 py-1 px-2 text-center bg-[#17325C]">
                    8 Dimensi Profil Lulusan
                  </th>
                  <th colSpan={3} className="border border-slate-600/50 py-1 px-2 text-center bg-[#0284C7]">
                    Prinsip PM
                  </th>
                  <th colSpan={3} className="border border-slate-600/50 py-1 px-2 text-center bg-[#7C3E1D]">
                    Pengalaman Belajar
                  </th>
                  <th rowSpan={2} className="border border-slate-600/50 py-2 px-2 text-right bg-[#17325C]">Indeks</th>
                  <th rowSpan={2} className="border border-slate-600/50 py-2 px-2 text-left bg-[#17325C] min-w-[120px]">Predikat</th>
                </tr>
                <tr className="bg-slate-800 text-slate-100 text-[10px]">
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Beriman, Bertakwa & Berakhlak Mulia">Iman</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Kewargaan">Warga</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Penalaran Kritis">Kritis</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Kreativitas">Kreatif</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Kolaborasi">Kolab</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Kemandirian">Mandiri</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Kesehatan">Sehat</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center" title="Komunikasi">Komun</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center bg-[#0369A1]" title="Berkesadaran">Sadar</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center bg-[#0369A1]" title="Bermakna">Makna</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center bg-[#0369A1]" title="Menggembirakan">Gembira</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center bg-[#633015]" title="Memahami">Paham</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center bg-[#633015]" title="Mengaplikasi">Aplik</th>
                  <th className="border border-slate-600/40 py-1 px-1.5 text-center bg-[#633015]" title="Merefleksikan">Reflek</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={18} className="py-8 text-center text-slate-500">
                      Memuat matriks Profil Lulusan & Pembelajaran Mendalam...
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={18} className="py-8 text-center text-slate-500">
                      Tidak ada data siswa pada filter ini.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const editableKeys: (keyof DeepLearningAssessmentRow)[] = [
                      'p_keimanan',
                      'p_kewargaan',
                      'p_penalaran_kritis',
                      'p_kreativitas',
                      'p_kolaborasi',
                      'p_kemandirian',
                      'p_kesehatan',
                      'p_komunikasi',
                      'pr_berkesadaran',
                      'pr_bermakna',
                      'pr_menggembirakan',
                      'exp_memahami',
                      'exp_mengaplikasi',
                      'exp_merefleksikan',
                    ];
                    return (
                      <tr key={row.student_id} className="hover:bg-slate-50/90">
                        <td className="border-r border-slate-200 py-1.5 px-2.5 sticky left-0 bg-white z-10">
                          <button
                            type="button"
                            onClick={() => {
                              selectStudentForDetail(row.student_id);
                              setSubTab('detail');
                            }}
                            className="font-semibold text-[#17325C] hover:underline text-left block truncate max-w-[155px]"
                            title="Buka Penilaian Detail"
                          >
                            {row.student_name}
                          </button>
                          <div className="text-[10px] font-mono text-slate-400">
                            <button
                              type="button"
                              onClick={() => onOpenProfile(row.student_id)}
                              className="hover:text-[#0284C7] hover:underline"
                            >
                              Profil · {row.nisn}
                            </button>
                          </div>
                        </td>
                        <td className="border-r border-slate-200 py-1.5 px-2 text-center font-medium text-slate-600">
                          {row.class_name}
                        </td>
                        {editableKeys.map((field) => {
                          const val = row[field] as number | null;
                          return (
                            <td key={String(field)} className="border-r border-slate-100 p-0.5 text-center">
                              {canEdit ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={val ?? ''}
                                  onFocus={(e) => {
                                    focusedMatrixValRef.current = e.target.value;
                                  }}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const parsed =
                                      raw === ''
                                        ? null
                                        : Math.max(0, Math.min(100, Number(raw)));
                                    setRows((prev) => {
                                      const next = prev.map((r) =>
                                        r.student_id === row.student_id
                                          ? { ...r, [field]: parsed }
                                          : r
                                      );
                                      rowsRef.current = next;
                                      return next;
                                    });
                                    dirtyMatrixIdsRef.current.add(row.student_id);
                                    setMatrixDirty(true);
                                    scheduleMatrixAutoSave();
                                  }}
                                  onBlur={(e) => {
                                    const next = e.target.value.trim();
                                    if (
                                      next !== focusedMatrixValRef.current.trim() ||
                                      dirtyMatrixIdsRef.current.has(row.student_id)
                                    ) {
                                      handleInlineUpdate(row, field, next);
                                    }
                                  }}
                                  className="w-11 py-1 px-1 text-center font-mono tabular-nums rounded border border-transparent hover:border-slate-300 focus:border-[#0284C7] focus:bg-sky-50/40 focus:outline-none"
                                />
                              ) : (
                                <span className="font-mono tabular-nums text-slate-800">{formatScore(val)}</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="border-r border-slate-200 py-1.5 px-2 text-right font-mono font-bold text-[#17325C] tabular-nums">
                          {formatScore(row.integrated_score)}
                        </td>
                        <td className="py-1.5 px-2 text-slate-700 font-medium whitespace-nowrap">
                          {row.predicate}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: INTEGRATED PER-STUDENT ASSESSMENT & ALIGNMENT MATRIX */}
      {subTab === 'detail' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-semibold text-slate-700">Pilih Siswa:</label>
              <select
                value={selectedStudentId}
                onChange={(e) => selectStudentForDetail(Number(e.target.value))}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white min-w-[240px]"
              >
                {rows.map((r) => (
                  <option key={r.student_id} value={r.student_id}>
                    {r.student_name} ({r.class_name}) — Indeks {formatScore(r.integrated_score)}
                  </option>
                ))}
              </select>
            </div>

            {formState && (
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="text-slate-500">
                  Rata-rata 8 Profil: <strong className="font-mono text-[#17325C]">{formatScore(formState.profile_avg)}</strong>
                </span>
                <span className="text-slate-500">
                  Prinsip PM: <strong className="font-mono text-[#0284C7]">{formatScore(formState.principles_avg)}</strong>
                </span>
                <span className="text-slate-500">
                  Pengalaman Belajar: <strong className="font-mono text-[#7C3E1D]">{formatScore(formState.experience_avg)}</strong>
                </span>
                <span className="text-slate-700 font-semibold">
                  Indeks Terintegrasi: <strong className="font-mono text-base text-[#17325C]">{formatScore(formState.integrated_score)}</strong> ({formState.predicate})
                </span>
              </div>
            )}
          </div>

          {formState ? (
            <form onSubmit={handleSaveDetail} className="space-y-5">
              {/* Top Split: Prinsip Pembelajaran Mendalam & Pengalaman Belajar + Radar */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-7 space-y-5">
                  {/* Blok A: 3 Prinsip Pembelajaran Mendalam */}
                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                    <div>
                      <h3 className="text-sm font-bold text-[#17325C]">
                        A. Penilaian Prinsip Pembelajaran Mendalam (Guru terhadap Murid)
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Evaluasi keterlibatan Berkesadaran, Bermakna, dan Menggembirakan selama proses belajar
                      </p>
                    </div>
                    <div className="space-y-3.5">
                      {DEEP_LEARNING_PRINCIPLES.map((pr) => (
                        <div key={pr.key} className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-xs font-bold text-slate-900">{pr.label}</div>
                              <div className="text-[11px] text-slate-500">{pr.subtitle}</div>
                            </div>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={!canEdit}
                              value={formState[pr.key] ?? ''}
                              onChange={(e) =>
                                updateFormState({
                                  ...formState,
                                  [pr.key]: e.target.value === '' ? null : Number(e.target.value),
                                })
                              }
                              onBlur={() => {
                                if (detailDirtyRef.current) flushDetail();
                              }}
                              className="w-20 px-2.5 py-1.5 text-sm font-bold font-mono text-right border border-slate-300 rounded-lg bg-white tabular-nums"
                            />
                          </div>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={formState[pr.noteKey] || ''}
                            onChange={(e) => updateFormState({ ...formState, [pr.noteKey]: e.target.value })}
                            onBlur={() => {
                              if (detailDirtyRef.current) flushDetail();
                            }}
                            placeholder={`Catatan guru untuk prinsip ${pr.label.toLowerCase()}...`}
                            className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Blok B: 3 Pengalaman Belajar */}
                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                    <div>
                      <h3 className="text-sm font-bold text-[#7C3E1D]">
                        B. Penilaian Pengalaman Belajar Murid
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tahap konstruksi konsep (Memahami), penerapan nyata (Mengaplikasi), dan metakognisi (Merefleksikan)
                      </p>
                    </div>
                    <div className="space-y-3.5">
                      {LEARNING_EXPERIENCES.map((ex) => (
                        <div key={ex.key} className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-xs font-bold text-slate-900">{ex.label}</div>
                              <div className="text-[11px] text-slate-500">{ex.subtitle}</div>
                            </div>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={!canEdit}
                              value={formState[ex.key] ?? ''}
                              onChange={(e) =>
                                updateFormState({
                                  ...formState,
                                  [ex.key]: e.target.value === '' ? null : Number(e.target.value),
                                })
                              }
                              onBlur={() => {
                                if (detailDirtyRef.current) flushDetail();
                              }}
                              className="w-20 px-2.5 py-1.5 text-sm font-bold font-mono text-right border border-slate-300 rounded-lg bg-white tabular-nums"
                            />
                          </div>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={formState[ex.noteKey] || ''}
                            onChange={(e) => updateFormState({ ...formState, [ex.noteKey]: e.target.value })}
                            onBlur={() => {
                              if (detailDirtyRef.current) flushDetail();
                            }}
                            placeholder={`Catatan tahapan ${ex.label.toLowerCase()}...`}
                            className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Right: Radar Chart + Integration Summary */}
                <div className="lg:col-span-5 space-y-5">
                  <GraduateProfileRadarChart
                    items={detailRadarItems}
                    title={`Profil Lulusan: ${formState.student_name}`}
                    subtitle={`${formState.class_name} · ${activeSubject?.name || ''}`}
                  />

                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-[#17325C]">Catatan Integrasi Pembelajaran Mendalam</h4>
                      {canEdit && (
                        <span className={`text-[11px] font-semibold ${detailDirty ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {detailDirty ? 'Menyimpan otomatis...' : 'Tersimpan otomatis'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      Sintesis perkembangan murid dari prinsip Berkesadaran, Bermakna, Menggembirakan dan pengalaman Memahami, Mengaplikasi, Merefleksikan terhadap 8 Profil Lulusan.
                    </p>
                    <textarea
                      rows={4}
                      disabled={!canEdit}
                      value={formState.integration_note}
                      onChange={(e) => updateFormState({ ...formState, integration_note: e.target.value })}
                      onBlur={() => {
                        if (detailDirtyRef.current) flushDetail();
                      }}
                      placeholder="Tuliskan sintesis ketercapaian 8 Profil Lulusan..."
                      className="w-full p-3 text-xs border border-slate-300 rounded-lg"
                    />
                    {canEdit && (
                      <button
                        type="submit"
                        disabled={savingDetail}
                        className="w-full py-2.5 px-4 rounded-lg bg-[#17325C] hover:bg-[#1E4078] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingDetail ? 'Menyimpan Penilaian...' : 'Simpan Seluruh Penilaian Terintegrasi'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Blok C: 8 Dimensi Profil Lulusan & Matriks Integrasi */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#17325C]">
                      C. 8 Dimensi Profil Lulusan & Pemetaan Integrasi Pembelajaran Mendalam
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Setiap dimensi menampilkan keterkaitan langsung dengan Prinsip Pembelajaran Mendalam dan Tahap Pengalaman Belajar
                    </p>
                  </div>
                  {canEdit && formState.critical_thinking_ref !== null && formState.critical_thinking_ref !== undefined && (
                    <button
                      type="button"
                      onClick={() =>
                        updateFormState({
                          ...formState,
                          p_penalaran_kritis: Number(formState.critical_thinking_ref),
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#7C3E1D] border border-amber-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#D97706]" />
                      Ambil Nilai Penalaran Kritis ({formatScore(formState.critical_thinking_ref)})
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {GRADUATE_PROFILE_DIMENSIONS.map((dim) => {
                    const score = formState[dim.key];
                    const aligned = computeAlignmentScore(
                      formState,
                      dim.key,
                      dim.linkedPrinciples,
                      dim.linkedExperiences
                    );
                    return (
                      <div key={dim.key} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-bold text-slate-900 leading-snug">{dim.label}</div>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            disabled={!canEdit}
                            value={score ?? ''}
                            onChange={(e) =>
                              updateFormState({
                                ...formState,
                                [dim.key]: e.target.value === '' ? null : Number(e.target.value),
                              })
                            }
                            onBlur={() => {
                              if (detailDirtyRef.current) flushDetail();
                            }}
                            className="w-16 px-2 py-1 text-sm font-bold font-mono text-right border border-slate-300 rounded-lg bg-white tabular-nums shrink-0"
                          />
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">{dim.description}</p>
                        <div className="pt-2 border-t border-slate-200/80 text-[11px] space-y-1">
                          <div className="text-slate-500">
                            Prinsip: <span className="font-semibold text-[#0284C7]">{dim.linkedPrinciples.join(', ')}</span>
                          </div>
                          <div className="text-slate-500">
                            Pengalaman: <span className="font-semibold text-[#7C3E1D]">{dim.linkedExperiences.join(', ')}</span>
                          </div>
                          <div className="text-slate-500">
                            Skor Integrasi:{' '}
                            <span className="font-mono font-bold text-[#17325C] tabular-nums">
                              {aligned !== null ? aligned.toFixed(1) : '—'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </form>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              Belum ada data siswa pada filter kelas yang dipilih.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CLASSROOM INTEGRATED OBSERVATION LOG */}
      {subTab === 'observations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {canEdit && (
            <form onSubmit={handleAddObservation} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 text-xs">
              <h3 className="text-sm font-bold text-[#17325C]">Catat Observasi Pembelajaran Mendalam</h3>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Siswa</label>
                <select
                  value={obsForm.student_id}
                  onChange={(e) => setObsForm({ ...obsForm, student_id: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {rows.map((r) => (
                    <option key={r.student_id} value={r.student_id}>
                      {r.student_name} ({r.class_name})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Prinsip Pembelajaran</label>
                  <select
                    value={obsForm.principle_type}
                    onChange={(e) =>
                      setObsForm({ ...obsForm, principle_type: e.target.value as DeepLearningPrinciple })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Berkesadaran">Berkesadaran</option>
                    <option value="Bermakna">Bermakna</option>
                    <option value="Menggembirakan">Menggembirakan</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Pengalaman Belajar</label>
                  <select
                    value={obsForm.experience_stage}
                    onChange={(e) =>
                      setObsForm({ ...obsForm, experience_stage: e.target.value as LearningExperienceStage })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Memahami">Memahami</option>
                    <option value="Mengaplikasi">Mengaplikasi</option>
                    <option value="Merefleksikan">Merefleksikan</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Dimensi Profil Lulusan yang Tampak (pilih 1 atau lebih)
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {GRADUATE_PROFILE_DIMENSIONS.map((d) => {
                    const checked = obsForm.profile_dimensions.includes(d.key);
                    return (
                      <button
                        type="button"
                        key={d.key}
                        onClick={() => toggleObsDimension(d.key)}
                        className={`px-2.5 py-1.5 rounded-lg border text-left font-medium transition-colors truncate ${
                          checked
                            ? 'bg-[#17325C] text-white border-[#17325C]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {d.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Skor Observasi (0–100)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={obsForm.score}
                    onChange={(e) => setObsForm({ ...obsForm, score: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal</label>
                  <input
                    type="date"
                    value={obsForm.assessed_at}
                    onChange={(e) => setObsForm({ ...obsForm, assessed_at: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Observasi Guru terhadap Murid</label>
                <textarea
                  rows={2}
                  required
                  value={obsForm.teacher_observation}
                  onChange={(e) => setObsForm({ ...obsForm, teacher_observation: e.target.value })}
                  placeholder="Contoh: Murid berinisiatif memimpin diskusi kelompok dengan santun dan argumentatif..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Refleksi Murid (Opsional)</label>
                <textarea
                  rows={2}
                  value={obsForm.student_reflection}
                  onChange={(e) => setObsForm({ ...obsForm, student_reflection: e.target.value })}
                  placeholder="Apa yang dirasakan dan dipelajari murid setelah aktivitas?"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                Simpan Observasi Terintegrasi
              </button>
            </form>
          )}

          <div className={`${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5`}>
            <h3 className="text-sm font-bold text-slate-900 mb-3">
              Riwayat Observasi Terintegrasi ({observations.length})
            </h3>
            <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto melverse-scroll text-xs">
              {observations.length === 0 ? (
                <p className="py-8 text-center text-slate-500">Belum ada observasi yang dicatat pada mapel ini.</p>
              ) : (
                observations.map((obs) => (
                  <div key={obs.id} className="py-3.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-bold text-[#17325C]">
                          {obs.student_name} · {obs.class_name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Prinsip: <strong className="text-[#0284C7]">{obs.principle_type}</strong> · Pengalaman:{' '}
                          <strong className="text-[#7C3E1D]">{obs.experience_stage}</strong> · Tanggal{' '}
                          <span className="font-mono">{obs.assessed_at}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-mono font-bold text-sm text-[#17325C] tabular-nums">
                          {obs.score.toFixed(1)}
                        </span>
                        {canEdit && (
                          <button
                            onClick={() => handleDeleteObservation(obs.id)}
                            className="p-1 text-slate-400 hover:text-[#B91C1C]"
                            title="Hapus observasi"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-slate-700 leading-relaxed">{obs.teacher_observation}</p>
                    {obs.student_reflection && (
                      <p className="text-slate-500 italic">Refleksi Murid: “{obs.student_reflection}”</p>
                    )}
                    <div className="text-[11px] text-slate-500">
                      Profil Lulusan Terkait:{' '}
                      <span className="font-semibold text-slate-800">
                        {obs.profile_dimensions.map((k) => DIM_LABEL_MAP[k] || k).join(' · ')}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
