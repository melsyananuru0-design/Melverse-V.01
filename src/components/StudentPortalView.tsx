import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  LogOut,
  Printer,
  KeyRound,
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  Clock,
  History,
  AlertTriangle,
  MessageSquare,
} from 'lucide-react';
import { apiFetch, formatScore } from '../utils/api';
import { GraduateProfileRadarChart, LineProgressionChart } from './Charts';
import {
  DEEP_LEARNING_PRINCIPLES,
  GRADUATE_PROFILE_DIMENSIONS,
  LEARNING_EXPERIENCES,
} from '../utils/deepLearningMeta';
import type {
  AssignmentEntry,
  AuthUser,
  CriticalThinkingEntry,
  DailyTestEntry,
  DeepLearningAssessmentRow,
  DeepLearningObservation,
  FinalGradeRow,
  Semester,
  StudentPublishedHistoryItem,
  Subject,
} from '../types/melverse';

interface StudentPortalPayload {
  student: {
    id: number;
    nisn: string;
    full_name: string;
    gender: 'L' | 'P';
    class_name: string;
    homeroom_teacher_name: string;
  };
  subjects: Subject[];
  semesters: Semester[];
  activeSemesterId: number;
  isPublished: boolean;
  publicationStatus: 'SUDAH DIPUBLIKASIKAN' | 'BELUM DIPUBLIKASIKAN';
  finalGrade: (FinalGradeRow & {
    subject_teacher_name?: string;
    is_published?: boolean;
    publication_status?: string;
    published_at?: string;
    published_by?: string;
  }) | null;
  assignments: AssignmentEntry[];
  criticalThinking: CriticalThinkingEntry[];
  dailyTests: DailyTestEntry[];
  allSubjectGrades: (FinalGradeRow & { is_published?: boolean; publication_status?: string })[];
  deepLearning?: DeepLearningAssessmentRow | null;
  deepLearningObservations?: DeepLearningObservation[];
  publishedHistory?: StudentPublishedHistoryItem[];
}

function buildLearningProgressDescription(
  fg: StudentPortalPayload['finalGrade'],
  dl: DeepLearningAssessmentRow | null | undefined,
  subjectName: string
): string {
  if (!fg || fg.final_score === null || fg.final_score === undefined) {
    return `Hasil penilaian mata pelajaran ${subjectName} telah dibuka oleh guru, namun beberapa komponen penilaian masih dalam tahap rekapitulasi.`;
  }
  const score = Number(fg.final_score);
  const kktp = Number(fg.kktp || 75);
  const statusText =
    score >= kktp
      ? `telah melampaui batas ketuntasan (KKTP ${kktp}) dengan predikat ${fg.predicate}`
      : `masih memerlukan pendampingan lanjutan untuk mencapai batas ketuntasan (KKTP ${kktp})`;
  const dlText =
    dl && dl.integrated_score !== null
      ? ` Capaian 8 Profil Lulusan & Pembelajaran Mendalam berada pada indeks ${Number(dl.integrated_score).toFixed(2)} (${dl.predicate}).`
      : '';
  return `Pada mata pelajaran ${subjectName}, perkembangan belajar Anda menunjukkan nilai akhir ${score.toFixed(2)} dan ${statusText}.${dlText}`;
}

