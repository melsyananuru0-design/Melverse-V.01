import React, { useEffect, useRef, useState } from 'react';
import { X, Printer, MessageCircle, Save } from 'lucide-react';
import { apiFetch, formatScore, registerAutoSaveFlusher } from '../utils/api';
import { GraduateProfileRadarChart, LineProgressionChart } from './Charts';
import {
  DEEP_LEARNING_PRINCIPLES,
  GRADUATE_PROFILE_DIMENSIONS,
  LEARNING_EXPERIENCES,
} from '../utils/deepLearningMeta';
import { canEditSubject } from '../utils/permissions';
import type {
  AssignmentEntry,
  AuthUser,
  CriticalThinkingEntry,
  DailyTestEntry,
  DeepLearningAssessmentRow,
  DeepLearningObservation,
  FinalGradeRow,
} from '../types/melverse';

interface StudentProfileData {
  student: {
    id: number;
    nisn: string;
    full_name: string;
    gender: 'L' | 'P';
    class_name: string;
    homeroom_teacher_name: string;
    parent_name: string;
    parent_whatsapp: string;
    address: string;
  };
  finalGrade: (FinalGradeRow & { subject_teacher_name?: string }) | null;
  assignments: AssignmentEntry[];
  criticalThinking: CriticalThinkingEntry[];
  dailyTests: DailyTestEntry[];
  allSubjectGrades: FinalGradeRow[];
  deepLearning?: DeepLearningAssessmentRow | null;
  deepLearningObservations?: DeepLearningObservation[];
}

