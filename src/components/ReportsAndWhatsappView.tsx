import React, { useEffect, useState } from 'react';
import { Printer, FileText, Download, MessageCircle, Send, CalendarClock, ExternalLink } from 'lucide-react';
import {
  apiFetch,
  exportDeepLearningExcel,
  exportDeepLearningPDF,
  exportRecapitulationExcel,
  exportRecapitulationPDF,
  formatScore,
} from '../utils/api';
import {
  downloadParentContactsTemplateExcel,
  pickCell,
  pickNumCell,
  readSpreadsheetRows,
} from '../utils/excelTransfer';
import { FileTransferBar } from './FileTransferBar';
import { canEditSubject, getSubjectAccessNotice } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import type {
  AuthUser,
  DeepLearningAssessmentRow,
  FinalGradeRow,
  MonthlyReportSchedule,
  SchoolClass,
  SchoolSettings,
  Semester,
  Subject,
  WhatsAppNotification,
} from '../types/melverse';

const REPORT_TYPES = [
  { id: 'rekap_kelas', title: '1. Rekap Nilai per Kelas' },
  { id: 'rekap_mapel', title: '2. Rekap Nilai per Mata Pelajaran' },
  { id: 'daftar_siswa', title: '3. Daftar Nilai Seluruh Siswa' },
  { id: 'laporan_individu', title: '4. Laporan Individual Siswa' },
  { id: 'laporan_aas', title: '5. Laporan Hasil Asesmen Akhir Semester (AAS)' },
  { id: 'analisis_ketuntasan', title: '6. Analisis Ketuntasan KKTP' },
  { id: 'grafik_perkembangan', title: '7. Rekapitulasi Perkembangan Belajar' },
  { id: 'laporan_kepsek', title: '8. Laporan Eksekutif untuk Kepala Sekolah' },
  { id: 'profil_lulusan_pm', title: '9. Laporan 8 Profil Lulusan & Pembelajaran Mendalam' },
];

