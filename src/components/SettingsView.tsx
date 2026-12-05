import React, { useEffect, useState } from 'react';
import {
  Save,
  Upload,
  Download,
  Shield,
  UserPlus,
  History,
  Eye,
  ChevronUp,
  Lock,
  HardDrive,
  RefreshCw,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import { apiFetch, downloadGradesTemplateExcel } from '../utils/api';
import { pickCell, pickNumCell, readSpreadsheetRows } from '../utils/excelTransfer';
import { canEditSubject, getSubjectAccessNotice } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import type {
  AcademicYear,
  AuditLog,
  AuthUser,
  BackupHistoryEntry,
  SchoolSettings,
  Semester,
  Student,
  Subject,
  UserRole,
} from '../types/melverse';

const BACKUP_TYPE_LABEL: Record<BackupHistoryEntry['backup_type'], string> = {
  daily_auto: 'Otomatis Harian',
  pre_update: 'Pre-Update Aplikasi',
  pre_bulk: 'Pre-Bulk / Sebelum Pulih',
  manual: 'Cadangan Manual',
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsView({
  user,
  settings,
  academicYears,
  semesters,
  subjects,
  semesterId,
  academicYearId,
  onRefreshBootstrap,
}: {
  user: AuthUser;
  settings: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  subjects: Subject[];
  semesterId: number;
  academicYearId: number;
  onRefreshBootstrap: () => void;
}) {
  const isAdmin = user.role === 'admin';
  const canViewBackupHistory = user.role === 'admin' || user.role === 'kepala_sekolah';

  const [form, setForm] = useState<SchoolSettings>(settings);
  const [activeSemId, setActiveSemId] = useState(semesterId);
  const [usersList, setUsersList] = useState<
    { id: number; username: string; full_name: string; role: UserRole; email: string; is_active: number }[]
  >([]);
  const [newUser, setNewUser] = useState({
    username: '',
    password: '',
    full_name: '',
    role: 'guru' as UserRole,
    email: '',
  });
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryEntry[]>([]);
  const [backupLocation, setBackupLocation] = useState('backups/ (Direktori cadangan terpisah)');
  const [backupBusy, setBackupBusy] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<number | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [importSubjId, setImportSubjId] = useState(
    user.role === 'guru' && user.subject_ids?.length ? user.subject_ids[0] : subjects[0]?.id || 1
  );
  const [showImportSample, setShowImportSample] = useState(false);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const canUploadImport = canEditSubject(user, importSubjId);
  const importSubjectLockNotice = getSubjectAccessNotice(user, subjects, importSubjId);

  const loadAdminExtras = async () => {
    const [logs, studs] = await Promise.all([
      apiFetch<AuditLog[]>('/api/audit-logs'),
      apiFetch<Student[]>('/api/students'),
    ]);
    setAuditLogs(logs);
    setStudents(studs);
    if (canViewBackupHistory) {
      const b = await apiFetch<{ backup_location: string; history: BackupHistoryEntry[] }>('/api/backup/history');
      setBackupLocation(b.backup_location);
      setBackupHistory(b.history || []);
    }
    if (isAdmin) {
      const u = await apiFetch<any[]>('/api/users');
      setUsersList(u);
    }
  };

  useEffect(() => {
    setForm(settings);
    setActiveSemId(semesterId);
    loadAdminExtras();
  }, [settings, semesterId]);

  useEffect(() => {
    if (user.role === 'guru' && user.subject_ids?.length && !user.subject_ids.includes(importSubjId)) {
      setImportSubjId(user.subject_ids[0]);
    }
  }, [user, subjects]);

  const showMsg = (ok: boolean, text: string) => {
    setBanner({ ok, text });
    setTimeout(() => setBanner(null), 6000);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...form, active_semester_id: activeSemId }),
      });
      showMsg(true, 'Pengaturan sekolah & semester aktif berhasil disimpan.');
      onRefreshBootstrap();
    } catch (err) {
      showMsg(false, (err as Error).message);
    }
  };

  const handleCreateServerBackup = async () => {
    setBackupBusy(true);
    try {
      const created = await apiFetch<BackupHistoryEntry>('/api/backup/create', { method: 'POST' });
      showMsg(true, `Cadangan server berhasil dibuat (${created.file_name}) di folder terpisah.`);
      loadAdminExtras();
    } catch (err) {
      showMsg(false, (err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleTestRestoreBackup = async (backupId?: number) => {
    setBackupBusy(true);
    try {
      const res = await apiFetch<{ fileName: string; statusMessage: string }>('/api/backup/test-restore', {
        method: 'POST',
        body: JSON.stringify(backupId ? { backup_id: backupId } : {}),
      });
      showMsg(true, `Uji pemulihan backup ${res.fileName}: ${res.statusMessage}`);
      loadAdminExtras();
    } catch (err) {
      showMsg(false, (err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadBackupById = async (entry: BackupHistoryEntry) => {
    try {
      const snapshot = await apiFetch<Record<string, unknown>>(`/api/backup/download/${entry.id}`);
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.file_name || `Backup_Melverse_${entry.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showMsg(true, `File backup ${entry.file_name} berhasil diunduh.`);
    } catch (err) {
      showMsg(false, (err as Error).message);
    }
  };

  const handleRestoreBackupById = async (id: number) => {
    setBackupBusy(true);
    try {
      const res = await apiFetch<{ restored_file: string }>(`/api/backup/restore-by-id/${id}`, { method: 'POST' });
      setConfirmRestoreId(null);
      showMsg(true, `Database berhasil dipulihkan dari ${res.restored_file} (backup pengaman otomatis dibuat sebelumnya).`);
      onRefreshBootstrap();
      loadAdminExtras();
    } catch (err) {
      showMsg(false, (err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportBackup = async () => {
    const snapshot = await apiFetch<Record<string, unknown>>('/api/backup/export');
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Backup_Melverse_SMPN1_Sorong_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showMsg(true, 'Backup database permanen berhasil diunduh.');
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiFetch('/api/backup/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      showMsg(true, 'Database berhasil dipulihkan dari file backup JSON (cadangan pengaman otomatis dibuat sebelumnya).');
      onRefreshBootstrap();
      loadAdminExtras();
    } catch (err) {
      showMsg(false, (err as Error).message);
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadGradesExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await readSpreadsheetRows(file);
      const rows = raw.map((r) => ({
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
            subject_id: importSubjId,
            semester_id: semesterId,
            academic_year_id: academicYearId,
            rows,
          }),
        }
      );
      showMsg(
        true,
        `Impor nilai Excel: ${res.updated} siswa diperbarui, ${res.duplicates.length} duplikat terdeteksi, ${res.unmatched.length} NISN tidak cocok.`
      );
      loadAdminExtras();
    } catch (err) {
      showMsg(false, (err as Error).message);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {banner && (
        <div
          className={`px-4 py-3 rounded-lg text-xs font-medium border ${
            banner.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* School & Semester Settings (Admin & Kepala Sekolah only) */}
        {(isAdmin || user.role === 'kepala_sekolah') && (
          <form onSubmit={handleSaveSettings} className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
            <h2 className="text-base font-bold text-slate-900">Identitas Sekolah, Tahun Pelajaran & Semester</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nama Satuan Pendidikan</label>
                <input
                  disabled={!isAdmin}
                  value={form.school_name}
                  onChange={(e) => setForm({ ...form, school_name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">NPSN</label>
                <input
                  disabled={!isAdmin}
                  value={form.npsn}
                  onChange={(e) => setForm({ ...form, npsn: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Semester Aktif (2026/2027)</label>
                <select
                  disabled={!isAdmin}
                  value={activeSemId}
                  onChange={(e) => setActiveSemId(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {semesters.map((s) => (
                    <option key={s.id} value={s.id}>
                      {academicYears[0]?.year_label || '2026/2027'} · Semester {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kepala Sekolah</label>
                <input
                  disabled={!isAdmin}
                  value={form.principal_name}
                  onChange={(e) => setForm({ ...form, principal_name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">NIP Kepala Sekolah</label>
                <input
                  disabled={!isAdmin}
                  value={form.principal_nip}
                  onChange={(e) => setForm({ ...form, principal_nip: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Motto Sekolah</label>
                <input
                  disabled={!isAdmin}
                  value={form.motto}
                  onChange={(e) => setForm({ ...form, motto: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            {isAdmin && (
              <button
                type="submit"
                className="px-4 py-2.5 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white font-semibold flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Pengaturan Sekolah
              </button>
            )}
          </form>
        )}

        {/* Impor Nilai Excel (Admin, Guru, Wali Kelas) */}
        <div className={`${isAdmin || user.role === 'kepala_sekolah' ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-5 text-xs`}>
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Impor Nilai dari Excel (Validasi NISN & Anti-Duplikat)</h3>
            <p className="text-slate-600">
              Unduh template resmi yang telah berisi NISN siswa, isi nilai Asesmen Awal/UTS/AAS, lalu unggah kembali.
              Sistem otomatis mencadangkan database sebelum impor massal dijalankan.
            </p>
            <p className="text-[11px] text-slate-500">
              Format kolom: <span className="font-mono">NISN, Nama Siswa, Kelas, Asesmen Awal, UTS, AAS/UAS, Catatan Guru</span>
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <select
                value={importSubjId}
                onChange={(e) => setImportSubjId(Number(e.target.value))}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowImportSample((v) => !v)}
                className="px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold flex items-center gap-1.5"
              >
                {showImportSample ? <ChevronUp className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {showImportSample ? 'Tutup Contoh' : 'Lihat Contoh Pengisian'}
              </button>
              <button
                onClick={() => downloadGradesTemplateExcel(students)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Template Nilai Excel
              </button>
              {canUploadImport && (
                <label className="px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Upload Nilai Excel
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleUploadGradesExcel} className="hidden" />
                </label>
              )}
            </div>
            {importSubjectLockNotice && (
              <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>{importSubjectLockNotice}</span>
              </div>
            )}
            {showImportSample && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-2">
                <div className="text-[11px] font-bold text-[#7C3E1D]">
                  Contoh Pengisian Impor Nilai Excel (sheet “Contoh Pengisian” pada template):
                </div>
                <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                        {Object.keys(SAMPLE_EXAMPLES.recapitulation[0]).map((h) => (
                          <th key={h} className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap border-r border-slate-200 last:border-r-0">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {SAMPLE_EXAMPLES.recapitulation.map((row, idx) => (
                        <tr key={idx}>
                          {Object.keys(SAMPLE_EXAMPLES.recapitulation[0]).map((h) => (
                            <td key={h} className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap border-r border-slate-100 last:border-r-0">
                              {String((row as Record<string, string | number>)[h] ?? '—')}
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

          {canViewBackupHistory && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#0F294A]" />
                <h3 className="text-sm font-bold text-slate-900">Backup Cepat & Pemulihan File JSON</h3>
              </div>
              <p className="text-slate-600">
                Cadangan otomatis harian, pra-pembaruan, dan pra-perubahan massal tersimpan terpisah pada server di{' '}
                <span className="font-mono font-semibold">{backupLocation}</span>.
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {isAdmin && (
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={handleCreateServerBackup}
                    className="px-3.5 py-2 rounded-lg bg-[#0F294A] hover:bg-[#163B6B] text-white font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <HardDrive className="w-3.5 h-3.5" />
                    Buat Cadangan Server Sekarang
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Ekspor Snapshot JSON
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={backupBusy || backupHistory.length === 0}
                    onClick={() => handleTestRestoreBackup()}
                    className="px-3.5 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Uji Pemulihan Backup Terbaru
                  </button>
                )}
                {isAdmin && (
                  <label className="px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Pulihkan dari File JSON
                    <input type="file" accept=".json" onChange={handleRestoreBackup} className="hidden" />
                  </label>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Riwayat Backup Otomatis & Pemulihan Server (Admin & Kepala Sekolah) */}
      {canViewBackupHistory && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#17325C]" />
              <h3 className="text-sm font-bold text-slate-900">
                Riwayat Backup Otomatis, Lokasi Terpisah & Uji Pemulihan
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-500">{backupLocation}</span>
          </div>

          {backupHistory.length === 0 ? (
            <p className="text-slate-500">Belum ada riwayat cadangan pada server.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left">Waktu</th>
                    <th className="py-2 text-left">Jenis Backup</th>
                    <th className="py-2 text-left">Nama Berkas</th>
                    <th className="py-2 text-right">Ukuran</th>
                    <th className="py-2 text-left pl-4">Status</th>
                    <th className="py-2 text-left">Uji Pemulihan</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {backupHistory.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">{b.created_at}</td>
                      <td className="py-2 font-semibold text-slate-800">
                        {BACKUP_TYPE_LABEL[b.backup_type] || b.backup_type}
                        <div className="text-[10px] font-normal text-slate-500">{b.triggered_by}</div>
                      </td>
                      <td className="py-2 font-mono text-[11px] text-slate-700">{b.file_name}</td>
                      <td className="py-2 text-right font-mono text-slate-600">{formatBytes(b.size_bytes)}</td>
                      <td className="py-2 pl-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                            b.status === 'Berhasil' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          {b.status}
                        </span>
                      </td>
                      <td className="py-2 text-[11px] text-slate-600">
                        {b.test_status ? (
                          <div>
                            <div className="font-semibold text-emerald-700">{b.test_status}</div>
                            <div className="text-[10px] text-slate-400">{b.tested_at}</div>
                          </div>
                        ) : (
                          'Belum diuji'
                        )}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDownloadBackupById(b)}
                            className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                          >
                            Unduh
                          </button>
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                disabled={backupBusy}
                                onClick={() => handleTestRestoreBackup(b.id)}
                                className="px-2 py-1 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-800"
                              >
                                Uji Pulih
                              </button>
                              {confirmRestoreId === b.id ? (
                                <span className="inline-flex items-center gap-1 bg-amber-50 border border-amber-300 rounded px-1.5 py-0.5">
                                  <button
                                    type="button"
                                    disabled={backupBusy}
                                    onClick={() => handleRestoreBackupById(b.id)}
                                    className="px-2 py-0.5 rounded bg-red-700 text-white text-[11px] font-semibold"
                                  >
                                    Konfirmasi Pulihkan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRestoreId(null)}
                                    className="px-1.5 py-0.5 text-[11px] text-slate-600"
                                  >
                                    Batal
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={backupBusy || b.status !== 'Berhasil'}
                                  onClick={() => setConfirmRestoreId(b.id)}
                                  className="px-2 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-semibold text-amber-900 inline-flex items-center gap-1"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Pulihkan
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* User Management (Admin Only) */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-bold text-slate-900">Manajemen Akun Pengguna & Hak Akses</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(newUser) });
                setNewUser({ username: '', password: '', full_name: '', role: 'guru', email: '' });
                loadAdminExtras();
                showMsg(true, 'Akun pengguna baru berhasil dibuat.');
              } catch (err) {
                showMsg(false, (err as Error).message);
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2.5"
          >
            <input
              required
              placeholder="Username"
              value={newUser.username}
              onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
            <input
              required
              type="password"
              placeholder="Kata Sandi"
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
            <input
              required
              placeholder="Nama Lengkap"
              value={newUser.full_name}
              onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
              className="px-3 py-2 border border-slate-300 rounded-lg"
            />
            <select
              value={newUser.role}
              onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
              className="px-3 py-2 border border-slate-300 rounded-lg"
            >
              <option value="guru">Guru Mata Pelajaran</option>
              <option value="wali_kelas">Wali Kelas</option>
              <option value="kepala_sekolah">Kepala Sekolah</option>
              <option value="admin">Admin / Operator</option>
            </select>
            <button type="submit" className="px-3 py-2 rounded-lg bg-blue-700 text-white font-semibold">
              Tambah Akun
            </button>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left">Username</th>
                  <th className="py-2 text-left">Nama Lengkap</th>
                  <th className="py-2 text-left">Peran</th>
                  <th className="py-2 text-left">Status</th>
                  <th className="py-2 text-right">Kontrol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usersList.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2 font-mono text-slate-700">{u.username}</td>
                    <td className="py-2 font-semibold text-slate-900">{u.full_name}</td>
                    <td className="py-2 text-slate-600">{u.role}</td>
                    <td className="py-2">{u.is_active ? 'Aktif' : 'Nonaktif'}</td>
                    <td className="py-2 text-right">
                      {u.username !== 'admin' && (
                        <button
                          onClick={async () => {
                            await apiFetch(`/api/users/${u.id}/toggle`, { method: 'PUT' });
                            loadAdminExtras();
                          }}
                          className="text-blue-700 hover:underline font-medium"
                        >
                          {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audit Logs with before/after value diffs */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs">
        <div className="flex items-center gap-2 mb-3">
          <History className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-bold text-slate-900">
            Riwayat Perubahan Nilai & Audit Keamanan ({isAdmin ? 'Seluruh Sistem' : 'Aktivitas Nilai & Kurikulum'})
          </h3>
        </div>
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 px-2 text-left">Tanggal & Waktu</th>
                <th className="py-2 px-2 text-left">Pengguna</th>
                <th className="py-2 px-2 text-left">Aksi</th>
                <th className="py-2 px-2 text-left">Sebelum</th>
                <th className="py-2 px-2 text-left">Sesudah</th>
                <th className="py-2 px-2 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50">
                  <td className="py-2 px-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">{log.created_at}</td>
                  <td className="py-2 px-2 font-semibold text-slate-800 whitespace-nowrap">{log.user_name}</td>
                  <td className="py-2 px-2 font-mono text-[11px] text-teal-700 whitespace-nowrap">{log.action}</td>
                  <td className="py-2 px-2 font-mono text-[11px] text-slate-500 max-w-[180px] truncate" title={log.old_value}>
                    {log.old_value || '—'}
                  </td>
                  <td className="py-2 px-2 font-mono text-[11px] text-slate-700 max-w-[180px] truncate" title={log.new_value}>
                    {log.new_value || '—'}
                  </td>
                  <td className="py-2 px-2 text-slate-600">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
