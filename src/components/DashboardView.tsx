import React, { useEffect, useState } from 'react';
import { MessageCircle, ArrowUpRight, AlertTriangle } from 'lucide-react';
import { apiFetch, downloadGradesTemplateExcel, formatScore } from '../utils/api';
import { pickCell, pickNumCell, readSpreadsheetRows } from '../utils/excelTransfer';
import { canEditSubject, getSubjectAccessNotice } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import { FileTransferBar } from './FileTransferBar';
import {
  DistributionChart,
  HorizontalBarChart,
  InitialVsFinalChart,
  LineProgressionChart,
} from './Charts';
import type { AuthUser, DashboardAnalytics, SchoolClass, Student, Subject } from '../types/melverse';

export function DashboardView({
  user,
  semesterId,
  academicYearId,
  subjectId,
  classId,
  subjects,
  classes,
  onSelectSubject,
  onSelectClass,
  onOpenProfile,
  onNavigate,
}: {
  user: AuthUser;
  semesterId: number;
  academicYearId: number;
  subjectId: number;
  classId: number | null;
  subjects: Subject[];
  classes: SchoolClass[];
  onSelectSubject: (id: number) => void;
  onSelectClass: (id: number | null) => void;
  onOpenProfile: (studentId: number) => void;
  onNavigate: (tab: 'recapitulation' | 'assignments' | 'reports' | 'deep_learning') => void;
}) {
  const [data, setData] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [waNotice, setWaNotice] = useState('');
  const [uploading, setUploading] = useState(false);

  const canUploadGrades = canEditSubject(user, subjectId);
  const subjectLockNotice = getSubjectAccessNotice(user, subjects, subjectId);

  const loadDashboard = () => {
    setLoading(true);
    const params = new URLSearchParams({
      semester_id: String(semesterId),
      academic_year_id: String(academicYearId),
      subject_id: String(subjectId),
    });
    if (classId) params.set('class_id', String(classId));

    apiFetch<DashboardAnalytics>(`/api/dashboard?${params.toString()}`)
      .then(setData)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadDashboard();
  }, [semesterId, academicYearId, subjectId, classId]);

  const handleDownloadTemplate = async () => {
    const q = classId ? `?class_id=${classId}` : '';
    const students = await apiFetch<Student[]>(`/api/students${q}`);
    downloadGradesTemplateExcel(students);
  };

  const handleUploadGrades = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const rows = raw.map((r) => ({
        nisn: pickCell(r, 'NISN', 'nisn'),
        full_name: pickCell(r, 'Nama Siswa', 'Nama Lengkap', 'full_name'),
        initial_score: pickNumCell(r, 'Asesmen Awal', 'initial_score'),
        midterm_score: pickNumCell(r, 'UTS', 'midterm_score'),
        final_exam_score: pickNumCell(r, 'AAS/UAS', 'AAS', 'UAS', 'final_exam_score'),
      }));
      const res = await apiFetch<{ updated: number; duplicates: string[]; unmatched: string[] }>(
        '/api/grades/import-bulk',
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
      setWaNotice(
        `Unggah berkas selesai (${activeSubject?.name || 'Mapel'}): ${res.updated} siswa diperbarui, ${res.duplicates.length} duplikat dilewati, ${res.unmatched.length} NISN tidak cocok.`
      );
      loadDashboard();
    } catch (err) {
      setWaNotice(`Gagal mengunggah berkas: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const sendGuidanceWa = async (studentId: number, name: string, className: string, score: number | null) => {
    const res = await apiFetch<{ delivery_status: string }>('/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({
        student_id: studentId,
        student_name: name,
        class_name: className,
        recipient_name: `Wali Murid ${name}`,
        recipient_phone: '6281248100105',
        notification_type: 'pendampingan',
        message_body: `Yth. Orang Tua/Wali dari ${name} (${className}), capaian sementara sebesar ${formatScore(score)} memerlukan pendampingan belajar di rumah menjelang Asesmen Akhir Semester 2026 SMP Negeri 1 Kota Sorong.`,
      }),
    });
    setWaNotice(`Notifikasi pendampingan WhatsApp untuk ${name} berhasil dicatat (${res.delivery_status}).`);
  };

  const activeSubject = subjects.find((s) => s.id === subjectId);

  return (
    <div className="space-y-6">
      {/* Contextual Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#17325C]">
            Ikhtisar Capaian Pembelajaran & Asesmen Akhir Semester 2026
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Mata Pelajaran: {activeSubject?.name || 'Semua'} · KKTP Sekolah: {activeSubject?.kktp ?? 75} · Real-time Database Sekolah
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={subjectId}
            onChange={(e) => onSelectSubject(Number(e.target.value))}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#17325C]/20"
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
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#17325C]/20"
          >
            <option value="">Semua Kelas</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                Kelas {c.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => onNavigate('deep_learning')}
            className="px-3.5 py-2 rounded-lg bg-[#D97706] hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            8 Profil Lulusan & PM
          </button>
          <button
            onClick={() => onNavigate('assignments')}
            className="px-3.5 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            Buka Spreadsheet 20 Pertemuan
          </button>
        </div>
      </div>

      <FileTransferBar
        title={`Transfer & Impor Nilai Cepat — ${activeSubject?.name || 'Mata Pelajaran'}`}
        formatHint="Format Excel/CSV: NISN, Nama Siswa, Kelas, Asesmen Awal (0–100), UTS (0–100), AAS/UAS (0–100)."
        templateLabel="Download Template Nilai"
        uploadLabel="Upload Berkas Nilai"
        onDownloadTemplate={handleDownloadTemplate}
        onUploadFile={handleUploadGrades}
        canUpload={canUploadGrades}
        uploading={uploading}
        sampleRows={SAMPLE_EXAMPLES.dashboard_grades}
        readOnlyNotice={subjectLockNotice}
      />

      {waNotice && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
          {waNotice}
        </div>
      )}

      {/* 8 Requested Statistical Metric Cards */}
      {loading || !data ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              {
                label: '1. Jumlah Seluruh Siswa',
                val: String(data.total_students),
                sub: 'Siswa aktif terdaftar',
                accent: 'text-[#17325C]',
              },
              {
                label: '2. Sudah Dinilai Lengkap',
                val: String(data.graded_students),
                sub: 'Seluruh 6 komponen terisi',
                accent: 'text-[#0284C7]',
              },
              {
                label: '3. Belum Lengkap',
                val: String(data.incomplete_students),
                sub: 'Menunggu komponen wajib',
                accent: 'text-[#D97706]',
              },
              {
                label: '4. Rata-rata Nilai Kelas',
                val: data.class_average.toFixed(2),
                sub: `KKTP acuan ${activeSubject?.kktp ?? 75}`,
                accent: 'text-[#17325C]',
              },
              {
                label: '5. Nilai Tertinggi',
                val: data.highest_score.toFixed(2),
                sub: 'Capaian puncak rombel',
                accent: 'text-[#0284C7]',
              },
              {
                label: '6. Nilai Terendah',
                val: data.lowest_score.toFixed(2),
                sub: 'Baseline terendah saat ini',
                accent: 'text-[#7C3E1D]',
              },
              {
                label: '7. Persentase Ketuntasan',
                val: `${data.pass_percentage.toFixed(1)}%`,
                sub: 'Memenuhi batas KKTP',
                accent: 'text-[#0284C7]',
              },
              {
                label: '8. Perlu Pendampingan',
                val: String(data.needs_guidance_count),
                sub: 'Di bawah KKTP / < 70',
                accent: 'text-[#B91C1C]',
              },
            ].map((card) => (
              <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">{card.label}</div>
                <div className={`text-2xl font-bold font-mono mt-1.5 tabular-nums ${card.accent}`}>
                  {card.val}
                </div>
                <div className="text-[11px] text-slate-400 mt-1">{card.sub}</div>
              </div>
            ))}
          </div>

          {/* 5 Requested Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7">
              <LineProgressionChart
                data={data.meeting_trend}
                title="Grafik Perkembangan Nilai Siswa (Pertemuan 01–20)"
                subtitle="Tren rata-rata skor tugas kelas dari awal hingga akhir semester"
              />
            </div>
            <div className="lg:col-span-5">
              <HorizontalBarChart
                title="Perbandingan Komponen Penilaian"
                subtitle="Rata-rata tertimbang tiap instrumen evaluasi"
                items={[
                  { label: 'Asesmen Awal (5%)', value: data.component_averages.initial, color: '#D97706' },
                  { label: 'Tugas 20 Pertemuan (25%)', value: data.component_averages.assignments, color: '#0284C7' },
                  { label: 'Penalaran Kritis (15%)', value: data.component_averages.critical, color: '#7C3E1D' },
                  { label: 'Ulangan Harian (15%)', value: data.component_averages.daily, color: '#17325C' },
                  { label: 'UTS (15%)', value: data.component_averages.midterm, color: '#B91C1C' },
                  { label: 'AAS / UAS (25%)', value: data.component_averages.final_exam, color: '#0284C7' },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <DistributionChart data={data.distribution} title="Distribusi Nilai Kelas" />

            <HorizontalBarChart
              title="Rata-rata Nilai per Kelas"
              subtitle="Perbandingan antar rombongan belajar aktif"
              items={
                data.class_averages.length > 0
                  ? data.class_averages.map((c, idx) => ({
                      label: `Kelas ${c.class_name}`,
                      value: c.average,
                      extra: `${c.pass_rate}% Tuntas`,
                      color: ['#17325C', '#0284C7', '#D97706', '#7C3E1D', '#B91C1C'][idx % 5],
                    }))
                  : [{ label: 'Belum ada data kelas', value: 0, color: '#CBD5E1' }]
              }
            />

            <InitialVsFinalChart data={data.initial_vs_final} />
          </div>

          {/* Top Students & Students Needing Guidance */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Siswa dengan Capaian Tertinggi</h3>
                  <p className="text-xs text-slate-500">Klik nama siswa untuk melihat profil perkembangan lengkap</p>
                </div>
                <button
                  onClick={() => onNavigate('recapitulation')}
                  className="text-xs font-semibold text-[#17325C] hover:underline flex items-center gap-1"
                >
                  Lihat Rekap <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {data.top_students.map((s, idx) => (
                  <div
                    key={s.student_id}
                    onClick={() => onOpenProfile(s.student_id)}
                    className="py-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-50 px-2 rounded-lg transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-6 h-6 rounded-md bg-[#17325C]/10 text-[#17325C] font-mono text-xs font-bold flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{s.student_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.class_name} · {s.predicate}
                        </div>
                      </div>
                    </div>
                    <div className="text-sm font-bold font-mono text-[#0284C7] tabular-nums">
                      {formatScore(s.final_score)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    Siswa Memerlukan Pendampingan Khusus
                  </h3>
                  <p className="text-xs text-slate-500">Kirim pemberitahuan cepat ke wali murid via WhatsApp</p>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {data.guidance_students.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    Seluruh siswa pada filter ini telah memenuhi batas KKTP.
                  </p>
                ) : (
                  data.guidance_students.map((s) => (
                    <div key={s.student_id} className="py-2.5 flex items-center justify-between gap-3 px-2">
                      <div
                        onClick={() => onOpenProfile(s.student_id)}
                        className="cursor-pointer hover:underline"
                      >
                        <div className="text-xs font-semibold text-slate-900">{s.student_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.class_name} · Nilai{' '}
                          <span className="font-mono font-semibold text-red-700">{formatScore(s.final_score)}</span> ·{' '}
                          {s.completeness_status}
                        </div>
                      </div>
                      <button
                        onClick={() => sendGuidanceWa(s.student_id, s.student_name, s.class_name, s.final_score)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <MessageCircle className="w-3 h-3" />
                        Info Wali
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