export function StudentProfileModal({
  user,
  studentId,
  subjectId,
  semesterId,
  academicYearId,
  onClose,
  onSaved,
}: {
  user: AuthUser;
  studentId: number;
  subjectId: number;
  semesterId: number;
  academicYearId: number;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const canEditNote = canEditSubject(user, subjectId);
  const [data, setData] = useState<StudentProfileData | null>(null);
  const [note, setNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [waFeedback, setWaFeedback] = useState('');

  const noteRef = useRef('');
  const noteDirtyRef = useRef(false);
  const noteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dataRef = useRef<StudentProfileData | null>(null);
  const ctxRef = useRef({ studentId, subjectId, semesterId, academicYearId, canEditNote });
  ctxRef.current = { studentId, subjectId, semesterId, academicYearId, canEditNote };

  const flushNote = async (force = false) => {
    if (noteTimerRef.current) {
      clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    const ctx = ctxRef.current;
    if (!ctx.canEditNote || !dataRef.current) return;
    if (!force && !noteDirtyRef.current) return;

    noteDirtyRef.current = false;
    setSavingNote(true);
    try {
      await apiFetch('/api/recapitulation/inline', {
        method: 'PATCH',
        body: JSON.stringify({
          student_id: ctx.studentId,
          class_id: dataRef.current.finalGrade?.class_id || 1,
          subject_id: ctx.subjectId,
          semester_id: ctx.semesterId,
          academic_year_id: ctx.academicYearId,
          field: 'teacher_note',
          value: noteRef.current,
        }),
      });
      onSaved?.();
      setWaFeedback('Catatan perkembangan guru tersimpan otomatis.');
    } catch {
      noteDirtyRef.current = true;
    } finally {
      setSavingNote(false);
    }
  };

  useEffect(() => {
    return registerAutoSaveFlusher(() => flushNote());
  }, []);

  useEffect(() => {
    apiFetch<StudentProfileData>(
      `/api/students/${studentId}/profile?subject_id=${subjectId}&semester_id=${semesterId}&academic_year_id=${academicYearId}`
    ).then((res) => {
      setData(res);
      dataRef.current = res;
      const loadedNote = res.finalGrade?.teacher_note || '';
      setNote(loadedNote);
      noteRef.current = loadedNote;
      noteDirtyRef.current = false;
    });
    return () => {
      void flushNote();
    };
  }, [studentId, subjectId, semesterId, academicYearId]);

  const handleSaveNote = async () => {
    await flushNote(true);
  };

  const handleSendParentWa = async () => {
    if (!data || !data.finalGrade) return;
    const fg = data.finalGrade;
    const msg = [
      `Yth. ${data.student.parent_name || 'Bapak/Ibu Wali Murid'},`,
      `Laporan Akademik Individual — SMP NEGERI 1 KOTA SORONG (TP 2026/2027)`,
      `Nama Siswa: ${data.student.full_name} (${data.student.class_name})`,
      `Mata Pelajaran: ${fg.subject_name}`,
      `Nilai Akhir: ${formatScore(fg.final_score)} (${fg.predicate} · ${fg.is_passed ? 'Tuntas' : 'Perlu Pendampingan'})`,
      note ? `Rekomendasi Guru: ${note}` : '',
      `Hormat kami, ${fg.subject_teacher_name || 'Guru Mata Pelajaran'}.`,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await apiFetch<{ wa_link: string; delivery_status: string }>('/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({
        student_id: data.student.id,
        student_name: data.student.full_name,
        class_name: data.student.class_name,
        recipient_name: data.student.parent_name || 'Wali Murid',
        recipient_phone: data.student.parent_whatsapp,
        notification_type: 'nilai_baru',
        message_body: msg,
      }),
    });
    setWaFeedback(`Notifikasi WhatsApp tercatat (${res.delivery_status}).`);
  };

  if (!data) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl p-8 w-full max-w-4xl text-sm text-slate-600">
          Memuat profil perkembangan akademik siswa...
        </div>
      </div>
    );
  }

  const fg = data.finalGrade;
  const chartPoints = Array.from({ length: 20 }, (_, i) => {
    const found = data.assignments.find((a) => a.meeting_number === i + 1);
    return {
      meeting_number: i + 1,
      average: found && found.score !== null ? Number(found.score) : 0,
    };
  });

  const attH = data.assignments.filter((a) => a.attendance_status === 'H').length;
  const attS = data.assignments.filter((a) => a.attendance_status === 'S').length;
  const attI = data.assignments.filter((a) => a.attendance_status === 'I').length;
  const attA = data.assignments.filter((a) => a.attendance_status === 'A').length;

  const autoDescription = fg
    ? fg.final_score !== null && fg.final_score >= 90
      ? `Ananda ${data.student.full_name} menunjukkan penguasaan kompetensi sangat baik pada mata pelajaran ${fg.subject_name} dengan konsistensi tugas dan penalaran kritis yang menonjol.`
      : fg.final_score !== null && fg.final_score >= fg.kktp
      ? `Ananda ${data.student.full_name} telah mencapai ketuntasan belajar (${fg.kktp}) dengan perkembangan positif dari asesmen awal menuju Asesmen Akhir Semester.`
      : `Ananda ${data.student.full_name} memerlukan pendampingan terstruktur pada penguatan konsep dasar serta penyelesaian tugas pertemuan.`
    : 'Data nilai sedang dalam proses pengumpulan.';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-5xl max-h-[92vh] overflow-y-auto print-container">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-4 no-print">
          <div>
            <p className="text-xs font-medium text-teal-700">Profil Perkembangan Akademik Siswa</p>
            <h2 className="text-lg font-bold text-slate-900">
              {data.student.full_name} · {data.student.class_name}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSendParentWa}
              className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              Kirim Laporan WhatsApp
            </button>
            <button
              onClick={() => window.print()}
              className="px-3.5 py-2 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak Laporan Orang Tua
            </button>
            <button
              onClick={async () => {
                await flushNote();
                onClose();
              }}
              className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {waFeedback && (
            <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 no-print">
              {waFeedback}
            </div>
          )}

          {/* Print Header */}
          <div className="border-b border-slate-200 pb-4 flex flex-wrap justify-between gap-4">
            <div className="space-y-1 text-xs text-slate-600">
              <div className="text-base font-bold text-[#0F294A]">SMP NEGERI 1 KOTA SORONG · LAPORAN INDIVIDUAL</div>
              <div>
                NISN: <span className="font-mono font-semibold text-slate-900">{data.student.nisn}</span> · Kelas:{' '}
                <span className="font-semibold text-slate-900">{data.student.class_name}</span> · Wali Kelas:{' '}
                {data.student.homeroom_teacher_name || '—'}
              </div>
              <div>
                Wali Murid: {data.student.parent_name || '—'} · WhatsApp: {data.student.parent_whatsapp || '—'}
              </div>
            </div>
            {fg && (
              <div className="text-right">
                <div className="text-xs text-slate-500">{fg.subject_name} (KKTP {fg.kktp})</div>
                <div className="text-3xl font-bold font-mono text-[#0F294A] tabular-nums">
                  {formatScore(fg.final_score)}
                </div>
                <div className="text-xs font-medium text-slate-700">
                  Predikat: {fg.predicate} · {fg.is_passed ? 'Tuntas' : 'Belum Tuntas'} · {fg.completeness_status}
                </div>
              </div>
            )}
          </div>

          {/* 6 Components Grid */}
          {fg && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Asesmen Awal', val: fg.initial_score },
                { label: 'Rata-rata Tugas', val: fg.assignment_avg },
                { label: 'Penalaran Kritis', val: fg.critical_avg },
                { label: 'Rata-rata UH', val: fg.daily_avg },
                { label: 'UTS', val: fg.midterm_score },
                { label: 'AAS / UAS', val: fg.final_exam_score },
              ].map((c) => (
                <div key={c.label} className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
                  <div className="text-[11px] text-slate-500">{c.label}</div>
                  <div className="text-xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
                    {formatScore(c.val)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Attendance & 20-Meeting Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2">
              <LineProgressionChart
                data={chartPoints}
                title="Grafik Perkembangan Tugas 20 Pertemuan"
                subtitle="Pergerakan capaian belajar siswa per pertemuan tatap muka"
              />
            </div>
            <div className="border border-slate-200 rounded-xl p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Rekap Kehadiran (20 Pertemuan)</h3>
                <div className="grid grid-cols-2 gap-2.5 mt-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                    <div className="text-emerald-700">Hadir (H)</div>
                    <div className="text-lg font-bold font-mono text-emerald-900">{attH}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                    <div className="text-amber-700">Sakit (S)</div>
                    <div className="text-lg font-bold font-mono text-amber-900">{attS}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200">
                    <div className="text-blue-700">Izin (I)</div>
                    <div className="text-lg font-bold font-mono text-blue-900">{attI}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200">
                    <div className="text-red-700">Alpa (A)</div>
                    <div className="text-lg font-bold font-mono text-red-900">{attA}</div>
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-800 mb-1">Deskripsi Capaian Belajar</h4>
                <p className="text-xs text-slate-600 leading-relaxed">{autoDescription}</p>
              </div>
            </div>
          </div>

          {/* 8 Profil Lulusan & Pembelajaran Mendalam */}
          {data.deepLearning && (
            <div className="border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#17325C]">
                    8 Dimensi Profil Lulusan & Pembelajaran Mendalam Terintegrasi
                  </h3>
                  <p className="text-xs text-slate-500">
                    Prinsip Berkesadaran, Bermakna, Menggembirakan · Pengalaman Memahami, Mengaplikasi, Merefleksikan
                  </p>
                </div>
                <div className="text-right text-xs">
                  <span className="text-slate-500">Indeks Terintegrasi: </span>
                  <span className="font-mono font-bold text-base text-[#0284C7] tabular-nums">
                    {formatScore(data.deepLearning.integrated_score)}
                  </span>{' '}
                  <span className="font-semibold text-slate-800">({data.deepLearning.predicate})</span>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5">
                  <GraduateProfileRadarChart
                    items={GRADUATE_PROFILE_DIMENSIONS.map((d) => ({
                      label: d.shortLabel,
                      value: Number(data.deepLearning?.[d.key] ?? 0),
                    }))}
                    title="Radar 8 Profil Lulusan"
                    subtitle={data.deepLearning.integration_note || 'Capaian karakter & kompetensi murid'}
                  />
                </div>
                <div className="lg:col-span-7 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    {GRADUATE_PROFILE_DIMENSIONS.map((d) => (
                      <div key={d.key} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500 truncate">{d.shortLabel}</div>
                        <div className="text-base font-bold font-mono text-[#17325C] mt-0.5 tabular-nums">
                          {formatScore(data.deepLearning?.[d.key])}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-sky-50/60 border border-sky-200 space-y-1.5">
                      <div className="font-bold text-[#17325C]">Prinsip Pembelajaran Mendalam</div>
                      {DEEP_LEARNING_PRINCIPLES.map((p) => (
                        <div key={p.key} className="flex justify-between">
                          <span className="text-slate-700">{p.label}</span>
                          <span className="font-mono font-bold text-[#0284C7] tabular-nums">
                            {formatScore(data.deepLearning?.[p.key])}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="p-3 rounded-lg bg-amber-50/60 border border-amber-200 space-y-1.5">
                      <div className="font-bold text-[#7C3E1D]">Pengalaman Belajar</div>
                      {LEARNING_EXPERIENCES.map((ex) => (
                        <div key={ex.key} className="flex justify-between">
                          <span className="text-slate-700">{ex.label}</span>
                          <span className="font-mono font-bold text-[#7C3E1D] tabular-nums">
                            {formatScore(data.deepLearning?.[ex.key])}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* All Subject Summary & Teacher Recommendation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">Ringkasan Nilai Seluruh Mata Pelajaran</h3>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left font-medium">Mata Pelajaran</th>
                    <th className="py-2 text-right font-medium">KKTP</th>
                    <th className="py-2 text-right font-medium">Nilai Akhir</th>
                    <th className="py-2 text-right font-medium">Predikat</th>
                  </tr>
                </thead>
                <tbody>
                  {data.allSubjectGrades.map((sg) => (
                    <tr key={sg.subject_id} className="border-b border-slate-100">
                      <td className="py-2 font-medium text-slate-800">{sg.subject_name}</td>
                      <td className="py-2 text-right font-mono text-slate-500">{sg.kktp}</td>
                      <td className="py-2 text-right font-mono font-semibold text-slate-900">
                        {formatScore(sg.final_score)}
                      </td>
                      <td className="py-2 text-right text-slate-700">{sg.predicate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">
                  Catatan & Rekomendasi Guru {!canEditNote && <span className="text-[11px] font-normal text-amber-700">(Baca Saja)</span>}
                </h3>
                <textarea
                  rows={4}
                  disabled={!canEditNote}
                  value={note}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNote(val);
                    noteRef.current = val;
                    noteDirtyRef.current = true;
                    if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
                    noteTimerRef.current = setTimeout(() => {
                      void flushNote();
                    }, 600);
                  }}
                  onBlur={() => {
                    if (noteDirtyRef.current) void flushNote();
                  }}
                  placeholder="Tuliskan catatan perkembangan belajar, kekuatan siswa, atau rekomendasi pendampingan untuk orang tua..."
                  className="w-full p-3 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30 disabled:bg-slate-50 disabled:text-slate-500"
                />
              </div>
              {canEditNote && (
                <div className="flex justify-end mt-3 no-print">
                  <button
                    onClick={handleSaveNote}
                    disabled={savingNote}
                    className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingNote ? 'Menyimpan...' : 'Simpan Catatan Guru'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
