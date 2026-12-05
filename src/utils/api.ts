import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { SAMPLE_EXAMPLES } from './sampleExamples';
import type { FinalGradeRow } from '../types/melverse';

let inMemoryToken: string | null = null;
const inFlightWrites = new Set<Promise<unknown>>();
const autoSaveFlushers = new Set<() => Promise<void> | void>();
let unauthorizedListener: ((reason?: string) => void) | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function onUnauthorized(listener: ((reason?: string) => void) | null) {
  unauthorizedListener = listener;
}

export function registerAutoSaveFlusher(flusher: () => Promise<void> | void): () => void {
  autoSaveFlushers.add(flusher);
  return () => {
    autoSaveFlushers.delete(flusher);
  };
}

export async function flushAllAutoSaves(): Promise<void> {
  const tasks = Array.from(autoSaveFlushers).map((fn) => Promise.resolve().then(() => fn()));
  await Promise.allSettled(tasks);
  if (inFlightWrites.size > 0) {
    await Promise.allSettled(Array.from(inFlightWrites));
  }
}

export async function logoutSession(): Promise<void> {
  await flushAllAutoSaves();
  const token = inMemoryToken;
  inMemoryToken = null;
  if (token) {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {
      // Ignore network error during logout cleanup
    }
  }
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET' && !url.startsWith('/api/auth/') && inFlightWrites.size > 0) {
    await Promise.allSettled(Array.from(inFlightWrites));
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }

  const exec = async (): Promise<T> => {
    const res = await fetch(url, { ...options, headers });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      const message = errBody.error || `Permintaan gagal (${res.status})`;
      if (res.status === 401 && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/logout')) {
        inMemoryToken = null;
        if (unauthorizedListener) unauthorizedListener(message);
      }
      throw new Error(message);
    }
    return res.json() as Promise<T>;
  };

  if (method !== 'GET' && !url.startsWith('/api/auth/')) {
    const p = exec().finally(() => {
      inFlightWrites.delete(p);
    });
    inFlightWrites.add(p);
    return p;
  }

  return exec();
}

export function formatScore(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return Number(val).toFixed(2);
}

export function downloadExcelSheet(filename: string, sheetName: string, rows: Record<string, unknown>[]) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename);
}

export function downloadExcelSheetWithSample(
  filename: string,
  sheetName: string,
  rows: Record<string, unknown>[],
  sampleRows: Record<string, unknown>[]
) {
  const wb = XLSX.utils.book_new();
  const wsMain = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : sampleRows);
  XLSX.utils.book_append_sheet(wb, wsMain, sheetName.slice(0, 31));
  const wsSample = XLSX.utils.json_to_sheet(sampleRows);
  XLSX.utils.book_append_sheet(wb, wsSample, 'Contoh Pengisian');
  XLSX.writeFile(wb, filename);
}

export function downloadStudentTemplateExcel() {
  const templateRows = [
    {
      NISN: '',
      NIPD: '',
      'Nama Lengkap': '',
      'Jenis Kelamin (L/P)': 'L',
      Kelas: 'IX-A',
      'Tempat Lahir': 'Sorong',
      'Tanggal Lahir': '2012-01-15',
      Agama: 'Kristen Protestan',
      'Nama Wali Murid': '',
      'No WhatsApp Wali': '62812...',
    },
  ];
  downloadExcelSheetWithSample(
    'Template_Impor_Siswa_SMPN1_Sorong.xlsx',
    'Data Siswa',
    templateRows,
    SAMPLE_EXAMPLES.students
  );
}

export function downloadGradesTemplateExcel(students: { nisn: string; full_name: string; class_name?: string }[]) {
  const rows = students.map((s) => ({
    NISN: s.nisn,
    'Nama Siswa': s.full_name,
    Kelas: s.class_name || '',
    'Asesmen Awal': '',
    UTS: '',
    'AAS/UAS': '',
  }));
  downloadExcelSheetWithSample(
    'Template_Impor_Nilai_Melverse.xlsx',
    'Template Nilai',
    rows,
    SAMPLE_EXAMPLES.dashboard_grades
  );
}