export function StudentPortalView({
  user,
  accessNotice,
  onDismissNotice,
  onLogout,
}: {
  user: AuthUser;
  accessNotice?: string;
  onDismissNotice?: () => void;
  onLogout: () => void;
}) {
  const [data, setData] = useState<StudentPortalPayload | null>(null);
  const [subjectId, setSubjectId] = useState<number>(1);
  const [semesterId, setSemesterId] = useState<number>(1);
  const [pwModal, setPwModal] = useState(false);
  const [pwForm, setPwForm] = useState({ current_password: '', new_password: '' });
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    apiFetch<StudentPortalPayload>(
      `/api/student-portal/me?subject_id=${subjectId}&semester_id=${semesterId}`
    ).then((res) => {
      setData(res);
      if (res.activeSemesterId && res.activeSemesterId !== semesterId) {
        setSemesterId(res.activeSemesterId);
      }
    });
  }, [subjectId, semesterId]);

  const handleChangePw = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(pwForm),
      });
      setPwMsg({ ok: true, text: 'Kata sandi Anda berhasil diperbarui.' });
      setPwForm({ current_password: '', new_password: '' });
    } catch (err) {
      setPwMsg({ ok: false, text: (err as Error).message });
    }
  };

  if (!data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Memuat PORTAL HASIL BELAJAR SISWA...
      </div>
    );
  }

  const fg = data.finalGrade;
  const isPublished = Boolean(data.isPublished);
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
  const activeSubjectName = data.subjects.find((s) => s.id === subjectId)?.name || 'Mata Pelajaran';
  const activeSemesterName = data.semesters.find((s) => s.id === semesterId)?.name || 'Ganjil';
  const publishedHistory = data.publishedHistory || [];

  const handleDownloadStudentExcel = () => {
    const wb = XLSX.utils.book_new();

    const allMapelRows = data.allSubjectGrades.map((sg, idx) => {
      const pub = Boolean(sg.is_published);
      return {
        No: idx + 1,
        'Mata Pelajaran': sg.subject_name || '',
        KKTP: sg.kktp,
        'Asesmen Awal': pub ? (sg.initial_score ?? '') : 'BELUM DIPUBLIKASIKAN',
        'Rata-rata Tugas': pub ? (sg.assignment_avg ?? '') : 'BELUM DIPUBLIKASIKAN',
        'Penalaran Kritis': pub ? (sg.critical_avg ?? '') : 'BELUM DIPUBLIKASIKAN',
        'Rata-rata UH': pub ? (sg.daily_avg ?? '') : 'BELUM DIPUBLIKASIKAN',
        UTS: pub ? (sg.midterm_score ?? '') : 'BELUM DIPUBLIKASIKAN',
        'AAS / UAS': pub ? (sg.final_exam_score ?? '') : 'BELUM DIPUBLIKASIKAN',
        'Nilai Akhir': pub && sg.final_score !== null ? Number(Number(sg.final_score).toFixed(2)) : 'BELUM DIPUBLIKASIKAN',
        Predikat: pub ? sg.predicate : 'BELUM DIPUBLIKASIKAN',
        Status: pub ? sg.completeness_status : 'BELUM DIPUBLIKASIKAN',
      };
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(allMapelRows), 'Nilai Semua Mapel');

    const detailRows =
      isPublished && fg
        ? [
            { Komponen: 'Status Publikasi', Skor: 'SUDAH DIPUBLIKASIKAN' },
            { Komponen: 'Asesmen Awal', Skor: fg.initial_score ?? 'Belum Dinilai' },
            { Komponen: 'Rata-rata Tugas (20 Pertemuan)', Skor: fg.assignment_avg ?? 'Belum Dinilai' },
            { Komponen: 'Penalaran Kritis', Skor: fg.critical_avg ?? 'Belum Dinilai' },
            { Komponen: 'Rata-rata Ulangan Harian', Skor: fg.daily_avg ?? 'Belum Dinilai' },
            { Komponen: 'UTS', Skor: fg.midterm_score ?? 'Belum Dinilai' },
            { Komponen: 'AAS / UAS', Skor: fg.final_exam_score ?? 'Belum Dinilai' },
            { Komponen: 'Nilai Akhir', Skor: fg.final_score !== null ? Number(fg.final_score.toFixed(2)) : 'Belum Lengkap' },
            { Komponen: 'Predikat', Skor: fg.predicate },
            { Komponen: 'Catatan Guru', Skor: fg.teacher_note || '—' },
          ]
        : [{ Komponen: 'Status Publikasi', Skor: 'BELUM DIPUBLIKASIKAN' }];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Detail Nilai Mapel');

    if (isPublished) {
      const assignRows = Array.from({ length: 20 }, (_, i) => {
        const m = i + 1;
        const found = data.assignments.find((a) => a.meeting_number === m);
        return {
          Pertemuan: `P${String(m).padStart(2, '0')}`,
          'Nilai Tugas': found?.score ?? '',
          'Status Pengumpulan': found?.submission_status || 'Belum Dinilai',
          Kehadiran: found?.attendance_status || 'H',
          'Catatan Guru': found?.teacher_note || '',
          Tanggal: found?.graded_at || '',
        };
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(assignRows), 'Tugas & Kehadiran P01-20');
    }

    XLSX.writeFile(
      wb,
      `Portal_Hasil_Belajar_${data.student.full_name.replace(/\s+/g, '_')}_${data.student.class_name}_Sem_${activeSemesterName}.xlsx`
    );
  };

  const handleDownloadStudentPDF = () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('PEMERINTAH KOTA SORONG · DINAS PENDIDIKAN', 14, 14);
    doc.setFontSize(13);
    doc.text('SMP NEGERI 1 KOTA SORONG — PORTAL HASIL BELAJAR SISWA', 14, 20);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Nama: ${data.student.full_name} · NISN: ${data.student.nisn} · Kelas: ${data.student.class_name} · Semester ${activeSemesterName} TP 2026/2027`,
      14,
      26
    );
    doc.text(`Wali Kelas: ${data.student.homeroom_teacher_name || '—'} · Mapel Aktif: ${activeSubjectName}`, 14, 31);

    autoTable(doc, {
      startY: 36,
      head: [['No', 'Mata Pelajaran', 'KKTP', 'Awal', 'Tugas', 'Kritis', 'UH', 'UTS', 'AAS', 'Akhir', 'Status']],
      body: data.allSubjectGrades.map((sg, idx) => {
        const pub = Boolean(sg.is_published);
        return [
          idx + 1,
          sg.subject_name || '',
          sg.kktp,
          pub ? formatScore(sg.initial_score) : '—',
          pub ? formatScore(sg.assignment_avg) : '—',
          pub ? formatScore(sg.critical_avg) : '—',
          pub ? formatScore(sg.daily_avg) : '—',
          pub ? formatScore(sg.midterm_score) : '—',
          pub ? formatScore(sg.final_exam_score) : '—',
          pub ? formatScore(sg.final_score) : 'BELUM DIPUBLIKASIKAN',
          pub ? sg.predicate : 'BELUM DIPUBLIKASIKAN',
        ];
      }),
      styles: { fontSize: 6.5, cellPadding: 1.4 },
      headStyles: { fillColor: [23, 50, 92], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 140;
    doc.setFontSize(8);
    doc.text(
      `Dicetak dari PORTAL HASIL BELAJAR SISWA PENILAIAN MELVERSE V.01 pada ${new Date().toLocaleDateString('id-ID')}.`,
      14,
      Math.min(finalY + 10, 280)
    );

    doc.save(`Rapor_${data.student.full_name.replace(/\s+/g, '_')}_Sem_${activeSemesterName}.pdf`);
  };

  return (
    <div className="min-h-screen relative bg-[#0B1628]">
      {/* Fixed Website Background Behind Student Portal */}
      <div className="fixed inset-0 z-0 pointer-events-none no-print">
        <img
          src="/assets/aistudio/melverse-fagluk-logo_6cd2be78.png"
          alt="Latar Belakang MelVerse"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-slate-100/80 backdrop-blur-[2px]" />
      </div>

      <header className="relative z-10 bg-[#17325C]/95 backdrop-blur-md text-white px-4 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-4 no-print border-b-2 border-[#D97706]">
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/melverse-logo_37ab4274.jpg"
            alt="Logo MelVerse"
            referrerPolicy="no-referrer"
            className="w-11 h-11 rounded-full bg-white p-0.5 object-cover border-2 border-[#D97706]"
          />
          <div>
            <h1 className="text-sm sm:text-base font-extrabold tracking-tight">
              PORTAL HASIL BELAJAR SISWA · <span className="text-sky-300">MEL</span>
              <span className="text-amber-300">VERSE</span> V.01
            </h1>
            <p className="text-xs text-slate-200">
              SMP NEGERI 1 KOTA SORONG · TP 2026/2027 · Created by Melsya Lilian Nanuru
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setPwModal(true)}
            className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Ubah Sandi
          </button>
          <button
            onClick={handleDownloadStudentExcel}
            className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download Excel
          </button>
          <button
            onClick={handleDownloadStudentPDF}
            className="px-3 py-2 rounded-lg bg-[#D97706] hover:bg-amber-700 text-xs font-semibold flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" />
            Download PDF
          </button>
          <button
            onClick={() => window.print()}
            className="px-3 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-xs font-semibold flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak Nilai
          </button>
          <button
            onClick={onLogout}
            className="px-3 py-2 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar
          </button>
        </div>
      </header>

      <main className="relative z-10 max-w-6xl mx-auto p-4 sm:p-6 space-y-6 print-container">
        {accessNotice && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
              <span className="font-semibold">{accessNotice}</span>
            </div>
            {onDismissNotice && (
              <button
                type="button"
                onClick={onDismissNotice}
                className="text-red-700 hover:underline font-semibold shrink-0"
              >
                Tutup
              </button>
            )}
          </div>
        )}

        {/* Student Read-Only Isolation Banner */}
        <div className="bg-sky-50/95 border border-sky-200 rounded-xl px-4 py-3 text-xs text-[#17325C] flex items-center gap-2.5 no-print">
          <Lock className="w-4 h-4 text-[#0284C7] shrink-0" />
          <span>
            <strong>PORTAL HASIL BELAJAR SISWA (Akses Pribadi):</strong> Anda hanya dapat melihat hasil belajar milik
            sendiri yang telah berstatus <strong>SUDAH DIPUBLIKASIKAN</strong> oleh guru mata pelajaran tanpa dapat
            mengubah data penilaian.
          </span>
        </div>

        {/* Student Identity & Filters */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-teal-700">PORTAL HASIL BELAJAR SISWA</div>
            <h2 className="text-xl font-bold text-[#0F294A]">{data.student.full_name}</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              NISN <span className="font-mono font-semibold">{data.student.nisn}</span> · Kelas{' '}
              <span className="font-semibold">{data.student.class_name}</span> · Wali Kelas:{' '}
              {data.student.homeroom_teacher_name || '—'} · Akun:{' '}
              <span className="font-mono">{user.username}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 no-print">
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(Number(e.target.value))}
              className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
            >
              {data.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (KKTP {s.kktp})
                </option>
              ))}
            </select>
            <select
              value={semesterId}
              onChange={(e) => setSemesterId(Number(e.target.value))}
              className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
            >
              {data.semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  Semester {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Publication Gate: Hide unpublished subject scores completely */}
        {!isPublished ? (
          <div className="bg-white border border-amber-200 rounded-xl p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto">
              <Clock className="w-6 h-6 text-amber-700" />
            </div>
            <div className="inline-block px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold tracking-wide">
              BELUM DIPUBLIKASIKAN
            </div>
            <h3 className="text-base font-bold text-[#17325C]">
              Nilai Mata Pelajaran {activeSubjectName} Belum Diumumkan
            </h3>
            <p className="text-xs text-slate-600 max-w-lg mx-auto leading-relaxed">
              Guru mata pelajaran masih memproses atau meninjau nilai kelas {data.student.class_name} pada Semester{' '}
              {activeSemesterName}. Setelah guru menekan tombol <strong>PUBLIKASIKAN NILAI</strong>, seluruh nilai
              tugas 20 pertemuan, asesmen, deskripsi perkembangan belajar, dan umpan balik guru akan otomatis tampil
              kapan saja di portal ini.
            </p>
          </div>
        ) : (
          <>
            {/* Final Score Banner & 6 Components */}
            {fg && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-3">
                    <BookOpen className="w-5 h-5 text-teal-700" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">{fg.subject_name}</h3>
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          SUDAH DIPUBLIKASIKAN
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Guru Pengampu: {fg.subject_teacher_name || '—'} · KKTP: {fg.kktp}
                        {fg.published_at ? ` · Diumumkan: ${fg.published_at}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-slate-500 font-semibold">Nilai Akhir Mata Pelajaran</div>
                    <div className="text-3xl font-extrabold font-mono text-[#0F294A] tabular-nums">
                      {formatScore(fg.final_score)}
                    </div>
                    <div className="text-xs font-semibold text-slate-700">
                      Predikat: {fg.predicate} ·{' '}
                      <span className={fg.is_passed ? 'text-emerald-700' : 'text-amber-700'}>
                        {fg.is_passed ? 'Tuntas KKTP' : 'Perlu Pendampingan'}
                      </span>{' '}
                      · {fg.completeness_status}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {[
                    { label: 'Asesmen Awal', val: fg.initial_score },
                    { label: 'Tugas (20 Pertemuan)', val: fg.assignment_avg },
                    { label: 'Penalaran Kritis', val: fg.critical_avg },
                    { label: 'Ulangan Harian', val: fg.daily_avg },
                    { label: 'Tengah Semester (UTS)', val: fg.midterm_score },
                    { label: 'Akhir Semester (AAS)', val: fg.final_exam_score },
                  ].map((c) => (
                    <div key={c.label} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-[11px] text-slate-500">{c.label}</div>
                      <div className="text-xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
                        {formatScore(c.val)}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Deskripsi Perkembangan Belajar & Umpan Balik Guru */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 text-xs">
                  <div className="p-4 rounded-lg bg-sky-50/70 border border-sky-200 space-y-1">
                    <div className="font-bold text-[#17325C]">Deskripsi Perkembangan Belajar</div>
                    <p className="text-slate-700 leading-relaxed">
                      {buildLearningProgressDescription(fg, data.deepLearning, fg.subject_name || activeSubjectName)}
                    </p>
                  </div>
                  <div className="p-4 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1">
                    <div className="font-bold text-[#7C3E1D] flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5" />
                      Umpan Balik & Saran Perbaikan dari Guru
                    </div>
                    <p className="text-slate-700 leading-relaxed">
                      {fg.teacher_note?.trim()
                        ? fg.teacher_note
                        : 'Pertahankan kedisiplinan belajar, keaktifan dalam tugas 20 pertemuan, dan terus tingkatkan kemampuan penalaran kritis.'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Progression Chart + Attendance */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2">
                <LineProgressionChart
                  data={chartPoints}
                  title="Grafik Nilai Tugas 20 Pertemuan"
                  subtitle="Perkembangan nilai tugas Anda dari Pertemuan 1 hingga Pertemuan 20"
                />
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-slate-900">Rekap Kehadiran Anda</h3>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                    <div className="text-emerald-700">Hadir (H)</div>
                    <div className="text-xl font-bold font-mono text-emerald-900">{attH}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                    <div className="text-amber-700">Sakit (S)</div>
                    <div className="text-xl font-bold font-mono text-amber-900">{attS}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
                    <div className="text-blue-700">Izin (I)</div>
                    <div className="text-xl font-bold font-mono text-blue-900">{attI}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200">
                    <div className="text-red-700">Alpa (A)</div>
                    <div className="text-xl font-bold font-mono text-red-900">{attA}</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Rincian Tugas 20 Pertemuan */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Rincian Nilai Tugas 20 Pertemuan · {activeSubjectName}</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-10 gap-2 text-xs">
                {Array.from({ length: 20 }, (_, i) => {
                  const m = i + 1;
                  const entry = data.assignments.find((a) => a.meeting_number === m);
                  return (
                    <div key={m} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                        <span>P{String(m).padStart(2, '0')}</span>
                        <span className="font-mono text-[#0284C7]">{entry?.attendance_status || 'H'}</span>
                      </div>
                      <div className="text-base font-bold font-mono text-[#17325C] mt-1 tabular-nums">
                        {formatScore(entry?.score)}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">
                        {entry?.submission_status || 'Belum Dinilai'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Rincian Ulangan Harian & Penalaran Kritis */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
                <h3 className="text-sm font-bold text-slate-900">Rincian Nilai Ulangan Harian</h3>
                {data.dailyTests.length === 0 ? (
                  <p className="text-slate-500">Belum ada nilai ulangan harian pada mata pelajaran ini.</p>
                ) : (
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 text-left">Ulangan</th>
                        <th className="py-1.5 text-left">Topik</th>
                        <th className="py-1.5 text-right">Nilai</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.dailyTests.map((dt) => (
                        <tr key={dt.id || dt.test_index}>
                          <td className="py-2 font-semibold text-slate-800">{dt.test_name || `UH ${dt.test_index}`}</td>
                          <td className="py-2 text-slate-600">{dt.topic || '—'}</td>
                          <td className="py-2 text-right font-mono font-bold text-[#17325C]">{formatScore(dt.score)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
                <h3 className="text-sm font-bold text-slate-900">Rincian Penilaian Penalaran Kritis</h3>
                {data.criticalThinking.length === 0 ? (
                  <p className="text-slate-500">Belum ada aktivitas penalaran kritis pada mata pelajaran ini.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {data.criticalThinking.map((ct) => (
                      <div key={ct.id} className="py-2 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-semibold text-slate-800">{ct.activity_title}</div>
                          <div className="text-[11px] text-slate-500">
                            {ct.category_label} · {ct.assessed_at}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-sm text-[#17325C]">{formatScore(ct.average_score)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 8 Profil Lulusan & Pembelajaran Mendalam Siswa */}
            {data.deepLearning && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#17325C]">
                      Capaian 8 Profil Lulusan & Pembelajaran Mendalam Anda
                    </h3>
                    <p className="text-xs text-slate-500">
                      Berkesadaran, Bermakna, Menggembirakan · Memahami, Mengaplikasi, Merefleksikan
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <span className="text-slate-500">Indeks Terintegrasi: </span>
                    <span className="font-mono font-bold text-lg text-[#0284C7] tabular-nums">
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
                      title="Peta 8 Profil Lulusan"
                      subtitle="Profil karakter dan kompetensi holistik"
                    />
                  </div>
                  <div className="lg:col-span-7 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      {GRADUATE_PROFILE_DIMENSIONS.map((d) => (
                        <div key={d.key} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                          <div className="text-[11px] text-slate-500 truncate">{d.shortLabel}</div>
                          <div className="text-lg font-bold font-mono text-[#17325C] mt-0.5 tabular-nums">
                            {formatScore(data.deepLearning?.[d.key])}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-3.5 rounded-lg bg-sky-50/70 border border-sky-200 space-y-1.5">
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
                      <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1.5">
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

                    {data.deepLearning.integration_note && (
                      <p className="text-xs text-slate-600 leading-relaxed pt-1">
                        <strong className="text-slate-800">Catatan Integrasi Guru:</strong> {data.deepLearning.integration_note}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* All Subjects Summary (strictly masks unpublished subjects) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Ringkasan Status Nilai Seluruh Mata Pelajaran Anda</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left font-semibold">Mata Pelajaran</th>
                  <th className="py-2 text-right font-semibold">KKTP</th>
                  <th className="py-2 text-right font-semibold">Nilai Akhir</th>
                  <th className="py-2 text-left font-semibold pl-4">Predikat</th>
                  <th className="py-2 text-left font-semibold">Ketuntasan</th>
                  <th className="py-2 text-left font-semibold">Status Publikasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.allSubjectGrades.map((sg) => {
                  const subPub = Boolean(sg.is_published);
                  return (
                    <tr
                      key={sg.subject_id}
                      onClick={() => setSubjectId(sg.subject_id)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-2.5 font-semibold text-[#0F294A]">{sg.subject_name}</td>
                      <td className="py-2.5 text-right font-mono text-slate-500">{sg.kktp}</td>
                      <td className="py-2.5 text-right font-mono font-bold text-slate-900">
                        {subPub ? formatScore(sg.final_score) : '—'}
                      </td>
                      <td className="py-2.5 pl-4 text-slate-700">
                        {subPub ? sg.predicate : '—'}
                      </td>
                      <td className={`py-2.5 font-medium ${subPub && sg.is_passed ? 'text-emerald-700' : 'text-slate-600'}`}>
                        {subPub
                          ? sg.final_score !== null
                            ? sg.is_passed
                              ? 'Tuntas'
                              : 'Belum Tuntas'
                            : '—'
                          : '—'}
                      </td>
                      <td className="py-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                            subPub ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {subPub ? 'SUDAH DIPUBLIKASIKAN' : 'BELUM DIPUBLIKASIKAN'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Riwayat Nilai yang Sudah Diumumkan */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <History className="w-4 h-4 text-[#0284C7]" />
            <h3 className="text-sm font-bold text-slate-900">Riwayat Nilai yang Sudah Diumumkan</h3>
          </div>
          {publishedHistory.length === 0 ? (
            <p className="text-xs text-slate-500">
              Belum ada nilai mata pelajaran yang diumumkan oleh guru pada semester ini.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left font-semibold">Mata Pelajaran</th>
                    <th className="py-2 text-right font-semibold">Nilai Akhir</th>
                    <th className="py-2 text-left font-semibold pl-4">Predikat</th>
                    <th className="py-2 text-left font-semibold">Kelengkapan</th>
                    <th className="py-2 text-left font-semibold">Diumumkan Oleh</th>
                    <th className="py-2 text-right font-semibold">Waktu Publikasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {publishedHistory.map((h) => (
                    <tr key={h.id}>
                      <td className="py-2 font-semibold text-[#0F294A]">{h.subject_name}</td>
                      <td className="py-2 text-right font-mono font-bold text-slate-900">
                        {formatScore(h.final_score)}
                      </td>
                      <td className="py-2 pl-4 text-slate-700">{h.predicate}</td>
                      <td className="py-2 text-slate-600">{h.completeness_status}</td>
                      <td className="py-2 text-slate-600">{h.published_by}</td>
                      <td className="py-2 text-right font-mono text-[11px] text-slate-500">{h.published_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      {pwModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleChangePw} className="bg-white rounded-xl border border-slate-200 max-w-sm w-full p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Ubah Kata Sandi Akun Siswa</h3>
            {pwMsg && (
              <div
                className={`p-2.5 rounded-lg border flex items-center gap-1.5 ${
                  pwMsg.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {pwMsg.text}
              </div>
            )}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Kata Sandi Saat Ini</label>
              <input
                type="password"
                required
                value={pwForm.current_password}
                onChange={(e) => setPwForm({ ...pwForm, current_password: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Kata Sandi Baru (min. 6 karakter)</label>
              <input
                type="password"
                required
                value={pwForm.new_password}
                onChange={(e) => setPwForm({ ...pwForm, new_password: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPwModal(false);
                  setPwMsg(null);
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-300 font-semibold"
              >
                Tutup
              </button>
              <button type="submit" className="px-3.5 py-2 rounded-lg bg-[#0F294A] text-white font-semibold">
                Simpan Sandi
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
