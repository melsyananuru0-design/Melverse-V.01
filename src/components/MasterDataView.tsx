import React, { useEffect, useState } from 'react';
import { Plus, Search, Trash2, Edit3, Upload, Download, Eye, AlertCircle } from 'lucide-react';
import { apiFetch, downloadExcelSheet, downloadStudentTemplateExcel } from '../utils/api';
import {
  downloadClassTemplateExcel,
  downloadSubjectTemplateExcel,
  downloadTeacherTemplateExcel,
  pickCell,
  pickNumCell,
  readSpreadsheetRows,
} from '../utils/excelTransfer';
import { canEditSubject } from '../utils/permissions';
import { SAMPLE_EXAMPLES } from '../utils/sampleExamples';
import { FileTransferBar } from './FileTransferBar';
import type { AuthUser, SchoolClass, Student, Subject, Teacher } from '../types/melverse';

export function MasterDataView({
  mode,
  user,
  classes,
  teachers,
  subjects,
  semesterId,
  academicYearId,
  onRefreshBootstrap,
  onOpenProfile,
}: {
  mode: 'students' | 'teachers' | 'classes' | 'subjects';
  user: AuthUser;
  classes: SchoolClass[];
  teachers: Teacher[];
  subjects: Subject[];
  semesterId: number;
  academicYearId: number;
  onRefreshBootstrap: () => void;
  onOpenProfile: (studentId: number) => void;
}) {
  const canEditMaster = user.role === 'admin' || (mode === 'students' && user.role === 'wali_kelas');
  const canDelete = user.role === 'admin';

  // Students state
  const [students, setStudents] = useState<Student[]>([]);
  const [search, setSearch] = useState('');
  const [filterClassId, setFilterClassId] = useState<number | ''>('');
  const [studentPage, setStudentPage] = useState(1);
  const [studentPageSize, setStudentPageSize] = useState(100);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: number; label: string } | null>(null);

  // Student form modal
  const [studentModal, setStudentModal] = useState<Partial<Student> | null>(null);
  const [teacherModal, setTeacherModal] = useState<Partial<Teacher> | null>(null);
  const [classModal, setClassModal] = useState<Partial<SchoolClass> | null>(null);
  const [subjectModal, setSubjectModal] = useState<Partial<Subject> | null>(null);

  const loadStudents = async () => {
    const params = new URLSearchParams();
    if (filterClassId) params.set('class_id', String(filterClassId));
    if (search.trim()) params.set('search', search.trim());
    const rows = await apiFetch<Student[]>(`/api/students?${params.toString()}`);
    setStudents(rows);
  };

  useEffect(() => {
    if (mode === 'students') {
      setStudentPage(1);
      loadStudents();
    }
  }, [mode, filterClassId, search]);

  const totalStudentPages =
    studentPageSize === 0 ? 1 : Math.max(1, Math.ceil(students.length / studentPageSize));
  const safeStudentPage = Math.min(studentPage, totalStudentPages);
  const pagedStudents =
    studentPageSize === 0
      ? students
      : students.slice((safeStudentPage - 1) * studentPageSize, safeStudentPage * studentPageSize);

  const filteredTeachers = teachers.filter((t) => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      t.full_name.toLowerCase().includes(q) ||
      (t.nip || '').toLowerCase().includes(q) ||
      (t.nik || '').toLowerCase().includes(q) ||
      (t.employment_status || '').toLowerCase().includes(q) ||
      (t.homeroom_class_name || '').toLowerCase().includes(q)
    );
  });

  const showMsg = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentModal) return;
    try {
      if (studentModal.id) {
        await apiFetch(`/api/students/${studentModal.id}`, {
          method: 'PUT',
          body: JSON.stringify(studentModal),
        });
        showMsg('ok', 'Data siswa berhasil diperbarui.');
      } else {
        await apiFetch('/api/students', {
          method: 'POST',
          body: JSON.stringify(studentModal),
        });
        showMsg('ok', 'Siswa baru berhasil ditambahkan.');
      }
      setStudentModal(null);
      loadStudents();
      onRefreshBootstrap();
    } catch (err) {
      showMsg('err', (err as Error).message);
    }
  };

  const handleExcelStudentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const rows = raw.map((r) => ({
        nisn: pickCell(r, 'NISN', 'nisn'),
        nipd: pickCell(r, 'NIPD', 'nipd'),
        full_name: pickCell(r, 'Nama Lengkap', 'Nama Siswa', 'full_name'),
        gender: pickCell(r, 'Jenis Kelamin (L/P)', 'L/P', 'gender') || 'L',
        class_name: pickCell(r, 'Kelas', 'class_name') || 'IX-A',
        birth_place: pickCell(r, 'Tempat Lahir', 'birth_place'),
        birth_date: pickCell(r, 'Tanggal Lahir', 'birth_date'),
        religion: pickCell(r, 'Agama', 'religion'),
        parent_name: pickCell(r, 'Nama Wali Murid', 'Wali Murid', 'parent_name'),
        parent_whatsapp: pickCell(r, 'No WhatsApp Wali', 'WhatsApp Wali', 'parent_whatsapp'),
      }));
      const res = await apiFetch<{ inserted: number; duplicates: string[]; errors: string[] }>('/api/students/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      showMsg(
        'ok',
        `Impor siswa selesai: ${res.inserted} siswa masuk, ${res.duplicates.length} duplikat NISN dilewati, ${res.errors.length} baris tidak valid.`
      );
      loadStudents();
      onRefreshBootstrap();
    } catch (err) {
      showMsg('err', (err as Error).message);
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleExcelTeacherUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const rows = raw.map((r) => ({
        nip: pickCell(r, 'NIP / NIK', 'NIP', 'nip'),
        full_name: pickCell(r, 'Nama Lengkap & Gelar', 'Nama Pendidik', 'Nama Lengkap', 'full_name'),
        gender: pickCell(r, 'L/P', 'Jenis Kelamin (L/P)', 'gender'),
        birth_place: pickCell(r, 'Tempat Lahir', 'birth_place'),
        birth_date: pickCell(r, 'Tanggal Lahir', 'birth_date'),
        nik: pickCell(r, 'NIK', 'nik'),
        employment_status: pickCell(r, 'Status Kepegawaian', 'Status', 'employment_status'),
        role_title: pickCell(r, 'Jabatan', 'role_title'),
        subject_codes: pickCell(r, 'Kode Mapel Diampu', 'Mapel Diampu', 'Kode Mapel', 'subject_codes'),
        phone: pickCell(r, 'Telepon', 'HP', 'phone'),
        email: pickCell(r, 'Email', 'email'),
      }));
      const res = await apiFetch<{ inserted: number; updated: number; errors: string[] }>('/api/teachers/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      showMsg(
        'ok',
        `Impor berkas guru selesai: ${res.inserted} guru baru, ${res.updated} diperbarui, ${res.errors.length} baris dilewati.`
      );
      onRefreshBootstrap();
    } catch (err) {
      showMsg('err', (err as Error).message);
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleExcelClassUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const rows = raw.map((r) => ({
        name: pickCell(r, 'Nama Kelas', 'Kelas', 'name'),
        grade_level: pickCell(r, 'Tingkat (VII/VIII/IX)', 'Tingkat', 'grade_level'),
        capacity: pickNumCell(r, 'Kapasitas', 'capacity') ?? 36,
        homeroom_teacher_nip: pickCell(r, 'NIP Wali Kelas', 'homeroom_teacher_nip'),
      }));
      const res = await apiFetch<{ inserted: number; updated: number; errors: string[] }>('/api/classes/import', {
        method: 'POST',
        body: JSON.stringify({ rows, academic_year_id: academicYearId }),
      });
      showMsg(
        'ok',
        `Impor berkas kelas selesai: ${res.inserted} kelas baru, ${res.updated} diperbarui, ${res.errors.length} baris dilewati.`
      );
      onRefreshBootstrap();
    } catch (err) {
      showMsg('err', (err as Error).message);
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleExcelSubjectUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const raw = await readSpreadsheetRows(file);
      const rows = raw.map((r) => ({
        code: pickCell(r, 'Kode Mapel', 'Kode', 'code'),
        name: pickCell(r, 'Nama Mata Pelajaran', 'Mata Pelajaran', 'name'),
        kktp: pickNumCell(r, 'KKTP', 'kktp') ?? 75,
        teacher_nip: pickCell(r, 'NIP Guru Pengampu', 'teacher_nip'),
        description: pickCell(r, 'Ruang Lingkup', 'Deskripsi', 'description'),
      }));
      const res = await apiFetch<{ inserted: number; updated: number; errors: string[] }>('/api/subjects/import', {
        method: 'POST',
        body: JSON.stringify({ rows, semester_id: semesterId, academic_year_id: academicYearId }),
      });
      showMsg(
        'ok',
        `Impor berkas mapel selesai: ${res.inserted} mapel baru, ${res.updated} diperbarui, ${res.errors.length} baris dilewati.`
      );
      onRefreshBootstrap();
    } catch (err) {
      showMsg('err', (err as Error).message);
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    try {
      const endpoint =
        mode === 'students'
          ? `/api/students/${confirmDelete.id}`
          : mode === 'teachers'
          ? `/api/teachers/${confirmDelete.id}`
          : mode === 'classes'
          ? `/api/classes/${confirmDelete.id}`
          : `/api/subjects/${confirmDelete.id}`;
      await apiFetch(endpoint, { method: 'DELETE' });
      showMsg('ok', `${confirmDelete.label} berhasil dihapus.`);
      setConfirmDelete(null);
      if (mode === 'students') loadStudents();
      onRefreshBootstrap();
    } catch (err) {
      showMsg('err', (err as Error).message);
      setConfirmDelete(null);
    }
  };

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg text-xs font-medium border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* ==================== STUDENTS TAB ==================== */}
      {mode === 'students' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Data Induk Siswa SMP Negeri 1 Kota Sorong</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {students.length} siswa ditampilkan · Klik nama siswa untuk membuka Profil Perkembangan Akademik
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={downloadStudentTemplateExcel}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Template Excel
              </button>
              <button
                onClick={() =>
                  downloadExcelSheet(
                    'Data_Siswa_SMPN1_Kota_Sorong.xlsx',
                    'Data Siswa',
                    students.map((s, i) => ({
                      No: i + 1,
                      NISN: s.nisn,
                      NIPD: s.nipd || '',
                      'Nama Lengkap': s.full_name,
                      'L/P': s.gender,
                      Kelas: s.class_name,
                      'Tempat Lahir': s.birth_place || '',
                      'Tanggal Lahir': s.birth_date || '',
                      Agama: s.religion || '',
                      'Username Login': s.login_username || '',
                      'Wali Murid': s.parent_name,
                      'WhatsApp Wali': s.parent_whatsapp,
                    }))
                  )
                }
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Ekspor Excel
              </button>
              {user.role === 'admin' && (
                <label className="px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Impor Excel
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleExcelStudentUpload} className="hidden" />
                </label>
              )}
              {canEditMaster && (
                <button
                  onClick={() =>
                    setStudentModal({
                      nisn: '',
                      full_name: '',
                      gender: 'L',
                      class_id: classes[0]?.id || 1,
                      parent_name: '',
                      parent_whatsapp: '',
                      address: 'Kota Sorong',
                      status: 'Aktif',
                    })
                  }
                  className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Siswa
                </button>
              )}
            </div>
          </div>

          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/50">
            <FileTransferBar
              title="Template & Upload Berkas Data Siswa"
              formatHint="Kolom: NISN, NIPD, Nama Lengkap, Jenis Kelamin (L/P), Kelas, Tempat Lahir, Tanggal Lahir, Agama, Nama Wali Murid, No WhatsApp Wali"
              templateLabel="Download Template Siswa (.xlsx)"
              uploadLabel="Upload Berkas Siswa"
              onDownloadTemplate={downloadStudentTemplateExcel}
              onUploadFile={handleExcelStudentUpload}
              canUpload={user.role === 'admin'}
              uploading={uploadingFile}
              sampleRows={SAMPLE_EXAMPLES.students}
            />
          </div>

          {/* Search & Class Filter */}
          <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama siswa atau NISN..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
              />
            </div>
            <select
              value={filterClassId}
              onChange={(e) => setFilterClassId(e.target.value ? Number(e.target.value) : '')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Semua Kelas ({classes.length} Rombel)</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Kelas {c.name} ({c.student_count ?? 0})
                </option>
              ))}
            </select>
            <select
              value={studentPageSize}
              onChange={(e) => {
                setStudentPageSize(Number(e.target.value));
                setStudentPage(1);
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value={50}>50 / halaman</option>
              <option value={100}>100 / halaman</option>
              <option value={250}>250 / halaman</option>
              <option value={0}>Semua ({students.length})</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-600">
                  <th className="py-3 px-4 text-left font-semibold">No</th>
                  <th className="py-3 px-4 text-left font-semibold">NISN / NIPD</th>
                  <th className="py-3 px-4 text-left font-semibold">Nama Lengkap</th>
                  <th className="py-3 px-4 text-center font-semibold">L/P</th>
                  <th className="py-3 px-4 text-left font-semibold">Kelas</th>
                  <th className="py-3 px-4 text-left font-semibold">TTL / Agama</th>
                  <th className="py-3 px-4 text-left font-semibold">Login Siswa</th>
                  <th className="py-3 px-4 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedStudents.map((st, idx) => {
                  const rowNo = studentPageSize === 0 ? idx + 1 : (safeStudentPage - 1) * studentPageSize + idx + 1;
                  return (
                    <tr key={st.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono text-slate-500">{rowNo}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-700">
                        <div>{st.nisn}</div>
                        {st.nipd && <div className="text-[11px] text-slate-400">NIPD {st.nipd}</div>}
                      </td>
                      <td className="py-2.5 px-4">
                        <button
                          onClick={() => onOpenProfile(st.id)}
                          className="font-semibold text-[#0F294A] hover:underline text-left"
                        >
                          {st.full_name}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 text-center text-slate-600">{st.gender}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-800">{st.class_name}</td>
                      <td className="py-2.5 px-4 text-slate-600">
                        <div>
                          {st.birth_place || '—'}
                          {st.birth_date ? `, ${st.birth_date}` : ''}
                        </div>
                        {st.religion && <div className="text-[11px] text-slate-500">{st.religion}</div>}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        <span className="inline-block px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-[#0F294A] text-[11px]">
                          {st.login_username || '—'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => onOpenProfile(st.id)}
                            title="Profil Akademik"
                            className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {canEditMaster && (
                            <button
                              onClick={() => setStudentModal(st)}
                              title="Edit Siswa"
                              className="p-1.5 rounded-md border border-slate-200 text-blue-700 hover:bg-blue-50"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              onClick={() => setConfirmDelete({ id: st.id, label: `Siswa ${st.full_name}` })}
                              title="Hapus Siswa"
                              className="p-1.5 rounded-md border border-slate-200 text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {studentPageSize > 0 && students.length > studentPageSize && (
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
              <span>
                Menampilkan {(safeStudentPage - 1) * studentPageSize + 1}–
                {Math.min(safeStudentPage * studentPageSize, students.length)} dari {students.length} siswa
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeStudentPage <= 1}
                  onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded border border-slate-300 bg-white font-semibold disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <span className="px-2 font-mono">
                  Hal {safeStudentPage} / {totalStudentPages}
                </span>
                <button
                  type="button"
                  disabled={safeStudentPage >= totalStudentPages}
                  onClick={() => setStudentPage((p) => Math.min(totalStudentPages, p + 1))}
                  className="px-3 py-1.5 rounded border border-slate-300 bg-white font-semibold disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TEACHERS TAB ==================== */}
      {mode === 'teachers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Data Pendidik & Tenaga Kependidikan</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {filteredTeachers.length} dari {teachers.length} guru SMP Negeri 1 Kota Sorong · Login guru menggunakan NIP / NIK
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={teacherSearch}
                  onChange={(e) => setTeacherSearch(e.target.value)}
                  placeholder="Cari nama guru, NIP, atau status..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              {user.role === 'admin' && (
                <button
                  onClick={() =>
                    setTeacherModal({
                      nip: '',
                      full_name: '',
                      subject_ids: [],
                      homeroom_class_id: null,
                      phone: '',
                      email: '',
                      role_title: 'Guru Mata Pelajaran',
                    })
                  }
                  className="px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Guru
                </button>
              )}
            </div>
          </div>
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/50">
            <FileTransferBar
              title="Template & Upload Berkas Data Guru"
              formatHint="Kolom: NIP / NIK, Nama Lengkap & Gelar, L/P, Tempat Lahir, Tanggal Lahir, NIK, Status Kepegawaian, Jabatan, Kode Mapel Diampu, Telepon, Email"
              templateLabel="Download Template Guru (.xlsx)"
              uploadLabel="Upload Berkas Guru"
              onDownloadTemplate={downloadTeacherTemplateExcel}
              onUploadFile={handleExcelTeacherUpload}
              canUpload={user.role === 'admin'}
              uploading={uploadingFile}
              sampleRows={SAMPLE_EXAMPLES.teachers}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-3 px-4 text-left font-semibold">No</th>
                  <th className="py-3 px-4 text-left font-semibold">NIP / NIK Login</th>
                  <th className="py-3 px-4 text-left font-semibold">Nama Pendidik</th>
                  <th className="py-3 px-4 text-center font-semibold">L/P</th>
                  <th className="py-3 px-4 text-left font-semibold">Mapel Diampu</th>
                  <th className="py-3 px-4 text-left font-semibold">Status & TTL</th>
                  <th className="py-3 px-4 text-left font-semibold">Wali Kelas</th>
                  {user.role === 'admin' && <th className="py-3 px-4 text-right font-semibold">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTeachers.map((t, i) => {
                  const ownedCodes = subjects
                    .filter((s) => (t.subject_ids || []).includes(s.id))
                    .map((s) => s.code);
                  return (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-500">{i + 1}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">
                      <div>{t.nip}</div>
                      {t.nik && t.nik !== t.nip && <div className="text-[11px] text-slate-400">NIK {t.nik}</div>}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{t.full_name}</td>
                    <td className="py-2.5 px-4 text-center text-slate-600">{t.gender || '—'}</td>
                    <td className="py-2.5 px-4">
                      {ownedCodes.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {ownedCodes.map((code) => (
                            <span
                              key={code}
                              className="inline-block px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-[#17325C] font-mono text-[10px] font-semibold"
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">
                      <div className="font-medium text-slate-800">{t.employment_status || t.role_title}</div>
                      {(t.birth_place || t.birth_date) && (
                        <div className="text-[11px] text-slate-500">
                          {t.birth_place}
                          {t.birth_date ? `, ${t.birth_date}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{t.homeroom_class_name || '—'}</td>
                    {user.role === 'admin' && (
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            onClick={() => setTeacherModal(t)}
                            className="p-1.5 rounded border border-slate-200 text-blue-700 hover:bg-blue-50"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmDelete({ id: t.id, label: `Guru ${t.full_name}` })}
                            className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== CLASSES TAB ==================== */}
      {mode === 'classes' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Data Rombongan Belajar / Kelas</h2>
              <p className="text-xs text-slate-500 mt-0.5">Pengelolaan kelas dan penugasan wali kelas</p>
            </div>
            {user.role === 'admin' && (
              <button
                onClick={() => setClassModal({ name: '', grade_level: 'IX', capacity: 32, homeroom_teacher_id: null })}
                className="px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Kelas
              </button>
            )}
          </div>
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/50">
            <FileTransferBar
              title="Template & Upload Berkas Rombongan Belajar / Kelas"
              formatHint="Kolom: Nama Kelas (mis. IX-A), Tingkat (VII/VIII/IX), Kapasitas, NIP Wali Kelas"
              templateLabel="Download Template Kelas (.xlsx)"
              uploadLabel="Upload Berkas Kelas"
              onDownloadTemplate={downloadClassTemplateExcel}
              onUploadFile={handleExcelClassUpload}
              canUpload={user.role === 'admin'}
              uploading={uploadingFile}
              sampleRows={SAMPLE_EXAMPLES.classes}
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 p-5">
            {classes.map((c) => (
              <div key={c.id} className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between bg-slate-50/40">
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-[#0F294A]">Kelas {c.name}</h3>
                    <span className="text-xs font-mono text-slate-500">Tingkat {c.grade_level}</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-2">
                    Wali Kelas: <span className="font-semibold text-slate-800">{c.homeroom_teacher_name || 'Belum ditetapkan'}</span>
                  </p>
                  <p className="text-xs text-slate-600 mt-1 font-mono tabular-nums">
                    Siswa Aktif: {c.student_count ?? 0} / Kapasitas {c.capacity}
                  </p>
                </div>
                {user.role === 'admin' && (
                  <div className="flex justify-end gap-2 mt-4 pt-3 border-t border-slate-200">
                    <button
                      onClick={() => setClassModal(c)}
                      className="px-2.5 py-1.5 rounded border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => setConfirmDelete({ id: c.id, label: `Kelas ${c.name}` })}
                      className="px-2.5 py-1.5 rounded border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Hapus
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== SUBJECTS TAB ==================== */}
      {mode === 'subjects' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Mata Pelajaran & Pengaturan KKTP</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Kriteria Ketercapaian Tujuan Pembelajaran (KKTP) menentukan status ketuntasan siswa secara otomatis
              </p>
            </div>
            {user.role === 'admin' && (
              <button
                onClick={() => setSubjectModal({ code: '', name: '', kktp: 75, teacher_id: null, description: '' })}
                className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Mapel
              </button>
            )}
          </div>
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/50">
            <FileTransferBar
              title="Template & Upload Berkas Mata Pelajaran & KKTP"
              formatHint="Kolom: Kode Mapel, Nama Mata Pelajaran, KKTP (50–95), NIP Guru Pengampu, Ruang Lingkup"
              templateLabel="Download Template Mapel (.xlsx)"
              uploadLabel="Upload Berkas Mapel"
              onDownloadTemplate={downloadSubjectTemplateExcel}
              onUploadFile={handleExcelSubjectUpload}
              canUpload={user.role === 'admin' || (user.role === 'guru' && (user.subject_ids || []).length > 0)}
              uploading={uploadingFile}
              sampleRows={SAMPLE_EXAMPLES.subjects}
              readOnlyNotice={
                user.role === 'guru'
                  ? 'Guru mata pelajaran hanya dapat mengubah KKTP & detail pada mata pelajaran yang diampu.'
                  : null
              }
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-3 px-4 text-left font-semibold">Kode</th>
                  <th className="py-3 px-4 text-left font-semibold">Mata Pelajaran</th>
                  <th className="py-3 px-4 text-left font-semibold">Guru Pengampu</th>
                  <th className="py-3 px-4 text-right font-semibold">KKTP</th>
                  <th className="py-3 px-4 text-left font-semibold">Ruang Lingkup</th>
                  {(user.role === 'admin' || user.role === 'guru') && (
                    <th className="py-3 px-4 text-right font-semibold">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {subjects.map((sub) => {
                  const canEditThisSubj = canEditSubject(user, sub.id);
                  return (
                  <tr key={sub.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-700">{sub.code}</td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{sub.name}</td>
                    <td className="py-2.5 px-4 text-slate-700">{sub.teacher_name || '—'}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-amber-700">{sub.kktp}</td>
                    <td className="py-2.5 px-4 text-slate-600">{sub.description}</td>
                    {(user.role === 'admin' || user.role === 'guru') && (
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex gap-1.5">
                          {canEditThisSubj ? (
                            <button
                              onClick={() => setSubjectModal(sub)}
                              className="px-2.5 py-1 rounded border border-slate-200 text-xs font-medium text-blue-700 hover:bg-blue-50"
                            >
                              Ubah KKTP / Edit
                            </button>
                          ) : (
                            <span className="px-2.5 py-1 rounded bg-slate-100 text-[11px] font-medium text-slate-400">
                              Baca Saja
                            </span>
                          )}
                          {user.role === 'admin' && (
                            <button
                              onClick={() => setConfirmDelete({ id: sub.id, label: `Mapel ${sub.name}` })}
                              className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== MODALS ==================== */}
      {studentModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveStudent} className="bg-white rounded-xl border border-slate-200 w-full max-w-lg p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              {studentModal.id ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">NISN</label>
                <input
                  required
                  value={studentModal.nisn || ''}
                  onChange={(e) => setStudentModal({ ...studentModal, nisn: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kelas</label>
                <select
                  value={studentModal.class_id || ''}
                  onChange={(e) => setStudentModal({ ...studentModal, class_id: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nama Lengkap</label>
                <input
                  required
                  value={studentModal.full_name || ''}
                  onChange={(e) => setStudentModal({ ...studentModal, full_name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jenis Kelamin</label>
                <select
                  value={studentModal.gender || 'L'}
                  onChange={(e) => setStudentModal({ ...studentModal, gender: e.target.value as 'L' | 'P' })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="L">Laki-laki (L)</option>
                  <option value="P">Perempuan (P)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">No. WhatsApp Wali Murid</label>
                <input
                  value={studentModal.parent_whatsapp || ''}
                  onChange={(e) => setStudentModal({ ...studentModal, parent_whatsapp: e.target.value })}
                  placeholder="62812..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nama Wali Murid</label>
                <input
                  value={studentModal.parent_name || ''}
                  onChange={(e) => setStudentModal({ ...studentModal, parent_name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStudentModal(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700"
              >
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white">
                Simpan Siswa
              </button>
            </div>
          </form>
        </div>
      )}

      {teacherModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                if (teacherModal.id) {
                  await apiFetch(`/api/teachers/${teacherModal.id}`, {
                    method: 'PUT',
                    body: JSON.stringify(teacherModal),
                  });
                } else {
                  await apiFetch('/api/teachers', { method: 'POST', body: JSON.stringify(teacherModal) });
                }
                setTeacherModal(null);
                onRefreshBootstrap();
                showMsg('ok', 'Data guru berhasil disimpan.');
              } catch (err) {
                showMsg('err', (err as Error).message);
              }
            }}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-lg p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">{teacherModal.id ? 'Edit Guru' : 'Tambah Guru Baru'}</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">NIP</label>
                <input
                  required
                  value={teacherModal.nip || ''}
                  onChange={(e) => setTeacherModal({ ...teacherModal, nip: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jabatan</label>
                <input
                  value={teacherModal.role_title || ''}
                  onChange={(e) => setTeacherModal({ ...teacherModal, role_title: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nama Lengkap & Gelar</label>
                <input
                  required
                  value={teacherModal.full_name || ''}
                  onChange={(e) => setTeacherModal({ ...teacherModal, full_name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Telepon / WhatsApp</label>
                <input
                  value={teacherModal.phone || ''}
                  onChange={(e) => setTeacherModal({ ...teacherModal, phone: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input
                  value={teacherModal.email || ''}
                  onChange={(e) => setTeacherModal({ ...teacherModal, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1.5">Mata Pelajaran yang Diampu</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-2 border border-slate-200 rounded-lg bg-slate-50">
                  {subjects.map((sub) => {
                    const currentIds = teacherModal.subject_ids || [];
                    const checked = currentIds.includes(sub.id);
                    return (
                      <label key={sub.id} className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextIds = e.target.checked
                              ? Array.from(new Set([...currentIds, sub.id]))
                              : currentIds.filter((id) => id !== sub.id);
                            setTeacherModal({ ...teacherModal, subject_ids: nextIds });
                          }}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">{sub.code} · {sub.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTeacherModal(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300"
              >
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white">
                Simpan Guru
              </button>
            </div>
          </form>
        </div>
      )}

      {classModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                if (classModal.id) {
                  await apiFetch(`/api/classes/${classModal.id}`, {
                    method: 'PUT',
                    body: JSON.stringify(classModal),
                  });
                } else {
                  await apiFetch('/api/classes', {
                    method: 'POST',
                    body: JSON.stringify({ ...classModal, academic_year_id: academicYearId }),
                  });
                }
                setClassModal(null);
                onRefreshBootstrap();
                showMsg('ok', 'Data kelas berhasil disimpan.');
              } catch (err) {
                showMsg('err', (err as Error).message);
              }
            }}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">{classModal.id ? 'Edit Kelas' : 'Tambah Kelas'}</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Kelas</label>
                <input
                  required
                  value={classModal.name || ''}
                  onChange={(e) => setClassModal({ ...classModal, name: e.target.value })}
                  placeholder="IX-C"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tingkat</label>
                <select
                  value={classModal.grade_level || 'IX'}
                  onChange={(e) => setClassModal({ ...classModal, grade_level: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="VII">VII</option>
                  <option value="VIII">VIII</option>
                  <option value="IX">IX</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Wali Kelas</label>
                <select
                  value={classModal.homeroom_teacher_id || ''}
                  onChange={(e) =>
                    setClassModal({
                      ...classModal,
                      homeroom_teacher_id: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="">-- Pilih Wali Kelas --</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClassModal(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300"
              >
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white">
                Simpan Kelas
              </button>
            </div>
          </form>
        </div>
      )}

      {subjectModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                if (subjectModal.id) {
                  await apiFetch(`/api/subjects/${subjectModal.id}`, {
                    method: 'PUT',
                    body: JSON.stringify({ ...subjectModal, semester_id: semesterId, academic_year_id: academicYearId }),
                  });
                } else {
                  await apiFetch('/api/subjects', { method: 'POST', body: JSON.stringify(subjectModal) });
                }
                setSubjectModal(null);
                onRefreshBootstrap();
                showMsg('ok', 'Data mata pelajaran & KKTP diperbarui.');
              } catch (err) {
                showMsg('err', (err as Error).message);
              }
            }}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              {subjectModal.id ? 'Edit Mata Pelajaran & KKTP' : 'Tambah Mata Pelajaran'}
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kode Mapel</label>
                <input
                  required
                  value={subjectModal.code || ''}
                  onChange={(e) => setSubjectModal({ ...subjectModal, code: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nilai KKTP</label>
                <input
                  type="number"
                  min={50}
                  max={95}
                  required
                  value={subjectModal.kktp ?? 75}
                  onChange={(e) => setSubjectModal({ ...subjectModal, kktp: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nama Mata Pelajaran</label>
                <input
                  required
                  value={subjectModal.name || ''}
                  onChange={(e) => setSubjectModal({ ...subjectModal, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Guru Pengampu</label>
                <select
                  disabled={user.role === 'guru'}
                  value={subjectModal.teacher_id || ''}
                  onChange={(e) =>
                    setSubjectModal({ ...subjectModal, teacher_id: e.target.value ? Number(e.target.value) : null })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-100"
                >
                  <option value="">-- Pilih Guru --</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubjectModal(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300"
              >
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white">
                Simpan Mapel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation before deleting */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-700">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <h3 className="text-sm font-bold">Konfirmasi Penghapusan Data</h3>
            </div>
            <p className="text-xs text-slate-600">
              Anda yakin ingin menghapus <span className="font-semibold text-slate-900">{confirmDelete.label}</span>? Tindakan ini tercatat pada log audit dan tidak dapat dibatalkan.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                onClick={handleConfirmDelete}
                className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                Ya, Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