export function exportRecapitulationExcel(rows: FinalGradeRow[], subjectName: string, semesterName: string) {
  const mapped = rows.map((r, idx) => ({
    No: idx + 1,
    NISN: r.nisn,
    'Nama Siswa': r.student_name,
    Kelas: r.class_name,
    'Asesmen Awal': r.initial_score ?? '',
    'Rata-rata Tugas (20 Pertemuan)': r.assignment_avg ?? '',
    'Penalaran Kritis': r.critical_avg ?? '',
    'Rata-rata UH': r.daily_avg ?? '',
    UTS: r.midterm_score ?? '',
    'AAS/UAS': r.final_exam_score ?? '',
    'Nilai Akhir': r.final_score !== null ? Number(r.final_score.toFixed(2)) : '',
    Predikat: r.predicate,
    Ketuntasan: r.final_score !== null ? (r.is_passed ? 'Tuntas' : 'Belum Tuntas') : 'Belum Dinilai',
    Status: r.completeness_status,
  }));
  downloadExcelSheet(
    `Rekap_Nilai_${subjectName.replace(/\s+/g, '_')}_${semesterName}_2026_2027.xlsx`,
    'Rekap Nilai',
    mapped
  );
}

export function exportRecapitulationPDF(
  rows: FinalGradeRow[],
  options: {
    title: string;
    subjectName: string;
    className: string;
    semesterName: string;
    teacherName: string;
    principalName: string;
    principalNip: string;
    orientation?: 'portrait' | 'landscape';
  }
) {
  const doc = new jsPDF({
    orientation: options.orientation || 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('PEMERINTAH KOTA SORONG · DINAS PENDIDIKAN', 14, 14);
  doc.setFontSize(14);
  doc.text('SMP NEGERI 1 KOTA SORONG', 14, 20);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${options.title} · Mata Pelajaran: ${options.subjectName} · Kelas: ${options.className} · Semester ${options.semesterName} TP 2026/2027`,
    14,
    26
  );

  autoTable(doc, {
    startY: 31,
    head: [
      [
        'No',
        'NISN',
        'Nama Siswa',
        'Kelas',
        'Awal',
        'Tugas',
        'Kritis',
        'UH',
        'UTS',
        'AAS',
        'Nilai Akhir',
        'Predikat',
        'Tuntas',
        'Status',
      ],
    ],
    body: rows.map((r, i) => [
      i + 1,
      r.nisn,
      r.student_name,
      r.class_name,
      formatScore(r.initial_score),
      formatScore(r.assignment_avg),
      formatScore(r.critical_avg),
      formatScore(r.daily_avg),
      formatScore(r.midterm_score),
      formatScore(r.final_exam_score),
      formatScore(r.final_score),
      r.predicate,
      r.final_score !== null ? (r.is_passed ? 'Tuntas' : 'Belum') : '—',
      r.completeness_status,
    ]),
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    headStyles: { fillColor: [15, 41, 74], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 140;
  const pageWidth = doc.internal.pageSize.getWidth();
  const signY = Math.min(finalY + 14, doc.internal.pageSize.getHeight() - 32);

  doc.setFontSize(8.5);
  doc.text('Mengetahui,', 18, signY);
  doc.text('Kepala SMP Negeri 1 Kota Sorong', 18, signY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(options.principalName, 18, signY + 21);
  doc.setFont('helvetica', 'normal');
  doc.text(`NIP. ${options.principalNip}`, 18, signY + 25);

  const rightX = pageWidth - 78;
  doc.text(`Kota Sorong, ${new Date().toLocaleDateString('id-ID')}`, rightX, signY);
  doc.text('Guru Mata Pelajaran', rightX, signY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(options.teacherName || 'Guru Pengampu', rightX, signY + 21);

  doc.save(`${options.title.replace(/\s+/g, '_')}_${options.className}.pdf`);
}

export function exportDeepLearningExcel(
  rows: import('../types/melverse').DeepLearningAssessmentRow[],
  subjectName: string,
  semesterName: string
) {
  const mapped = rows.map((r, idx) => ({
    No: idx + 1,
    NISN: r.nisn,
    'Nama Siswa': r.student_name,
    Kelas: r.class_name,
    'Beriman & Akhlak Mulia': r.p_keimanan ?? '',
    Kewargaan: r.p_kewargaan ?? '',
    'Penalaran Kritis': r.p_penalaran_kritis ?? '',
    Kreativitas: r.p_kreativitas ?? '',
    Kolaborasi: r.p_kolaborasi ?? '',
    Kemandirian: r.p_kemandirian ?? '',
    Kesehatan: r.p_kesehatan ?? '',
    Komunikasi: r.p_komunikasi ?? '',
    'Prinsip: Berkesadaran': r.pr_berkesadaran ?? '',
    'Prinsip: Bermakna': r.pr_bermakna ?? '',
    'Prinsip: Menggembirakan': r.pr_menggembirakan ?? '',
    'Pengalaman: Memahami': r.exp_memahami ?? '',
    'Pengalaman: Mengaplikasi': r.exp_mengaplikasi ?? '',
    'Pengalaman: Merefleksikan': r.exp_merefleksikan ?? '',
    'Rata-rata 8 Profil': r.profile_avg ?? '',
    'Rata-rata Prinsip PM': r.principles_avg ?? '',
    'Rata-rata Pengalaman': r.experience_avg ?? '',
    'Indeks Terintegrasi': r.integrated_score ?? '',
    Predikat: r.predicate,
  }));
  downloadExcelSheet(
    `Profil_Lulusan_PM_${subjectName.replace(/\s+/g, '_')}_${semesterName}_2026_2027.xlsx`,
    'Profil Lulusan & PM',
    mapped
  );
}

export function exportDeepLearningPDF(
  rows: import('../types/melverse').DeepLearningAssessmentRow[],
  options: {
    subjectName: string;
    className: string;
    semesterName: string;
    teacherName: string;
    principalName: string;
    principalNip: string;
  }
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('PEMERINTAH KOTA SORONG · DINAS PENDIDIKAN', 14, 13);
  doc.setFontSize(13);
  doc.text('SMP NEGERI 1 KOTA SORONG — PENILAIAN 8 PROFIL LULUSAN & PEMBELAJARAN MENDALAM', 14, 19);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Mata Pelajaran: ${options.subjectName} · Kelas: ${options.className} · Semester ${options.semesterName} TP 2026/2027`,
    14,
    24.5
  );

  autoTable(doc, {
    startY: 29,
    head: [
      [
        'No',
        'Nama Siswa',
        'Kls',
        'Iman',
        'Warga',
        'Kritis',
        'Kreatif',
        'Kolab',
        'Mandiri',
        'Sehat',
        'Komun',
        'Sadar',
        'Makna',
        'Gembira',
        'Paham',
        'Aplik',
        'Reflek',
        'Indeks',
        'Predikat',
      ],
    ],
    body: rows.map((r, i) => [
      i + 1,
      r.student_name,
      r.class_name,
      formatScore(r.p_keimanan),
      formatScore(r.p_kewargaan),
      formatScore(r.p_penalaran_kritis),
      formatScore(r.p_kreativitas),
      formatScore(r.p_kolaborasi),
      formatScore(r.p_kemandirian),
      formatScore(r.p_kesehatan),
      formatScore(r.p_komunikasi),
      formatScore(r.pr_berkesadaran),
      formatScore(r.pr_bermakna),
      formatScore(r.pr_menggembirakan),
      formatScore(r.exp_memahami),
      formatScore(r.exp_mengaplikasi),
      formatScore(r.exp_merefleksikan),
      formatScore(r.integrated_score),
      r.predicate,
    ]),
    styles: { fontSize: 6.5, cellPadding: 1.4 },
    headStyles: { fillColor: [23, 50, 92], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 140;
  const pageWidth = doc.internal.pageSize.getWidth();
  const signY = Math.min(finalY + 12, doc.internal.pageSize.getHeight() - 30);

  doc.setFontSize(8);
  doc.text('Kepala SMP Negeri 1 Kota Sorong', 18, signY);
  doc.setFont('helvetica', 'bold');
  doc.text(options.principalName, 18, signY + 16);
  doc.setFont('helvetica', 'normal');
  doc.text(`NIP. ${options.principalNip}`, 18, signY + 20);

  const rightX = pageWidth - 78;
  doc.text(`Kota Sorong, ${new Date().toLocaleDateString('id-ID')}`, rightX, signY);
  doc.setFont('helvetica', 'bold');
  doc.text(options.teacherName || 'Guru Mata Pelajaran', rightX, signY + 16);

  doc.save(`Profil_Lulusan_PM_${options.className}.pdf`);
}

