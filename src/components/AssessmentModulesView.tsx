import React, { useEffect, useRef, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Save, Plus, Trash2, Download, FileText, CheckCircle2, Calendar } from 'lucide-react';
import { apiFetch, downloadExcelSheet, formatScore, registerAutoSaveFlusher } from '../utils/api';
import {
  downloadAssignmentsTemplateExcel,
  downloadCriticalThinkingTemplateExcel,
  downloadDailyTestsTemplateExcel,
  downloadSimpleAssessmentTemplateExcel,
  pickCell,
  pickNumCell,
  readSpreadsheetRows,
} from '../utils/excelTransfer';
import { canEditSubject, getSubjectAccessNotice } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import { FileTransferBar } from './FileTransferBar';
import { LearningObjectivesView } from './LearningObjectivesView';
import type {
  AssignmentEntry,
  AttendanceStatus,
  AuthUser,
  CriticalThinkingEntry,
  DailyTestEntry,
  InitialAssessment,
  Meeting,
  MidtermOrFinalScore,
  SchoolClass,
  Subject,
  SubmissionStatus,
} from '../types/melverse';

export function AssessmentModulesView({
  mode,
  user,
  classes,
  subjects,
  subjectId,
  classId,
  semesterId,
  academicYearId,
  onSelectSubject,
  onSelectClass,
}: {
  mode: 'initial_assessments' | 'assignments' | 'critical_thinking' | 'daily_tests' | 'midterm' | 'final_exam';
  user: AuthUser;
  classes: SchoolClass[];
  subjects: Subject[];
  subjectId: number;
  classId: number;
  semesterId: number;
  academicYearId: number;
  onSelectSubject: (id: number) => void;
  onSelectClass: (id: number) => void;
}) {
  const [savedBanner, setSavedBanner] = useState('');
  const [uploading, setUploading] = useState(false);
  const [savingBatch, setSavingBatch] = useState(false);
  const [simpleDirty, setSimpleDirty] = useState(false);
  const [assignDirty, setAssignDirty] = useState(false);
  const [uhDirty, setUhDirty] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  // Asesmen Awal / UTS / AAS state
  const [simpleRows, setSimpleRows] = useState<
    {
      student_id: number;
      nisn: string;
      student_name: string;
      class_id: number;
      class_name: string;
      score: string;
      note: string;
      date: string;
    }[]
  >([]);

  // Assignments 20 Meetings + Interactive Attendance Spreadsheet state
  const [sheetMode, setSheetMode] = useState<'scores' | 'attendance' | 'objectives'>('scores');
  const [assignStudents, setAssignStudents] = useState<
    { id: number; nisn: string; full_name: string; class_id: number; class_name: string }[]
  >([]);
  const [assignMeetings, setAssignMeetings] = useState<Meeting[]>([]);
  const [assignMap, setAssignMap] = useState<Record<string, AssignmentEntry>>({});
  const [selectedCell, setSelectedCell] = useState<{ studentId: number; meeting: number } | null>(null);

  const canEdit =
    mode === 'assignments' && user.role === 'wali_kelas' && sheetMode === 'attendance'
      ? true
      : canEditSubject(user, subjectId);
  const subjectLockNotice = getSubjectAccessNotice(user, subjects, subjectId);

  // Critical Thinking state
  const [critRows, setCritRows] = useState<CriticalThinkingEntry[]>([]);
  const [critForm, setCritForm] = useState({
    student_id: 0,
    activity_title: 'Diskusi Penalaran Terbuka',
    teacher_question: '',
    student_answer: '',
    accuracy_score: 85,
    analysis_score: 85,
    reasoning_score: 85,
    expression_score: 85,
    conclusion_score: 85,
  });

  // Daily Tests (UH) state
  const [uhStudents, setUhStudents] = useState<
    { id: number; nisn: string; full_name: string; class_id: number; class_name: string }[]
  >([]);
  const [uhMap, setUhMap] = useState<Record<string, DailyTestEntry>>({});
  const [uhColCount, setUhColCount] = useState(10);

  const ctxRef = useRef({ mode, classId, subjectId, semesterId, academicYearId, canEdit, sheetMode });
  ctxRef.current = { mode, classId, subjectId, semesterId, academicYearId, canEdit, sheetMode };

  const simpleRowsRef = useRef(simpleRows);
  const dirtySimpleIdsRef = useRef<Set<number>>(new Set());
  const simpleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const assignMapRef = useRef(assignMap);
  const dirtyAssignKeysRef = useRef<Set<string>>(new Set());
  const assignTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const uhMapRef = useRef(uhMap);
  const dirtyUhKeysRef = useRef<Set<string>>(new Set());
  const uhTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notifySaved = (msg: string) => {
    setSavedBanner(msg);
    setTimeout(() => setSavedBanner(''), 3500);
  };

  const flushSimpleDirty = async (forceCtx?: typeof ctxRef.current) => {
    const ctx = forceCtx || ctxRef.current;
    if (simpleTimerRef.current) {
      clearTimeout(simpleTimerRef.current);
      simpleTimerRef.current = null;
    }
    if (!ctx.canEdit || dirtySimpleIdsRef.current.size === 0) return;
    if (ctx.mode !== 'initial_assessments' && ctx.mode !== 'midterm' && ctx.mode !== 'final_exam') return;

    const dirtyIds = Array.from(dirtySimpleIdsRef.current);
    const snapshot = simpleRowsRef.current
      .filter((r) => dirtyIds.includes(r.student_id))
      .map((r) => ({
        student_id: r.student_id,
        class_id: r.class_id,
        score: r.score === '' ? null : Number(r.score),
        diagnostic_note: r.note,
        assessed_at: r.date,
        note: r.note,
        exam_date: r.date,
      }));
    if (snapshot.length === 0) {
      dirtySimpleIdsRef.current.clear();
      return;
    }
    dirtyIds.forEach((id) => dirtySimpleIdsRef.current.delete(id));

    const endpoint =
      ctx.mode === 'initial_assessments'
        ? '/api/initial-assessments'
        : ctx.mode === 'midterm'
        ? '/api/midterm'
        : '/api/final-exam';

    try {
      await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          entries: snapshot,
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
        }),
      });
      if (dirtySimpleIdsRef.current.size === 0) {
        setSimpleDirty(false);
        notifySaved(`Tersimpan otomatis ke database & Admin (${snapshot.length} siswa).`);
      }
    } catch (err) {
      dirtyIds.forEach((id) => dirtySimpleIdsRef.current.add(id));
      setSimpleDirty(true);
      notifySaved(`Gagal auto-save: ${(err as Error).message}`);
    }
  };

  const scheduleSimpleAutoSave = () => {
    if (simpleTimerRef.current) clearTimeout(simpleTimerRef.current);
    simpleTimerRef.current = setTimeout(() => {
      flushSimpleDirty();
    }, 450);
  };

  const flushAssignDirty = async (forceCtx?: typeof ctxRef.current) => {
    const ctx = forceCtx || ctxRef.current;
    if (assignTimerRef.current) {
      clearTimeout(assignTimerRef.current);
      assignTimerRef.current = null;
    }
    if (!ctx.canEdit || dirtyAssignKeysRef.current.size === 0) return;

    const dirtyKeys = Array.from(dirtyAssignKeysRef.current);
    const entries: {
      student_id: number;
      class_id: number;
      meeting_number: number;
      score: number | null;
      submission_status: string;
      attendance_status: string;
      teacher_note: string;
      graded_at: string;
    }[] = [];

    for (const k of dirtyKeys) {
      const cell = assignMapRef.current[k];
      if (!cell || !cell.student_id || !cell.class_id || !cell.meeting_number) continue;
      entries.push({
        student_id: cell.student_id,
        class_id: cell.class_id,
        meeting_number: cell.meeting_number,
        score: cell.score ?? null,
        submission_status:
          cell.submission_status || (cell.score !== null && cell.score !== undefined ? 'Tepat Waktu' : 'Belum Dinilai'),
        attendance_status: cell.attendance_status || 'H',
        teacher_note: cell.teacher_note || '',
        graded_at: cell.graded_at || new Date().toISOString().slice(0, 10),
      });
    }
    dirtyKeys.forEach((k) => dirtyAssignKeysRef.current.delete(k));
    if (entries.length === 0) return;

    try {
      await apiFetch('/api/assignments/batch', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
          entries,
        }),
      });
      if (dirtyAssignKeysRef.current.size === 0) {
        setAssignDirty(false);
        notifySaved(`Tersimpan otomatis: Spreadsheet Tugas & Kehadiran (${entries.length} sel).`);
      }
    } catch (err) {
      dirtyKeys.forEach((k) => dirtyAssignKeysRef.current.add(k));
      setAssignDirty(true);
      notifySaved(`Gagal auto-save spreadsheet: ${(err as Error).message}`);
    }
  };

  const scheduleAssignAutoSave = () => {
    if (assignTimerRef.current) clearTimeout(assignTimerRef.current);
    assignTimerRef.current = setTimeout(() => {
      flushAssignDirty();
    }, 450);
  };

  const flushUhDirty = async (forceCtx?: typeof ctxRef.current) => {
    const ctx = forceCtx || ctxRef.current;
    if (uhTimerRef.current) {
      clearTimeout(uhTimerRef.current);
      uhTimerRef.current = null;
    }
    if (!ctx.canEdit || dirtyUhKeysRef.current.size === 0) return;

    const dirtyKeys = Array.from(dirtyUhKeysRef.current);
    const entries: {
      student_id: number;
      class_id: number;
      test_index: number;
      test_name: string;
      topic: string;
      score: number | null;
    }[] = [];

    for (const k of dirtyKeys) {
      const cell = uhMapRef.current[k];
      if (!cell || !cell.student_id || !cell.class_id || !cell.test_index) continue;
      entries.push({
        student_id: cell.student_id,
        class_id: cell.class_id,
        test_index: cell.test_index,
        test_name: cell.test_name || `UH ${cell.test_index}`,
        topic: cell.topic || `Bab ${Math.ceil(cell.test_index / 2)}`,
        score: cell.score ?? null,
      });
    }
    dirtyKeys.forEach((k) => dirtyUhKeysRef.current.delete(k));
    if (entries.length === 0) return;

    try {
      await apiFetch('/api/daily-tests/batch', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
          entries,
        }),
      });
      if (dirtyUhKeysRef.current.size === 0) {
        setUhDirty(false);
        notifySaved(`Tersimpan otomatis: Ulangan Harian (${entries.length} sel).`);
      }
    } catch (err) {
      dirtyKeys.forEach((k) => dirtyUhKeysRef.current.add(k));
      setUhDirty(true);
      notifySaved(`Gagal auto-save Ulangan Harian: ${(err as Error).message}`);
    }
  };

  const scheduleUhAutoSave = () => {
    if (uhTimerRef.current) clearTimeout(uhTimerRef.current);
    uhTimerRef.current = setTimeout(() => {
      flushUhDirty();
    }, 450);
  };

  const flushAllModules = async (forceCtx?: typeof ctxRef.current) => {
    await Promise.all([flushSimpleDirty(forceCtx), flushAssignDirty(forceCtx), flushUhDirty(forceCtx)]);
  };

  useEffect(() => {
    return registerAutoSaveFlusher(() => flushAllModules());
  }, []);

  useEffect(() => {
    const capturedCtx = { mode, classId, subjectId, semesterId, academicYearId, canEdit, sheetMode };
    const q = `class_id=${classId}&subject_id=${subjectId}&semester_id=${semesterId}&academic_year_id=${academicYearId}`;

    if (mode === 'initial_assessments') {
      apiFetch<InitialAssessment[]>(`/api/initial-assessments?${q}`).then((rows) => {
        const mapped = rows.map((r) => ({
          student_id: r.student_id,
          nisn: r.nisn || '',
          student_name: r.student_name || '',
          class_id: r.class_id,
          class_name: r.class_name || '',
          score: r.score !== null && r.score !== undefined ? String(r.score) : '',
          note: r.diagnostic_note || '',
          date: r.assessed_at || new Date().toISOString().slice(0, 10),
        }));
        simpleRowsRef.current = mapped;
        dirtySimpleIdsRef.current.clear();
        setSimpleDirty(false);
        setSimpleRows(mapped);
      });
    } else if (mode === 'midterm' || mode === 'final_exam') {
      const url = mode === 'midterm' ? `/api/midterm?${q}` : `/api/final-exam?${q}`;
      apiFetch<MidtermOrFinalScore[]>(url).then((rows) => {
        const mapped = rows.map((r) => ({
          student_id: r.student_id,
          nisn: r.nisn || '',
          student_name: r.student_name || '',
          class_id: r.class_id,
          class_name: r.class_name || '',
          score: r.score !== null && r.score !== undefined ? String(r.score) : '',
          note: r.note || '',
          date: r.exam_date || new Date().toISOString().slice(0, 10),
        }));
        simpleRowsRef.current = mapped;
        dirtySimpleIdsRef.current.clear();
        setSimpleDirty(false);
        setSimpleRows(mapped);
      });
    } else if (mode === 'assignments') {
      apiFetch<{ students: any[]; meetings: Meeting[]; entries: AssignmentEntry[] }>(`/api/assignments?${q}`).then(
        (res) => {
          const map: Record<string, AssignmentEntry> = {};
          for (const e of res.entries) {
            map[`${e.student_id}-${e.meeting_number}`] = e;
          }
          assignMapRef.current = map;
          dirtyAssignKeysRef.current.clear();
          setAssignDirty(false);
          setAssignStudents(res.students);
          setAssignMeetings(res.meetings);
          setAssignMap(map);
        }
      );
    } else if (mode === 'critical_thinking') {
      apiFetch<CriticalThinkingEntry[]>(`/api/critical-thinking?${q}`).then(setCritRows);
      apiFetch<any[]>(`/api/students?class_id=${classId}`).then((st) => {
        setAssignStudents(st);
        if (st.length > 0) setCritForm((f) => ({ ...f, student_id: st[0].id }));
      });
    } else if (mode === 'daily_tests') {
      apiFetch<{ students: any[]; entries: DailyTestEntry[]; columnCount: number }>(`/api/daily-tests?${q}`).then(
        (res) => {
          const map: Record<string, DailyTestEntry> = {};
          for (const e of res.entries) {
            map[`${e.student_id}-${e.test_index}`] = e;
          }
          uhMapRef.current = map;
          dirtyUhKeysRef.current.clear();
          setUhDirty(false);
          setUhStudents(res.students);
          setUhColCount(res.columnCount);
          setUhMap(map);
        }
      );
    }

    return () => {
      flushAllModules(capturedCtx);
    };
  }, [mode, classId, subjectId, semesterId, academicYearId, reloadTick]);

  const activeSubject = subjects.find((s) => s.id === subjectId);
  const activeClass = classes.find((c) => c.id === classId);

  const handleSaveSimpleBatch = async () => {
    if (simpleTimerRef.current) {
      clearTimeout(simpleTimerRef.current);
      simpleTimerRef.current = null;
    }
    const endpoint =
      mode === 'initial_assessments'
        ? '/api/initial-assessments'
        : mode === 'midterm'
        ? '/api/midterm'
        : '/api/final-exam';
    const entries = simpleRowsRef.current.map((r) => ({
      student_id: r.student_id,
      class_id: r.class_id,
      score: r.score === '' ? null : Number(r.score),
      diagnostic_note: r.note,
      assessed_at: r.date,
      note: r.note,
      exam_date: r.date,
    }));
    await apiFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        entries,
        subject_id: subjectId,
        semester_id: semesterId,
        academic_year_id: academicYearId,
      }),
    });
    dirtySimpleIdsRef.current.clear();
    setSimpleDirty(false);
    notifySaved('Seluruh nilai & catatan berhasil disimpan ke database dan nilai akhir diperbarui.');
  };

  const handleUpdateAssignCell = async (
    student: { id: number; class_id: number },
    meetingNum: number,
    patch: Partial<AssignmentEntry>
  ) => {
    if (!canEdit) return;
    const key = `${student.id}-${meetingNum}`;
    const current: AssignmentEntry = assignMapRef.current[key] || {
      student_id: student.id,
      class_id: student.class_id,
      subject_id: subjectId,
      semester_id: semesterId,
      academic_year_id: academicYearId,
      meeting_number: meetingNum,
      score: null,
      submission_status: 'Belum Dinilai',
      attendance_status: 'H',
      teacher_note: '',
      graded_at: new Date().toISOString().slice(0, 10),
    };
    const next = { ...current, ...patch };
    assignMapRef.current = { ...assignMapRef.current, [key]: next };
    dirtyAssignKeysRef.current.delete(key);
    setAssignMap(assignMapRef.current);

    try {
      await apiFetch('/api/assignments/cell', {
        method: 'POST',
        body: JSON.stringify(next),
      });
      if (dirtyAssignKeysRef.current.size === 0) setAssignDirty(false);
      notifySaved(`Tersimpan otomatis: Pertemuan ${String(meetingNum).padStart(2, '0')}`);
    } catch (err) {
      dirtyAssignKeysRef.current.add(key);
      setAssignDirty(true);
      notifySaved(`Gagal menyimpan sel: ${(err as Error).message}`);
    }
  };

  const handleBatchSaveAssignments = async () => {
    if (!canEdit) return;
    if (assignTimerRef.current) {
      clearTimeout(assignTimerRef.current);
      assignTimerRef.current = null;
    }
    setSavingBatch(true);
    try {
      const entries: {
        student_id: number;
        class_id: number;
        meeting_number: number;
        score: number | null;
        submission_status: string;
        attendance_status: string;
        teacher_note: string;
        graded_at: string;
      }[] = [];

      for (const st of assignStudents) {
        for (let m = 1; m <= 20; m++) {
          const cell = assignMapRef.current[`${st.id}-${m}`];
          if (!cell) continue;
          entries.push({
            student_id: st.id,
            class_id: st.class_id,
            meeting_number: m,
            score: cell.score ?? null,
            submission_status:
              cell.submission_status || (cell.score !== null && cell.score !== undefined ? 'Tepat Waktu' : 'Belum Dinilai'),
            attendance_status: cell.attendance_status || 'H',
            teacher_note: cell.teacher_note || '',
            graded_at: cell.graded_at || new Date().toISOString().slice(0, 10),
          });
        }
      }

      const res = await apiFetch<{ savedCells: number; updatedStudents: number }>('/api/assignments/batch', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          entries,
        }),
      });
      dirtyAssignKeysRef.current.clear();
      setAssignDirty(false);
      notifySaved(
        `Berhasil menyimpan seluruh spreadsheet (${res.savedCells} sel, ${res.updatedStudents} siswa) secara permanen.`
      );
    } catch (err) {
      notifySaved(`Gagal menyimpan spreadsheet: ${(err as Error).message}`);
    } finally {
      setSavingBatch(false);
    }
  };

  const handleBatchSaveDailyTests = async () => {
    if (!canEdit) return;
    if (uhTimerRef.current) {
      clearTimeout(uhTimerRef.current);
      uhTimerRef.current = null;
    }
    setSavingBatch(true);
    try {
      const entries: {
        student_id: number;
        class_id: number;
        test_index: number;
        test_name: string;
        topic: string;
        score: number | null;
      }[] = [];
      for (const st of uhStudents) {
        for (let idx = 1; idx <= uhColCount; idx++) {
          const cell = uhMapRef.current[`${st.id}-${idx}`];
          if (!cell) continue;
          entries.push({
            student_id: st.id,
            class_id: st.class_id,
            test_index: idx,
            test_name: cell.test_name || `UH ${idx}`,
            topic: cell.topic || `Bab ${Math.ceil(idx / 2)}`,
            score: cell.score ?? null,
          });
        }
      }
      const res = await apiFetch<{ savedCells: number; updatedStudents: number }>('/api/daily-tests/batch', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: subjectId,
          semester_id: semesterId,
          academic_year_id: academicYearId,
          entries,
        }),
      });
      dirtyUhKeysRef.current.clear();
      setUhDirty(false);
      notifySaved(`Berhasil menyimpan tabel Ulangan Harian (${res.savedCells} sel, ${res.updatedStudents} siswa).`);
    } catch (err) {
      notifySaved(`Gagal menyimpan Ulangan Harian: ${(err as Error).message}`);
    } finally {
      setSavingBatch(false);
    }
  };

  const handleDownloadModuleTemplate = () => {
    const subjName = activeSubject?.name || 'Mapel';
    const clsName = activeClass?.name || 'Kelas';
    if (mode === 'initial_assessments' || mode === 'midterm' || mode === 'final_exam') {
      downloadSimpleAssessmentTemplateExcel(mode, simpleRows, subjName, clsName);
    } else if (mode === 'assignments') {
      downloadAssignmentsTemplateExcel(
        assignStudents,
        assignMap,
        sheetMode === 'attendance' ? 'attendance' : 'scores',
        subjName,
        clsName
      );
    } else if (mode === 'critical_thinking') {
      downloadCriticalThinkingTemplateExcel(assignStudents, subjName, clsName);
    } else if (mode === 'daily_tests') {
      downloadDailyTestsTemplateExcel(uhStudents, uhMap, uhColCount, subjName, clsName);
    }
  };

  const handleUploadModuleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const raw = await readSpreadsheetRows(file);
      if (raw.length === 0) {
        notifySaved('Berkas kosong atau format baris tidak terbaca.');
        return;
      }

      if (mode === 'initial_assessments' || mode === 'midterm' || mode === 'final_exam') {
        const endpoint =
          mode === 'initial_assessments'
            ? '/api/initial-assessments'
            : mode === 'midterm'
            ? '/api/midterm'
            : '/api/final-exam';
        const rowByNisn = new Map(simpleRows.map((r) => [r.nisn.trim(), r]));
        const today = new Date().toISOString().slice(0, 10);
        const entries: {
          student_id: number;
          class_id: number;
          score: number | null;
          diagnostic_note: string;
          assessed_at: string;
          note: string;
          exam_date: string;
        }[] = [];

        for (const r of raw) {
          const nisn = pickCell(r, 'NISN', 'nisn');
          const matched = rowByNisn.get(nisn);
          if (!matched) continue;
          const scoreVal = pickNumCell(
            r,
            'Nilai Asesmen Awal',
            'Nilai UTS',
            'Nilai AAS/UAS',
            'Asesmen Awal',
            'UTS',
            'AAS/UAS',
            'AAS',
            'Nilai',
            'score'
          );
          const dateVal = pickCell(r, 'Tanggal', 'date', 'assessed_at', 'exam_date') || matched.date || today;
          const noteVal = pickCell(r, 'Catatan', 'Catatan / Pemetaan', 'note', 'diagnostic_note');
          entries.push({
            student_id: matched.student_id,
            class_id: matched.class_id,
            score: scoreVal === null ? null : Math.max(0, Math.min(100, scoreVal)),
            diagnostic_note: noteVal || matched.note,
            assessed_at: dateVal,
            note: noteVal || matched.note,
            exam_date: dateVal,
          });
        }

        if (entries.length === 0) {
          notifySaved('Tidak ada NISN yang cocok dengan siswa pada kelas terpilih.');
          return;
        }
        await apiFetch(endpoint, {
          method: 'POST',
          body: JSON.stringify({
            entries,
            subject_id: subjectId,
            semester_id: semesterId,
            academic_year_id: academicYearId,
          }),
        });
        notifySaved(`Berhasil mengunggah ${entries.length} nilai siswa dari berkas.`);
        setReloadTick((t) => t + 1);
      } else if (mode === 'assignments') {
        const rows = raw.map((r) => {
          const meetings: Record<string, string | number | null> = {};
          for (let m = 1; m <= 20; m++) {
            const pPad = `P${String(m).padStart(2, '0')}`;
            const pShort = `P${m}`;
            if (sheetMode === 'attendance') {
              const val = pickCell(r, pPad, pShort, String(m));
              if (val !== '') meetings[String(m)] = val;
            } else {
              const rawCell = pickCell(r, pPad, pShort, String(m));
              const numCell = pickNumCell(r, pPad, pShort, String(m));
              if (numCell !== null) meetings[String(m)] = numCell;
              else if (rawCell === '') {
                const keys = Object.keys(r).map((k) => k.trim().toLowerCase());
                if (keys.includes(pPad.toLowerCase()) || keys.includes(pShort.toLowerCase())) {
                  meetings[String(m)] = '';
                }
              }
            }
          }
          return { nisn: pickCell(r, 'NISN', 'nisn'), meetings };
        });
        const res = await apiFetch<{ updatedStudents: number; updatedCells: number; unmatched: string[] }>(
          '/api/assignments/import-bulk',
          {
            method: 'POST',
            body: JSON.stringify({
              subject_id: subjectId,
              semester_id: semesterId,
              academic_year_id: academicYearId,
              mode: sheetMode,
              rows,
            }),
          }
        );
        notifySaved(
          `Unggah selesai (${sheetMode === 'attendance' ? 'Kehadiran' : 'Tugas P01–P20'}): ${res.updatedCells} sel untuk ${res.updatedStudents} siswa diperbarui.`
        );
        setReloadTick((t) => t + 1);
      } else if (mode === 'critical_thinking') {
        const rows = raw.map((r) => ({
          nisn: pickCell(r, 'NISN', 'nisn'),
          activity_title: pickCell(r, 'Judul Aktivitas', 'activity_title') || 'Diskusi Penalaran Kritis',
          teacher_question: pickCell(r, 'Pertanyaan Guru', 'teacher_question') || 'Pertanyaan Pemantik Guru',
          student_answer: pickCell(r, 'Jawaban Siswa', 'student_answer'),
          accuracy_score: pickNumCell(r, 'Ketepatan (0-100)', 'Ketepatan Jawaban', 'Ketepatan', 'accuracy_score') ?? undefined,
          analysis_score: pickNumCell(r, 'Analisis (0-100)', 'Menganalisis', 'Analisis', 'analysis_score') ?? undefined,
          reasoning_score: pickNumCell(r, 'Alasan (0-100)', 'Memberi Alasan', 'Alasan', 'reasoning_score') ?? undefined,
          expression_score: pickNumCell(r, 'Pendapat (0-100)', 'Menyampaikan Pendapat', 'Pendapat', 'expression_score') ?? undefined,
          conclusion_score: pickNumCell(r, 'Simpulan (0-100)', 'Menyimpulkan', 'Simpulan', 'conclusion_score') ?? undefined,
          assessed_at: pickCell(r, 'Tanggal', 'assessed_at') || new Date().toISOString().slice(0, 10),
        }));
        const res = await apiFetch<{ inserted: number; unmatched: string[] }>('/api/critical-thinking/import-bulk', {
          method: 'POST',
          body: JSON.stringify({
            subject_id: subjectId,
            semester_id: semesterId,
            academic_year_id: academicYearId,
            rows,
          }),
        });
        notifySaved(`Berhasil mengunggah ${res.inserted} aktivitas penalaran kritis (${res.unmatched.length} NISN tidak cocok).`);
        setReloadTick((t) => t + 1);
      } else if (mode === 'daily_tests') {
        const rows = raw.map((r) => {
          const tests: Record<string, string | number | null> = {};
          for (const key of Object.keys(r)) {
            const match = key.trim().match(/^(?:uh|ulangan\s*harian)?\s*(\d+)$/i);
            if (!match) continue;
            const idx = match[1];
            const num = pickNumCell(r, key);
            if (num !== null) tests[idx] = num;
            else if (String(r[key] ?? '').trim() === '') tests[idx] = '';
          }
          return { nisn: pickCell(r, 'NISN', 'nisn'), tests };
        });
        const res = await apiFetch<{ updatedStudents: number; updatedCells: number; unmatched: string[] }>(
          '/api/daily-tests/import-bulk',
          {
            method: 'POST',
            body: JSON.stringify({
              subject_id: subjectId,
              semester_id: semesterId,
              academic_year_id: academicYearId,
              rows,
            }),
          }
        );
        notifySaved(`Berhasil mengunggah ${res.updatedCells} nilai UH untuk ${res.updatedStudents} siswa.`);
        setReloadTick((t) => t + 1);
      }
    } catch (err) {
      notifySaved(`Gagal mengunggah berkas: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const exportAttendanceSpreadsheetExcel = () => {
    const rows = assignStudents.map((st, idx) => {
      const row: Record<string, unknown> = {
        No: idx + 1,
        NISN: st.nisn,
        'Nama Siswa': st.full_name,
        Kelas: st.class_name,
      };
      let h = 0, s = 0, i = 0, a = 0;
      for (let m = 1; m <= 20; m++) {
        const stt = assignMap[`${st.id}-${m}`]?.attendance_status || 'H';
        row[`P${String(m).padStart(2, '0')}`] = stt;
        if (stt === 'H') h++;
        else if (stt === 'S') s++;
        else if (stt === 'I') i++;
        else a++;
      }
      row['Hadir'] = h;
      row['Sakit'] = s;
      row['Izin'] = i;
      row['Alpa'] = a;
      row['% Hadir'] = `${((h / 20) * 100).toFixed(0)}%`;
      return row;
    });
    downloadExcelSheet(
      `Rekap_Kehadiran_20_Pertemuan_${activeClass?.name || 'Kelas'}_${activeSubject?.name || 'Mapel'}.xlsx`,
      'Kehadiran',
      rows
    );
  };

  const exportAttendanceSpreadsheetPDF = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('SMP NEGERI 1 KOTA SORONG · REKAPITULASI KEHADIRAN INTERAKTIF (20 PERTEMUAN)', 14, 14);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Mata Pelajaran: ${activeSubject?.name || ''} · Kelas: ${activeClass?.name || ''} · Tahun Pelajaran 2026/2027`,
      14,
      20
    );

    const headCols = [
      'No',
      'Nama Siswa',
      ...Array.from({ length: 20 }, (_, i) => `P${i + 1}`),
      'H',
      'S',
      'I',
      'A',
      '%',
    ];

    const bodyRows = assignStudents.map((st, idx) => {
      let h = 0, s = 0, i = 0, a = 0;
      const pCols = Array.from({ length: 20 }, (_, mIdx) => {
        const stt = assignMap[`${st.id}-${mIdx + 1}`]?.attendance_status || 'H';
        if (stt === 'H') h++;
        else if (stt === 'S') s++;
        else if (stt === 'I') i++;
        else a++;
        return stt;
      });
      return [idx + 1, st.full_name, ...pCols, h, s, i, a, `${((h / 20) * 100).toFixed(0)}%`];
    });

    autoTable(doc, {
      startY: 25,
      head: [headCols],
      body: bodyRows,
      styles: { fontSize: 6.8, cellPadding: 1.2, halign: 'center' },
      columnStyles: { 1: { halign: 'left', cellWidth: 36 } },
      headStyles: { fillColor: [13, 148, 136] },
    });

    doc.save(`Kehadiran_${activeClass?.name || 'Kelas'}_${activeSubject?.name || 'Mapel'}.pdf`);
  };

  return (
    <div className="space-y-5">
      {/* Shared Filter Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {mode === 'initial_assessments' && 'Modul 1 · Asesmen Awal (Diagnostik 0–100)'}
            {mode === 'assignments' && 'Modul 2 · Spreadsheet Tugas 20 Pertemuan & Kehadiran Interaktif'}
            {mode === 'critical_thinking' && 'Modul 3 · Penilaian Penalaran Kritis (Rubrik 5 Indikator)'}
            {mode === 'daily_tests' && 'Modul 4 · Ulangan Harian (Kolom Dinamis 10+)'}
            {mode === 'midterm' && 'Modul 5 · Ujian Tengah Semester (UTS)'}
            {mode === 'final_exam' && 'Modul 6 · Asesmen Akhir Semester (AAS / UAS 2026)'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Komponen kosong tidak dianggap nol · Seluruh perubahan langsung memperbarui Nilai Akhir otomatis
          </p>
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

      {!(mode === 'assignments' && sheetMode === 'objectives') && (
        <FileTransferBar
          title={
            mode === 'initial_assessments'
              ? 'Template & Upload Berkas Asesmen Awal'
              : mode === 'assignments'
              ? `Template & Upload Berkas ${sheetMode === 'attendance' ? 'Kehadiran 20 Pertemuan' : 'Tugas 20 Pertemuan'}`
              : mode === 'critical_thinking'
              ? 'Template & Upload Berkas Penalaran Kritis'
              : mode === 'daily_tests'
              ? 'Template & Upload Berkas Ulangan Harian'
              : mode === 'midterm'
              ? 'Template & Upload Berkas Nilai UTS'
              : 'Template & Upload Berkas Nilai AAS / UAS'
          }
          formatHint={
            mode === 'initial_assessments'
              ? 'Kolom: NISN, Nama Siswa, Kelas, Nilai Asesmen Awal (0–100), Tanggal, Catatan'
              : mode === 'assignments'
              ? sheetMode === 'attendance'
                ? 'Kolom: NISN, Nama Siswa, Kelas, P01 s.d. P20 berisi huruf H / S / I / A'
                : 'Kolom: NISN, Nama Siswa, Kelas, P01 s.d. P20 berisi skor 0–100 (kosong jika belum dinilai)'
              : mode === 'critical_thinking'
              ? 'Kolom: NISN, Nama Siswa, Judul Aktivitas, Pertanyaan Guru, Jawaban Siswa, Ketepatan, Analisis, Alasan, Pendapat, Simpulan, Tanggal'
              : mode === 'daily_tests'
              ? 'Kolom: NISN, Nama Siswa, Kelas, UH 1 s.d. UH 10+ (skor 0–100)'
              : mode === 'midterm'
              ? 'Kolom: NISN, Nama Siswa, Kelas, Nilai UTS (0–100), Tanggal, Catatan'
              : 'Kolom: NISN, Nama Siswa, Kelas, Nilai AAS/UAS (0–100), Tanggal, Catatan'
          }
          onDownloadTemplate={handleDownloadModuleTemplate}
          onUploadFile={handleUploadModuleFile}
          canUpload={canEdit}
          uploading={uploading}
          sampleRows={
            mode === 'initial_assessments'
              ? SAMPLE_EXAMPLES.initial_assessments
              : mode === 'assignments'
              ? sheetMode === 'attendance'
                ? SAMPLE_EXAMPLES.assignments_attendance
                : SAMPLE_EXAMPLES.assignments_scores
              : mode === 'critical_thinking'
              ? SAMPLE_EXAMPLES.critical_thinking
              : mode === 'daily_tests'
              ? SAMPLE_EXAMPLES.daily_tests
              : mode === 'midterm'
              ? SAMPLE_EXAMPLES.midterm
              : SAMPLE_EXAMPLES.final_exam
          }
          readOnlyNotice={
            mode === 'assignments' && user.role === 'wali_kelas' && sheetMode === 'scores'
              ? 'Wali Kelas hanya dapat mengisi kehadiran (H/S/I/A). Nilai tugas mata pelajaran hanya dapat diubah oleh Guru Mata Pelajaran pengampu.'
              : subjectLockNotice
          }
        />
      )}

      {savedBanner && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {savedBanner}
        </div>
      )}

      {/* ==================== ASESMEN AWAL / UTS / AAS ==================== */}
      {(mode === 'initial_assessments' || mode === 'midterm' || mode === 'final_exam') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
            <span className="text-xs text-slate-600">
              Kelas <span className="font-semibold text-slate-900">{activeClass?.name}</span> · Mapel{' '}
              <span className="font-semibold text-slate-900">{activeSubject?.name}</span> · {simpleRows.length} Siswa
              {simpleDirty && (
                <span className="ml-2 text-amber-700 font-semibold">• Ada perubahan belum disimpan</span>
              )}
            </span>
            {canEdit && (
              <button
                onClick={handleSaveSimpleBatch}
                className="px-4 py-2 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Semua Nilai
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-3 px-4 text-left font-semibold">No</th>
                  <th className="py-3 px-4 text-left font-semibold">NISN</th>
                  <th className="py-3 px-4 text-left font-semibold">Nama Siswa</th>
                  <th className="py-3 px-4 text-left font-semibold w-32">Nilai (0–100)</th>
                  <th className="py-3 px-4 text-left font-semibold w-36">Tanggal</th>
                  <th className="py-3 px-4 text-left font-semibold">Catatan / Pemetaan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {simpleRows.map((row, idx) => (
                  <tr key={row.student_id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-4 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-4 font-mono text-slate-600">{row.nisn}</td>
                    <td className="py-2 px-4 font-semibold text-slate-900">{row.student_name}</td>
                    <td className="py-2 px-4">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        disabled={!canEdit}
                        value={row.score}
                        placeholder="Kosong"
                        onChange={(e) => {
                          const next = [...simpleRowsRef.current];
                          next[idx] = { ...next[idx], score: e.target.value };
                          simpleRowsRef.current = next;
                          setSimpleRows(next);
                          dirtySimpleIdsRef.current.add(row.student_id);
                          setSimpleDirty(true);
                          scheduleSimpleAutoSave();
                        }}
                        onBlur={() => {
                          if (dirtySimpleIdsRef.current.has(row.student_id)) {
                            flushSimpleDirty();
                          }
                        }}
                        className="w-24 px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-500/30 disabled:bg-slate-50 disabled:text-slate-500"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="date"
                        disabled={!canEdit}
                        value={row.date}
                        onChange={(e) => {
                          const next = [...simpleRowsRef.current];
                          next[idx] = { ...next[idx], date: e.target.value };
                          simpleRowsRef.current = next;
                          setSimpleRows(next);
                          dirtySimpleIdsRef.current.add(row.student_id);
                          setSimpleDirty(true);
                          scheduleSimpleAutoSave();
                        }}
                        onBlur={() => {
                          if (dirtySimpleIdsRef.current.has(row.student_id)) {
                            flushSimpleDirty();
                          }
                        }}
                        className="px-2 py-1.5 text-xs border border-slate-300 rounded-md font-mono disabled:bg-slate-50 disabled:text-slate-500"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={row.note}
                        placeholder="Tambahkan catatan pembelajaran..."
                        onChange={(e) => {
                          const next = [...simpleRowsRef.current];
                          next[idx] = { ...next[idx], note: e.target.value };
                          simpleRowsRef.current = next;
                          setSimpleRows(next);
                          dirtySimpleIdsRef.current.add(row.student_id);
                          setSimpleDirty(true);
                          scheduleSimpleAutoSave();
                        }}
                        onBlur={() => {
                          if (dirtySimpleIdsRef.current.has(row.student_id)) {
                            flushSimpleDirty();
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md disabled:bg-slate-50 disabled:text-slate-500"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TUGAS 20 PERTEMUAN & SPREADSHEET KEHADIRAN INTERAKTIF ==================== */}
      {mode === 'assignments' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                onClick={async () => {
                  await flushAssignDirty();
                  setSheetMode('scores');
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  sheetMode === 'scores' ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Spreadsheet Nilai Tugas (P01–P20)
              </button>
              <button
                onClick={async () => {
                  await flushAssignDirty();
                  setSheetMode('attendance');
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  sheetMode === 'attendance'
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Spreadsheet Kehadiran Interaktif (H / S / I / A)
              </button>
              <button
                onClick={async () => {
                  await flushAssignDirty();
                  setSheetMode('objectives');
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  sheetMode === 'objectives'
                    ? 'bg-[#17325C] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tujuan Pembelajaran (20 Pertemuan)
              </button>
            </div>

            {sheetMode !== 'objectives' && (
              <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={handleBatchSaveAssignments}
                    className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingBatch
                      ? 'Menyimpan...'
                      : sheetMode === 'attendance'
                      ? 'Simpan Semua Kehadiran'
                      : 'Simpan Semua Nilai Tugas'}
                  </button>
                )}
                <button
                  onClick={exportAttendanceSpreadsheetExcel}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh Excel Kehadiran
                </button>
                <button
                  onClick={exportAttendanceSpreadsheetPDF}
                  className="px-3 py-1.5 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Unduh PDF Kehadiran
                </button>
              </div>
            )}
          </div>

          {sheetMode === 'objectives' ? (
            <LearningObjectivesView
              user={user}
              classes={classes}
              subjects={subjects}
              subjectId={subjectId}
              classId={classId}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onSelectSubject={onSelectSubject}
              onSelectClass={onSelectClass}
              embedded
              onSavedMeetings={() => setReloadTick((t) => t + 1)}
            />
          ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <span>
                {sheetMode === 'scores'
                  ? 'Isi nilai langsung pada sel (0–100). Kosongkan bila belum dinilai — lalu klik Simpan Semua Nilai Tugas agar tersimpan permanen.'
                  : 'Klik sel pertemuan untuk mengganti status kehadiran: H (Hadir), S (Sakit), I (Izin), A (Alpa).'}
              </span>
              <span className={`font-mono font-semibold ${assignDirty ? 'text-amber-700' : 'text-emerald-700'}`}>
                {assignDirty ? 'Perubahan belum disimpan · Klik Simpan' : 'Auto-Save + Simpan Batch Aktif'}
              </span>
            </div>

            <div className="overflow-x-auto melverse-scroll">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-700">
                    <th className="py-2.5 px-3 text-left font-semibold sticky left-0 bg-slate-100 z-10 border-r border-slate-200 min-w-[190px]">
                      Nama Siswa
                    </th>
                    {Array.from({ length: 20 }, (_, i) => {
                      const m = i + 1;
                      const meta = assignMeetings.find((mt) => mt.meeting_number === m);
                      return (
                        <th
                          key={m}
                          title={`${meta?.topic || `Pertemuan ${m}`}${meta?.learning_objective ? ` — TP: ${meta.learning_objective}` : ''}`}
                          className="py-2 px-1.5 text-center font-mono font-semibold border-r border-slate-200 min-w-[62px]"
                        >
                          <div>P{String(m).padStart(2, '0')}</div>
                          <div className="text-[9px] font-sans font-normal text-slate-400 truncate max-w-[58px]">
                            {meta?.meeting_date ? meta.meeting_date.slice(5) : ''}
                          </div>
                        </th>
                      );
                    })}
                    <th className="py-2.5 px-3 text-right font-semibold bg-slate-100 min-w-[88px]">
                      {sheetMode === 'scores' ? 'Rata-rata' : '% Hadir'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assignStudents.map((st) => {
                    const scores: number[] = [];
                    let hadCount = 0;
                    for (let m = 1; m <= 20; m++) {
                      const e = assignMap[`${st.id}-${m}`];
                      if (e && e.score !== null && e.score !== undefined) scores.push(Number(e.score));
                      if (!e || e.attendance_status === 'H') hadCount++;
                    }
                    const avg = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
                    const attPct = ((hadCount / 20) * 100).toFixed(0);

                    return (
                      <tr key={st.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-medium text-slate-900 sticky left-0 bg-white z-10 border-r border-slate-200">
                          <div className="truncate max-w-[180px]">{st.full_name}</div>
                          <div className="text-[10px] font-mono text-slate-400">{st.nisn}</div>
                        </td>
                        {Array.from({ length: 20 }, (_, i) => {
                          const m = i + 1;
                          const cell = assignMap[`${st.id}-${m}`];
                          if (sheetMode === 'scores') {
                            return (
                              <td
                                key={m}
                                className={`p-1 border-r border-slate-100 text-center ${
                                  selectedCell?.studentId === st.id && selectedCell?.meeting === m
                                    ? 'bg-teal-50'
                                    : ''
                                }`}
                              >
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  disabled={!canEdit}
                                  value={cell?.score ?? ''}
                                  placeholder="—"
                                  onFocus={() => setSelectedCell({ studentId: st.id, meeting: m })}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const key = `${st.id}-${m}`;
                                    const val = raw === '' ? null : Number(raw);
                                    const base: AssignmentEntry = assignMapRef.current[key] || {
                                      student_id: st.id,
                                      class_id: st.class_id,
                                      subject_id: subjectId,
                                      semester_id: semesterId,
                                      academic_year_id: academicYearId,
                                      meeting_number: m,
                                      score: null,
                                      submission_status: val !== null ? 'Tepat Waktu' : 'Belum Dinilai',
                                      attendance_status: 'H',
                                      teacher_note: '',
                                      graded_at: new Date().toISOString().slice(0, 10),
                                    };
                                    const updated: AssignmentEntry = {
                                      ...base,
                                      score: val,
                                      submission_status: val !== null ? 'Tepat Waktu' : 'Belum Dinilai',
                                    };
                                    assignMapRef.current = { ...assignMapRef.current, [key]: updated };
                                    dirtyAssignKeysRef.current.add(key);
                                    setAssignDirty(true);
                                    setAssignMap(assignMapRef.current);
                                    scheduleAssignAutoSave();
                                  }}
                                  onBlur={(e) => {
                                    const key = `${st.id}-${m}`;
                                    if (!dirtyAssignKeysRef.current.has(key) && e.target.value === '') return;
                                    const val = e.target.value === '' ? null : Number(e.target.value);
                                    handleUpdateAssignCell(st, m, {
                                      score: val,
                                      submission_status: val !== null ? 'Tepat Waktu' : 'Belum Dinilai',
                                    });
                                  }}
                                  className="w-12 text-center py-1 font-mono text-xs border border-transparent hover:border-slate-300 focus:border-teal-600 focus:bg-white rounded focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                                />
                              </td>
                            );
                          } else {
                            const att: AttendanceStatus = cell?.attendance_status || 'H';
                            const colorCls =
                              att === 'H'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : att === 'S'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : att === 'I'
                                ? 'bg-blue-50 text-blue-800 border-blue-200'
                                : 'bg-red-50 text-red-800 border-red-200';
                            return (
                              <td key={m} className="p-1 border-r border-slate-100 text-center">
                                <select
                                  disabled={!canEdit}
                                  value={att}
                                  onChange={(e) =>
                                    handleUpdateAssignCell(st, m, {
                                      attendance_status: e.target.value as AttendanceStatus,
                                    })
                                  }
                                  className={`w-11 py-1 text-center font-mono text-[11px] font-bold rounded border cursor-pointer ${colorCls}`}
                                >
                                  <option value="H">H</option>
                                  <option value="S">S</option>
                                  <option value="I">I</option>
                                  <option value="A">A</option>
                                </select>
                              </td>
                            );
                          }
                        })}
                        <td className="py-2 px-3 text-right font-mono font-bold text-[#0F294A] bg-slate-50/70 tabular-nums">
                          {sheetMode === 'scores' ? formatScore(avg) : `${attPct}%`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Selected Cell Inspector for Status Pengumpulan & Catatan Guru */}
            {selectedCell && sheetMode === 'scores' && (
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-4 text-xs">
                <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-teal-700" />
                  Detail Pertemuan {String(selectedCell.meeting).padStart(2, '0')} ·{' '}
                  {assignStudents.find((s) => s.id === selectedCell.studentId)?.full_name}
                </div>
                <select
                  disabled={!canEdit}
                  value={
                    assignMap[`${selectedCell.studentId}-${selectedCell.meeting}`]?.submission_status || 'Tepat Waktu'
                  }
                  onChange={(e) => {
                    const st = assignStudents.find((s) => s.id === selectedCell.studentId);
                    if (st) {
                      handleUpdateAssignCell(st, selectedCell.meeting, {
                        submission_status: e.target.value as SubmissionStatus,
                      });
                    }
                  }}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                >
                  <option value="Tepat Waktu">Tepat Waktu</option>
                  <option value="Terlambat">Terlambat</option>
                  <option value="Belum Mengumpulkan">Belum Mengumpulkan</option>
                  <option value="Izin">Izin</option>
                  <option value="Belum Dinilai">Belum Dinilai</option>
                </select>
                <input
                  type="text"
                  disabled={!canEdit}
                  placeholder="Catatan guru untuk tugas ini..."
                  value={assignMap[`${selectedCell.studentId}-${selectedCell.meeting}`]?.teacher_note || ''}
                  onChange={(e) => {
                    const st = assignStudents.find((s) => s.id === selectedCell.studentId);
                    if (!st) return;
                    const key = `${selectedCell.studentId}-${selectedCell.meeting}`;
                    const val = e.target.value;
                    const base: AssignmentEntry = assignMapRef.current[key] || {
                      student_id: st.id,
                      class_id: st.class_id,
                      subject_id: subjectId,
                      semester_id: semesterId,
                      academic_year_id: academicYearId,
                      meeting_number: selectedCell.meeting,
                      score: null,
                      submission_status: 'Belum Dinilai',
                      attendance_status: 'H',
                      teacher_note: '',
                      graded_at: new Date().toISOString().slice(0, 10),
                    };
                    const updated: AssignmentEntry = { ...base, teacher_note: val };
                    assignMapRef.current = { ...assignMapRef.current, [key]: updated };
                    dirtyAssignKeysRef.current.add(key);
                    setAssignDirty(true);
                    setAssignMap(assignMapRef.current);
                    scheduleAssignAutoSave();
                  }}
                  onBlur={(e) => {
                    const st = assignStudents.find((s) => s.id === selectedCell.studentId);
                    if (st && canEdit) {
                      handleUpdateAssignCell(st, selectedCell.meeting, { teacher_note: e.target.value });
                    }
                  }}
                  className="flex-1 min-w-[220px] px-3 py-1.5 border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                />
                {canEdit && (
                  <button
                    type="button"
                    disabled={savingBatch}
                    onClick={handleBatchSaveAssignments}
                    className="px-3 py-1.5 rounded-md bg-teal-600 hover:bg-teal-700 text-white font-semibold flex items-center gap-1"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Simpan
                  </button>
                )}
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {/* ==================== PENALARAN KRITIS ==================== */}
      {mode === 'critical_thinking' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {canEdit && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/critical-thinking', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...critForm,
                    class_id: classId,
                    subject_id: subjectId,
                    semester_id: semesterId,
                    academic_year_id: academicYearId,
                  }),
                });
                const refreshed = await apiFetch<CriticalThinkingEntry[]>(
                  `/api/critical-thinking?class_id=${classId}&subject_id=${subjectId}&semester_id=${semesterId}&academic_year_id=${academicYearId}`
                );
                setCritRows(refreshed);
                setCritForm((f) => ({ ...f, teacher_question: '', student_answer: '' }));
                notifySaved('Penilaian penalaran kritis berhasil ditambahkan dan dirata-ratakan.');
              }}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 text-xs h-fit"
            >
              <h3 className="text-sm font-bold text-slate-900">Input Aktivitas Penalaran Kritis</h3>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pilih Siswa</label>
                <select
                  value={critForm.student_id}
                  onChange={(e) => setCritForm({ ...critForm, student_id: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {assignStudents.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} ({s.nisn})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Judul Aktivitas</label>
                <input
                  required
                  value={critForm.activity_title}
                  onChange={(e) => setCritForm({ ...critForm, activity_title: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pertanyaan Guru</label>
                <textarea
                  rows={2}
                  required
                  value={critForm.teacher_question}
                  onChange={(e) => setCritForm({ ...critForm, teacher_question: e.target.value })}
                  placeholder="Tuliskan pertanyaan pemantik penalaran kritis..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ringkasan Jawaban Siswa</label>
                <textarea
                  rows={2}
                  value={critForm.student_answer}
                  onChange={(e) => setCritForm({ ...critForm, student_answer: e.target.value })}
                  placeholder="Catatan argumen & simpulan siswa..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                {[
                  { key: 'accuracy_score', label: 'Ketepatan Jawaban' },
                  { key: 'analysis_score', label: 'Menganalisis' },
                  { key: 'reasoning_score', label: 'Memberi Alasan' },
                  { key: 'expression_score', label: 'Menyampaikan Pendapat' },
                  { key: 'conclusion_score', label: 'Menyimpulkan' },
                ].map((ind) => (
                  <div key={ind.key}>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{ind.label}</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={(critForm as Record<string, any>)[ind.key]}
                      onChange={(e) => setCritForm({ ...critForm, [ind.key]: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                ))}
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
              >
                Simpan Penilaian Penalaran Kritis
              </button>
            </form>
          )}

          <div className={`${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Riwayat Aktivitas Penalaran Kritis</h3>
                <p className="text-[11px] text-slate-500">
                  Rubrik: 90–100 Sangat Berkembang · 80–89 Berkembang Sesuai Harapan · 70–79 Mulai Berkembang · 0–69 Memerlukan Bimbingan
                </p>
              </div>
            </div>
            <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {critRows.map((c) => (
                <div key={c.id} className="p-4 hover:bg-slate-50 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-slate-900">{c.student_name}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">{c.activity_title}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-[11px] text-slate-500">{c.assessed_at}</span>
                    </div>
                    <p className="text-xs text-slate-700">
                      <span className="font-semibold">Tanya:</span> {c.teacher_question}
                    </p>
                    {c.student_answer && (
                      <p className="text-xs text-slate-600">
                        <span className="font-semibold">Jawab:</span> {c.student_answer}
                      </p>
                    )}
                    <div className="text-[11px] font-mono text-slate-500 pt-1">
                      Ketepatan {c.accuracy_score} · Analisis {c.analysis_score} · Alasan {c.reasoning_score} · Pendapat{' '}
                      {c.expression_score} · Simpulan {c.conclusion_score}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-lg font-bold font-mono text-amber-700">{c.average_score.toFixed(2)}</div>
                    <div className="text-[11px] font-medium text-slate-700">{c.category_label}</div>
                    {canEdit && c.id && (
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/critical-thinking/${c.id}`, { method: 'DELETE' });
                          setCritRows((prev) => prev.filter((x) => x.id !== c.id));
                        }}
                        className="mt-1.5 text-[11px] text-red-600 hover:underline inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Hapus
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== ULANGAN HARIAN (10+ DYNAMIC COLUMNS) ==================== */}
      {mode === 'daily_tests' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 bg-slate-50">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Tabel Ulangan Harian ({uhColCount} Kolom)
                {uhDirty && <span className="ml-2 text-xs text-amber-700 font-semibold">• Ada perubahan belum disimpan</span>}
              </h3>
              <p className="text-xs text-slate-500">
                Ubah angka langsung pada sel untuk menyimpan otomatis · Gunakan tombol Simpan Semua UH untuk menyimpan permanen seluruh tabel
              </p>
            </div>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingBatch}
                  onClick={handleBatchSaveDailyTests}
                  className="px-3.5 py-2 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingBatch ? 'Menyimpan...' : 'Simpan Semua Ulangan Harian'}
                </button>
                <button
                  type="button"
                  onClick={() => setUhColCount((c) => c + 1)}
                  className="px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Kolom UH {uhColCount + 1}
                </button>
              </div>
            )}
          </div>
          <div className="overflow-x-auto melverse-scroll">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-700">
                  <th className="py-2.5 px-3 text-left font-semibold sticky left-0 bg-slate-100 z-10 border-r border-slate-200 min-w-[190px]">
                    Nama Siswa
                  </th>
                  {Array.from({ length: uhColCount }, (_, i) => (
                    <th key={i + 1} className="py-2.5 px-2 text-center font-mono font-semibold border-r border-slate-200 min-w-[72px]">
                      UH {i + 1}
                    </th>
                  ))}
                  <th className="py-2.5 px-3 text-right font-semibold min-w-[88px]">Rata-rata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {uhStudents.map((st) => {
                  const vals: number[] = [];
                  for (let idx = 1; idx <= uhColCount; idx++) {
                    const e = uhMap[`${st.id}-${idx}`];
                    if (e && e.score !== null && e.score !== undefined) vals.push(Number(e.score));
                  }
                  const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
                  return (
                    <tr key={st.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-medium text-slate-900 sticky left-0 bg-white z-10 border-r border-slate-200">
                        <div>{st.full_name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{st.nisn}</div>
                      </td>
                      {Array.from({ length: uhColCount }, (_, i) => {
                        const idx = i + 1;
                        const entry = uhMap[`${st.id}-${idx}`];
                        return (
                          <td key={idx} className="p-1 border-r border-slate-100 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={!canEdit}
                              value={entry?.score ?? ''}
                              placeholder="—"
                              onChange={(e) => {
                                const key = `${st.id}-${idx}`;
                                const raw = e.target.value;
                                const base: DailyTestEntry = uhMapRef.current[key] || {
                                  student_id: st.id,
                                  class_id: st.class_id,
                                  subject_id: subjectId,
                                  semester_id: semesterId,
                                  academic_year_id: academicYearId,
                                  test_index: idx,
                                  test_name: `UH ${idx}`,
                                  topic: `Bab ${Math.ceil(idx / 2)}`,
                                  test_date: new Date().toISOString().slice(0, 10),
                                  score: null,
                                  note: '',
                                };
                                const updated: DailyTestEntry = {
                                  ...base,
                                  score: raw === '' ? null : Number(raw),
                                };
                                uhMapRef.current = { ...uhMapRef.current, [key]: updated };
                                dirtyUhKeysRef.current.add(key);
                                setUhDirty(true);
                                setUhMap(uhMapRef.current);
                                scheduleUhAutoSave();
                              }}
                              onBlur={async (e) => {
                                if (!canEdit) return;
                                const key = `${st.id}-${idx}`;
                                if (!dirtyUhKeysRef.current.has(key) && e.target.value === '') return;
                                const val = e.target.value === '' ? null : Number(e.target.value);
                                const existing = uhMapRef.current[key];
                                dirtyUhKeysRef.current.delete(key);
                                try {
                                  await apiFetch('/api/daily-tests/cell', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      student_id: st.id,
                                      class_id: st.class_id,
                                      subject_id: subjectId,
                                      semester_id: semesterId,
                                      academic_year_id: academicYearId,
                                      test_index: idx,
                                      test_name: existing?.test_name || `UH ${idx}`,
                                      topic: existing?.topic || `Bab ${Math.ceil(idx / 2)}`,
                                      score: val,
                                    }),
                                  });
                                  if (dirtyUhKeysRef.current.size === 0) setUhDirty(false);
                                  notifySaved(`Tersimpan otomatis: UH ${idx}`);
                                } catch (err) {
                                  dirtyUhKeysRef.current.add(key);
                                  setUhDirty(true);
                                  notifySaved(`Gagal menyimpan UH ${idx}: ${(err as Error).message}`);
                                }
                              }}
                              className="w-14 text-center py-1 font-mono text-xs border border-transparent hover:border-slate-300 focus:border-blue-600 rounded focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                            />
                          </td>
                        );
                      })}
                      <td className="py-2 px-3 text-right font-mono font-bold text-blue-700 tabular-nums">
                        {formatScore(avg)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