export function ReportsAndWhatsappView({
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
  const [subTab, setSubTab] = useState<'print' | 'whatsapp'>('print');
  const [reportType, setReportType] = useState('rekap_kelas');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('landscape');
  const [rows, setRows] = useState<FinalGradeRow[]>([]);
  const [dlRows, setDlRows] = useState<DeepLearningAssessmentRow[]>([]);

  // WhatsApp & Monthly Auto-Reports state
  const [waLogs, setWaLogs] = useState<WhatsAppNotification[]>([]);
  const [schedules, setSchedules] = useState<MonthlyReportSchedule[]>([]);
  const [waForm, setWaForm] = useState({
    student_id: 0,
    notification_type: 'nilai_baru' as 'nilai_baru' | 'kehadiran' | 'laporan_bulanan' | 'pendampingan',
    message_body: '',
  });
  const [schedForm, setSchedForm] = useState({
    month_label: 'Desember 2026',
    class_id: '',
    auto_send_day: 28,
    include_attendance: true,
    include_scores: true,
    include_teacher_note: true,
  });
  const [banner, setBanner] = useState('');
  const [uploading, setUploading] = useState(false);

  const activeSubject = subjects.find((s) => s.id === subjectId);
  const activeSemester = semesters.find((s) => s.id === semesterId);
  const activeClass = classes.find((c) => c.id === classId);

  const loadData = async () => {
    const params = new URLSearchParams({
      subject_id: String(subjectId),
      semester_id: String(semesterId),
      academic_year_id: String(academicYearId),
    });
    if (classId) params.set('class_id', String(classId));

    const [recap, dlRes, logs, scheds] = await Promise.all([
      apiFetch<FinalGradeRow[]>(`/api/recapitulation?${params.toString()}`),
      apiFetch<{ rows: DeepLearningAssessmentRow[] }>(`/api/deep-learning?${params.toString()}`),
      apiFetch<WhatsAppNotification[]>('/api/whatsapp/notifications'),
      apiFetch<MonthlyReportSchedule[]>('/api/monthly-reports'),
    ]);
    setRows(recap);
    setDlRows(dlRes.rows || []);
    setWaLogs(logs);
    setSchedules(scheds);
    if (recap.length > 0 && !waForm.student_id) {
      const first = recap[0];
      setWaForm({
        student_id: first.student_id,
        notification_type: 'nilai_baru',
        message_body: `Yth. ${first.parent_name || 'Bapak/Ibu Wali Murid'}, kami sampaikan laporan hasil belajar ${activeSubject?.name || ''} ananda ${first.student_name} (${first.class_name}) di SMP Negeri 1 Kota Sorong: Nilai Akhir ${formatScore(first.final_score)} (${first.predicate}). Terima kasih.`,
      });
    }
  };

  useEffect(() => {
    loadData();
  }, [subjectId, classId, semesterId, academicYearId]);

  const handleSelectWaStudent = (studentId: number) => {
    const st = rows.find((r) => r.student_id === studentId);
    if (!st) return;
    setWaForm({
      ...waForm,
      student_id: studentId,
      message_body: `Yth. ${st.parent_name || 'Bapak/Ibu Wali Murid'}, informasi akademik ananda ${st.student_name} (${st.class_name}) pada mata pelajaran ${activeSubject?.name || ''}: Nilai Akhir ${formatScore(st.final_score)} (${st.predicate}, ${st.is_passed ? 'Tuntas' : 'Perlu Bimbingan'}), Kehadiran: ${st.attendance_h ?? 20} Hadir dari 20 Pertemuan. — SMP Negeri 1 Kota Sorong.`,
    });
  };

  const handleSendWa = async (e: React.FormEvent) => {
    e.preventDefault();
    const st = rows.find((r) => r.student_id === waForm.student_id);
    if (!st) return;
    const res = await apiFetch<{ wa_link: string; delivery_status: string }>('/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({
        student_id: st.student_id,
        student_name: st.student_name,
        class_name: st.class_name,
        recipient_name: st.parent_name || 'Wali Murid',
        recipient_phone: st.parent_whatsapp || '6281248100101',
        notification_type: waForm.notification_type,
        message_body: waForm.message_body,
      }),
    });
    setBanner(`Notifikasi WhatsApp untuk wali ${st.student_name} berhasil dicatat (${res.delivery_status}).`);
    loadData();
  };

  const handleCreateMonthlySchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/monthly-reports', {
      method: 'POST',
      body: JSON.stringify({
        ...schedForm,
        class_id: schedForm.class_id ? Number(schedForm.class_id) : null,
        subject_id: subjectId,
      }),
    });
    setBanner(`Jadwal laporan bulanan otomatis (${schedForm.month_label}) berhasil dibuat.`);
    loadData();
  };

  const handleDispatchSchedule = async (id: number) => {
    const res = await apiFetch<{ dispatched: number }>(`/api/monthly-reports/${id}/dispatch`, {
      method: 'POST',
    });
    setBanner(`Berhasil mengirim ${res.dispatched} laporan bulanan ke WhatsApp wali murid.`);
    loadData();
  };

  const canEditSubjectGrades = canEditSubject(user, subjectId);
  const canUploadContacts = user.role === 'admin' || user.role === 'wali_kelas' || canEditSubjectGrades;
  const canUploadGrades = canEditSubjectGrades;
  const subjectLockNotice = getSubjectAccessNotice(user, subjects, subjectId);

  const handleUploadReportsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const contactRows = raw
        .map((r) => ({
          nisn: pickCell(r, 'NISN', 'nisn'),
          parent_name: pickCell(r, 'Nama Wali Murid', 'Wali Murid', 'parent_name'),
          parent_whatsapp: pickCell(r, 'No WhatsApp Wali', 'WhatsApp Wali', 'No HP', 'parent_whatsapp'),
        }))
        .filter((r) => r.nisn && (r.parent_name || r.parent_whatsapp));

      let msgParts: string[] = [];
      if (contactRows.length > 0) {
        const resC = await apiFetch<{ updated: number; unmatched: string[] }>('/api/students/import-contacts', {
          method: 'POST',
          body: JSON.stringify({ rows: contactRows }),
        });
        msgParts.push(`${resC.updated} kontak wali diperbarui`);
      }

      if (canUploadGrades) {
        const gradeRows = raw
          .map((r) => ({
            nisn: pickCell(r, 'NISN', 'nisn'),
            full_name: pickCell(r, 'Nama Siswa', 'Nama Lengkap', 'full_name'),
            initial_score: pickNumCell(r, 'Asesmen Awal', 'initial_score'),
            midterm_score: pickNumCell(r, 'UTS', 'midterm_score'),
            final_exam_score: pickNumCell(r, 'AAS/UAS', 'AAS', 'UAS', 'final_exam_score'),
          }))
          .filter(
            (r) =>
              r.nisn &&
              (r.initial_score !== null || r.midterm_score !== null || r.final_exam_score !== null)
          );
        if (gradeRows.length > 0) {
          const resG = await apiFetch<{ updated: number }>('/api/grades/import-bulk', {
            method: 'POST',
            body: JSON.stringify({
              subject_id: subjectId,
              semester_id: semesterId,
              academic_year_id: academicYearId,
              rows: gradeRows,
            }),
          });
          msgParts.push(`${resG.updated} nilai siswa diperbarui`);
        }
      }

      setBanner(
        msgParts.length > 0
          ? `Unggah berkas selesai: ${msgParts.join(' · ')}.`
          : 'Tidak ada perubahan kontak wali atau nilai yang ditemukan pada berkas.'
      );
      loadData();
    } catch (err) {
      setBanner(`Gagal mengunggah berkas: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const passedCount = rows.filter((r) => r.is_passed === 1).length;
  const avgScore =
    rows.filter((r) => r.final_score !== null).length > 0
      ? (
          rows.filter((r) => r.final_score !== null).reduce((a, b) => a + Number(b.final_score), 0) /
          rows.filter((r) => r.final_score !== null).length
        ).toFixed(2)
      : '0.00';

  return (
    <div className="space-y-5">
      {/* Top 2-Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            onClick={() => setSubTab('print')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'print' ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Dokumen & Cetak Laporan A4 (8 Jenis)
          </button>
          <button
            onClick={() => setSubTab('whatsapp')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'whatsapp' ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Laporan Bulanan Otomatis & Notifikasi WhatsApp
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            value={classId ?? ''}
            onChange={(e) => onSelectClass(e.target.value ? Number(e.target.value) : null)}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Semua Kelas</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                Kelas {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <FileTransferBar
        title="Template & Upload Berkas Kontak WhatsApp Wali Murid & Nilai Rapor"
        formatHint="Kolom: NISN, Nama Siswa, Kelas, Nama Wali Murid, No WhatsApp Wali, Asesmen Awal, UTS, AAS/UAS"
        templateLabel="Download Template Kontak & Nilai (.xlsx)"
        uploadLabel="Upload Berkas Kontak / Nilai"
        onDownloadTemplate={() =>
          downloadParentContactsTemplateExcel(rows, activeSubject?.name || 'Mapel', activeClass?.name || 'Semua_Kelas')
        }
        onUploadFile={handleUploadReportsFile}
        canUpload={canUploadContacts}
        uploading={uploading}
        sampleRows={SAMPLE_EXAMPLES.reports_contacts}
        readOnlyNotice={subjectLockNotice}
      />

      {banner && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 no-print">
          {banner}
        </div>
      )}

      {/* ==================== PRINTABLE OFFICIAL A4 REPORTS ==================== */}
      {subTab === 'print' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                {REPORT_TYPES.map((rt) => (
                  <option key={rt.id} value={rt.id}>
                    {rt.title}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  onClick={() => setOrientation('portrait')}
                  className={`px-3 py-1 text-xs font-medium rounded ${
                    orientation === 'portrait' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  A4 Portrait
                </button>
                <button
                  onClick={() => setOrientation('landscape')}
                  className={`px-3 py-1 text-xs font-medium rounded ${
                    orientation === 'landscape' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  A4 Landscape
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() =>
                  reportType === 'profil_lulusan_pm'
                    ? exportDeepLearningExcel(dlRows, activeSubject?.name || 'Mapel', activeSemester?.name || 'Ganjil')
                    : exportRecapitulationExcel(rows, activeSubject?.name || 'Mapel', activeSemester?.name || 'Ganjil')
                }
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Download Excel
              </button>
              <button
                onClick={() =>
                  reportType === 'profil_lulusan_pm'
                    ? exportDeepLearningPDF(dlRows, {
                        subjectName: activeSubject?.name || '',
                        className: activeClass?.name || 'Semua Kelas',
                        semesterName: activeSemester?.name || 'Ganjil',
                        teacherName: activeSubject?.teacher_name || user.full_name,
                        principalName: settings.principal_name,
                        principalNip: settings.principal_nip,
                      })
                    : exportRecapitulationPDF(rows, {
                        title: REPORT_TYPES.find((r) => r.id === reportType)?.title.toUpperCase() || 'LAPORAN NILAI',
                        subjectName: activeSubject?.name || '',
                        className: activeClass?.name || 'Semua Kelas',
                        semesterName: activeSemester?.name || 'Ganjil',
                        teacherName: activeSubject?.teacher_name || user.full_name,
                        principalName: settings.principal_name,
                        principalNip: settings.principal_nip,
                        orientation,
                      })
                }
                className="px-3 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                Download PDF ({orientation === 'portrait' ? 'Portrait' : 'Landscape'})
              </button>
              <button
                onClick={() => window.print()}
                className="px-3.5 py-2 rounded-lg bg-[#17325C] hover:bg-[#1E4078] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak Sekarang
              </button>
            </div>
          </div>

          {/* Official A4 Sheet Preview */}
          <div
            className={`bg-white border border-slate-200 rounded-xl p-8 mx-auto print-container ${
              orientation === 'portrait' ? 'max-w-[820px]' : 'max-w-full'
            }`}
          >
            {/* Official Kop Surat SMP Negeri 1 Kota Sorong */}
            <div className="flex items-center gap-5 border-b-2 border-[#17325C] pb-4 mb-5">
              <img
                src="/assets/aistudio/melverse-logo_37ab4274.jpg"
                alt="Logo MelVerse SMP Negeri 1 Kota Sorong"
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-full object-cover border border-[#D97706] shrink-0"
              />
              <div className="text-center flex-1">
                <div className="text-xs font-semibold tracking-wide text-slate-600">
                  PEMERINTAH KOTA SORONG · DINAS PENDIDIKAN DAN KEBUDAYAAN
                </div>
                <div className="text-xl font-bold text-[#17325C] tracking-tight">{settings.school_name}</div>
                <div className="text-xs text-slate-600">
                  {settings.address}, {settings.city} · NPSN {settings.npsn}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-between gap-4 mb-5 text-xs">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {REPORT_TYPES.find((r) => r.id === reportType)?.title.replace(/^\d+\.\s*/, '').toUpperCase()}
                </div>
                <div className="text-slate-600 mt-0.5">
                  Tahun Pelajaran 2026/2027 · Semester {activeSemester?.name} ({activeSemester?.period_label})
                </div>
              </div>
              <div className="text-right text-slate-700">
                <div>
                  Mata Pelajaran: <span className="font-semibold">{activeSubject?.name}</span> (KKTP{' '}
                  {activeSubject?.kktp})
                </div>
                <div>
                  Kelas: <span className="font-semibold">{activeClass?.name || 'Seluruh Kelas'}</span> · Rata-rata:{' '}
                  <span className="font-mono font-semibold">{avgScore}</span> · Tuntas: {passedCount}/{rows.length}
                </div>
              </div>
            </div>

            {reportType === 'profil_lulusan_pm' ? (
              <table className="w-full text-[11px] border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-[#17325C] text-white">
                    <th className="border border-slate-300 py-1.5 px-1.5 text-center">No</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-left">Nama Siswa</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-center">Kls</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Iman</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Warga</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Kritis</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Kreatif</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Kolab</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Mandiri</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Sehat</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Komun</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Prinsip PM</th>
                    <th className="border border-slate-300 py-1.5 px-1 text-right">Pengalaman</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-right">Indeks</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-left">Predikat</th>
                  </tr>
                </thead>
                <tbody>
                  {dlRows.map((d, i) => (
                    <tr
                      key={d.student_id}
                      onClick={() => onOpenProfile(d.student_id)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="border border-slate-300 py-1 px-1.5 text-center font-mono">{i + 1}</td>
                      <td className="border border-slate-300 py-1 px-1.5 font-medium">{d.student_name}</td>
                      <td className="border border-slate-300 py-1 px-1.5 text-center">{d.class_name}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_keimanan)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_kewargaan)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_penalaran_kritis)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_kreativitas)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_kolaborasi)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_kemandirian)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_kesehatan)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.p_komunikasi)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.principles_avg)}</td>
                      <td className="border border-slate-300 py-1 px-1 text-right font-mono">{formatScore(d.experience_avg)}</td>
                      <td className="border border-slate-300 py-1 px-1.5 text-right font-mono font-bold">{formatScore(d.integrated_score)}</td>
                      <td className="border border-slate-300 py-1 px-1.5">{d.predicate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-[#17325C] text-white">
                    <th className="border border-slate-300 py-2 px-2 text-center">No</th>
                    <th className="border border-slate-300 py-2 px-2 text-left">NISN</th>
                    <th className="border border-slate-300 py-2 px-2 text-left">Nama Siswa</th>
                    <th className="border border-slate-300 py-2 px-2 text-center">Kelas</th>
                    <th className="border border-slate-300 py-2 px-2 text-right">Awal</th>
                    <th className="border border-slate-300 py-2 px-2 text-right">Tugas</th>
                    <th className="border border-slate-300 py-2 px-2 text-right">Kritis</th>
                    <th className="border border-slate-300 py-2 px-2 text-right">UH</th>
                    <th className="border border-slate-300 py-2 px-2 text-right">UTS</th>
                    <th className="border border-slate-300 py-2 px-2 text-right">AAS</th>
                    <th className="border border-slate-300 py-2 px-2 text-right">Nilai Akhir</th>
                    <th className="border border-slate-300 py-2 px-2 text-left">Predikat & Ketuntasan</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr
                      key={r.student_id}
                      onClick={() => onOpenProfile(r.student_id)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="border border-slate-300 py-1.5 px-2 text-center font-mono">{i + 1}</td>
                      <td className="border border-slate-300 py-1.5 px-2 font-mono">{r.nisn}</td>
                      <td className="border border-slate-300 py-1.5 px-2 font-medium">{r.student_name}</td>
                      <td className="border border-slate-300 py-1.5 px-2 text-center">{r.class_name}</td>
                      <td className="border border-slate-300 py-1.5 px-2 text-right font-mono">
                        {formatScore(r.initial_score)}
                      </td>
                      <td className="border border-slate-300 py-1.5 px-2 text-right font-mono">
                        {formatScore(r.assignment_avg)}
                      </td>
                      <td className="border border-slate-300 py-1.5 px-2 text-right font-mono">
                        {formatScore(r.critical_avg)}
                      </td>
                      <td className="border border-slate-300 py-1.5 px-2 text-right font-mono">
                        {formatScore(r.daily_avg)}
                      </td>
                      <td className="border border-slate-300 py-1.5 px-2 text-right font-mono">
                        {formatScore(r.midterm_score)}
                      </td>
                      <td className="border border-slate-300 py-1.5 px-2 text-right font-mono">
                        {formatScore(r.final_exam_score)}
                      </td>
                      <td className="border border-slate-300 py-1.5 px-2 text-right font-mono font-bold">
                        {formatScore(r.final_score)}
                      </td>
                      <td className="border border-slate-300 py-1.5 px-2">
                        {r.predicate} ({r.is_passed ? 'Tuntas' : 'Belum'})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* Signature Block */}
            <div className="grid grid-cols-2 gap-8 mt-10 text-xs">
              <div>
                <p>Mengetahui,</p>
                <p className="font-semibold">Kepala SMP Negeri 1 Kota Sorong</p>
                <div className="h-16" />
                <p className="font-bold underline">{settings.principal_name}</p>
                <p className="font-mono text-slate-600">NIP. {settings.principal_nip}</p>
              </div>
              <div className="text-right">
                <p>Kota Sorong, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
                <p className="font-semibold">Guru Mata Pelajaran</p>
                <div className="h-16" />
                <p className="font-bold underline">{activeSubject?.teacher_name || user.full_name}</p>
                <p className="text-slate-600">{activeSubject?.name}</p>
              </div>
            </div>

            <div className="mt-8 pt-3 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
              <span>PENILAIAN MELVERSE V.01 · SMP Negeri 1 Kota Sorong</span>
              <span className="font-medium text-[#17325C]">Created by Melsya Lilian Nanuru</span>
            </div>
          </div>
        </div>
      )}

      {/* ==================== WHATSAPP NOTIFICATIONS & MONTHLY AUTO REPORTS ==================== */}
      {subTab === 'whatsapp' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Real-Time WhatsApp Composer + Monthly Automation */}
          <div className="lg:col-span-5 space-y-5">
            <form onSubmit={handleSendWa} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 text-xs">
              <div className="flex items-center gap-2 text-emerald-800">
                <MessageCircle className="w-4 h-4" />
                <h3 className="text-sm font-bold">Kirim Notifikasi WhatsApp Real-Time</h3>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pilih Siswa & Wali Murid</label>
                <select
                  value={waForm.student_id}
                  onChange={(e) => handleSelectWaStudent(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {rows.map((r) => (
                    <option key={r.student_id} value={r.student_id}>
                      {r.student_name} ({r.class_name}) — {r.parent_whatsapp || 'No HP'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jenis Notifikasi</label>
                <select
                  value={waForm.notification_type}
                  onChange={(e) => setWaForm({ ...waForm, notification_type: e.target.value as any })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="nilai_baru">Pembaruan Nilai & Hasil Asesmen</option>
                  <option value="kehadiran">Informasi Kehadiran Siswa</option>
                  <option value="laporan_bulanan">Laporan Bulanan Perkembangan Belajar</option>
                  <option value="pendampingan">Rekomendasi Pendampingan Belajar</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Isi Pesan WhatsApp</label>
                <textarea
                  rows={4}
                  required
                  value={waForm.message_body}
                  onChange={(e) => setWaForm({ ...waForm, message_body: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg leading-relaxed"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center justify-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                Kirim Notifikasi ke Wali Murid
              </button>
            </form>

            {/* Monthly Report Automation Config */}
            <form
              onSubmit={handleCreateMonthlySchedule}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 text-xs"
            >
              <div className="flex items-center gap-2 text-[#0F294A]">
                <CalendarClock className="w-4 h-4" />
                <h3 className="text-sm font-bold">Jadwal Laporan Bulanan Otomatis</h3>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Periode Bulan</label>
                  <input
                    required
                    value={schedForm.month_label}
                    onChange={(e) => setSchedForm({ ...schedForm, month_label: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Kirim Otomatis</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={schedForm.auto_send_day}
                    onChange={(e) => setSchedForm({ ...schedForm, auto_send_day: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Target Rombongan Belajar</label>
                <select
                  value={schedForm.class_id}
                  onChange={(e) => setSchedForm({ ...schedForm, class_id: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="">Seluruh Kelas Aktif</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      Kelas {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={schedForm.include_attendance}
                    onChange={(e) => setSchedForm({ ...schedForm, include_attendance: e.target.checked })}
                  />
                  Sertakan Rekap Kehadiran (H/S/I/A)
                </label>
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={schedForm.include_scores}
                    onChange={(e) => setSchedForm({ ...schedForm, include_scores: e.target.checked })}
                  />
                  Sertakan Capaian Nilai & Predikat
                </label>
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={schedForm.include_teacher_note}
                    onChange={(e) => setSchedForm({ ...schedForm, include_teacher_note: e.target.checked })}
                  />
                  Sertakan Catatan Perkembangan Guru
                </label>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white font-semibold"
              >
                Simpan Jadwal Laporan Bulanan
              </button>
            </form>
          </div>

          {/* Right: Active Monthly Schedules & WhatsApp Delivery Log */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">
                Daftar Pengiriman Laporan Bulanan ke Wali Murid
              </h3>
              <div className="divide-y divide-slate-100 text-xs">
                {schedules.map((s) => (
                  <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-900">
                        {s.month_label} · {s.class_name ? `Kelas ${s.class_name}` : 'Semua Kelas'}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        Jadwal tanggal {s.auto_send_day} setiap bulan · Terkirim {s.dispatched_count} pesan · Terakhir:{' '}
                        {s.last_dispatched_at || 'Belum dikirim'}
                      </div>
                    </div>
                    <button
                      onClick={() => handleDispatchSchedule(s.id)}
                      className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Kirim Massal Sekarang
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">
                Riwayat Notifikasi WhatsApp Wali Murid ({waLogs.length})
              </h3>
              <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto text-xs">
                {waLogs.map((log) => (
                  <div key={log.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900">
                        {log.student_name} ({log.class_name}) → {log.recipient_name}{' '}
                        <span className="font-mono text-slate-500">+{log.recipient_phone}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-emerald-700">{log.delivery_status}</span>
                        <a
                          href={log.wa_link}
                          target="_blank"
                          rel="noreferrer"
                          className="text-teal-700 hover:underline inline-flex items-center gap-0.5 font-semibold"
                        >
                          Buka WA <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                    <p className="text-slate-600 leading-relaxed whitespace-pre-line">{log.message_body}</p>
                    <div className="text-[11px] text-slate-400">
                      Dikirim oleh {log.sent_by} · {log.created_at}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
