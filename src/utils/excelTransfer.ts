import * as XLSX from 'xlsx';
import { downloadExcelSheet, downloadExcelSheetWithSample } from './api';
import { SAMPLE_EXAMPLES } from './sampleExamples';
import type {
  AssignmentEntry,
  DailyTestEntry,
  DeepLearningAssessmentRow,
  FinalGradeRow,
  GradeWeight,
  Meeting,
  Subject,
} from '../types/melverse';

export async function readSpreadsheetRows(file: File): Promise<Record<string, unknown>[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf);
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
}

export function pickCell(row: Record<string, unknown>, ...candidates: string[]): string {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    if (row[cand] !== undefined) return String(row[cand]).trim();
    const lower = cand.toLowerCase();
    const matchedKey = keys.find((k) => k.trim().toLowerCase() === lower);
    if (matchedKey !== undefined) return String(row[matchedKey]).trim();
  }
  return '';
}

export function pickNumCell(row: Record<string, unknown>, ...candidates: string[]): number | null {
  const raw = pickCell(row, ...candidates);
  if (raw === '') return null;
  const n = Number(raw.replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}

export function downloadTeacherTemplateExcel() {
  downloadExcelSheetWithSample(
    'Template_Impor_Guru_Melverse.xlsx',
    'Template Guru',
    [
      {
        'NIP / NIK': '',
        'Nama Lengkap & Gelar': '',
        'L/P': 'P',
        'Tempat Lahir': 'Sorong',
        'Tanggal Lahir': '1987-12-08',
        NIK: '',
        'Status Kepegawaian': 'PPPK',
        Jabatan: 'Guru Mata Pelajaran',
        'Kode Mapel Diampu': 'KKA, TIK',
        Telepon: '',
        Email: '',
      },
    ],
    SAMPLE_EXAMPLES.teachers
  );
}

export function downloadClassTemplateExcel() {
  downloadExcelSheetWithSample(
    'Template_Impor_Kelas_Melverse.xlsx',
    'Template Kelas',
    [
      {
        'Nama Kelas': '',
        'Tingkat (VII/VIII/IX)': 'IX',
        Kapasitas: 36,
        'NIP Wali Kelas': '',
      },
    ],
    SAMPLE_EXAMPLES.classes
  );
}

export function downloadSubjectTemplateExcel() {
  downloadExcelSheetWithSample(
    'Template_Impor_Mapel_Melverse.xlsx',
    'Template Mapel',
    [
      {
        'Kode Mapel': '',
        'Nama Mata Pelajaran': '',
        KKTP: 75,
        'NIP Guru Pengampu': '',
        'Ruang Lingkup': '',
      },
    ],
    SAMPLE_EXAMPLES.subjects
  );
}

export function downloadSimpleAssessmentTemplateExcel(
  mode: 'initial_assessments' | 'midterm' | 'final_exam',
  rows: { nisn: string; student_name: string; class_name: string; score: string; date: string; note: string }[],
  subjectName: string,
  className: string
) {
  const scoreCol =
    mode === 'initial_assessments' ? 'Nilai Asesmen Awal' : mode === 'midterm' ? 'Nilai UTS' : 'Nilai AAS/UAS';
  const label =
    mode === 'initial_assessments' ? 'Asesmen_Awal' : mode === 'midterm' ? 'UTS' : 'AAS_UAS';
  const sampleRows =
    mode === 'initial_assessments'
      ? SAMPLE_EXAMPLES.initial_assessments
      : mode === 'midterm'
      ? SAMPLE_EXAMPLES.midterm
      : SAMPLE_EXAMPLES.final_exam;

  const mapped = rows.map((r, i) => ({
    No: i + 1,
    NISN: r.nisn,
    'Nama Siswa': r.student_name,
    Kelas: r.class_name,
    [scoreCol]: r.score === '' ? '' : Number(r.score),
    Tanggal: r.date || new Date().toISOString().slice(0, 10),
    Catatan: r.note || '',
  }));

  downloadExcelSheetWithSample(
    `Template_${label}_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}.xlsx`,
    label,
    mapped,
    sampleRows
  );
}

export function downloadAssignmentsTemplateExcel(
  students: { id: number; nisn: string; full_name: string; class_name: string }[],
  assignMap: Record<string, AssignmentEntry>,
  sheetMode: 'scores' | 'attendance',
  subjectName: string,
  className: string
) {
  const mapped = students.map((st, idx) => {
    const row: Record<string, unknown> = {
      No: idx + 1,
      NISN: st.nisn,
      'Nama Siswa': st.full_name,
      Kelas: st.class_name,
    };
    for (let m = 1; m <= 20; m++) {
      const col = `P${String(m).padStart(2, '0')}`;
      const cell = assignMap[`${st.id}-${m}`];
      row[col] = sheetMode === 'scores' ? cell?.score ?? '' : cell?.attendance_status || 'H';
    }
    return row;
  });

  const prefix = sheetMode === 'scores' ? 'Template_Tugas_20_Pertemuan' : 'Template_Kehadiran_20_Pertemuan';
  downloadExcelSheetWithSample(
    `${prefix}_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}.xlsx`,
    sheetMode === 'scores' ? 'Tugas P01-P20' : 'Kehadiran P01-P20',
    mapped,
    sheetMode === 'scores' ? SAMPLE_EXAMPLES.assignments_scores : SAMPLE_EXAMPLES.assignments_attendance
  );
}

export function downloadCriticalThinkingTemplateExcel(
  students: { nisn: string; full_name: string; class_name?: string }[],
  subjectName: string,
  className: string
) {
  const today = new Date().toISOString().slice(0, 10);
  const mapped = students.map((st, idx) => ({
    No: idx + 1,
    NISN: st.nisn,
    'Nama Siswa': st.full_name,
    Kelas: st.class_name || className,
    'Judul Aktivitas': 'Diskusi Penalaran Kritis',
    'Pertanyaan Guru': 'Jelaskan langkah pemecahan masalah dan alasan logisnya',
    'Jawaban Siswa': '',
    'Ketepatan (0-100)': '',
    'Analisis (0-100)': '',
    'Alasan (0-100)': '',
    'Pendapat (0-100)': '',
    'Simpulan (0-100)': '',
    Tanggal: today,
  }));

  downloadExcelSheetWithSample(
    `Template_Penalaran_Kritis_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}.xlsx`,
    'Penalaran Kritis',
    mapped,
    SAMPLE_EXAMPLES.critical_thinking
  );
}

export function downloadDailyTestsTemplateExcel(
  students: { id: number; nisn: string; full_name: string; class_name: string }[],
  uhMap: Record<string, DailyTestEntry>,
  colCount: number,
  subjectName: string,
  className: string
) {
  const mapped = students.map((st, idx) => {
    const row: Record<string, unknown> = {
      No: idx + 1,
      NISN: st.nisn,
      'Nama Siswa': st.full_name,
      Kelas: st.class_name,
    };
    for (let u = 1; u <= colCount; u++) {
      row[`UH ${u}`] = uhMap[`${st.id}-${u}`]?.score ?? '';
    }
    return row;
  });

  downloadExcelSheetWithSample(
    `Template_Ulangan_Harian_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}.xlsx`,
    'Ulangan Harian',
    mapped,
    SAMPLE_EXAMPLES.daily_tests
  );
}

export function downloadDeepLearningTemplateExcel(
  rows: DeepLearningAssessmentRow[],
  subjectName: string,
  className: string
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
    'Catatan Integrasi': r.integration_note || '',
  }));

  downloadExcelSheetWithSample(
    `Template_8Profil_PM_${className || 'Semua_Kelas'}_${subjectName.replace(/\s+/g, '_')}.xlsx`,
    'Template 8 Profil PM',
    mapped,
    SAMPLE_EXAMPLES.deep_learning
  );
}

export function downloadGradeWeightsTemplateExcel(subjects: Subject[], currentSubjectId: number, currentWeight: GradeWeight) {
  const mapped = subjects.map((s) => {
    const isCurrent = s.id === currentSubjectId;
    return {
      'Kode Mapel': s.code,
      'Mata Pelajaran': s.name,
      'Asesmen Awal (%)': isCurrent ? currentWeight.w_initial : 5,
      'Tugas 20 Pertemuan (%)': isCurrent ? currentWeight.w_assignments : 25,
      'Penalaran Kritis (%)': isCurrent ? currentWeight.w_critical : 15,
      'Ulangan Harian (%)': isCurrent ? currentWeight.w_daily : 15,
      'UTS (%)': isCurrent ? currentWeight.w_midterm : 15,
      'AAS/UAS (%)': isCurrent ? currentWeight.w_final : 25,
      'Alasan Perubahan': 'Penyesuaian bobot kurikulum 2026/2027',
    };
  });
  downloadExcelSheetWithSample(
    'Template_Bobot_Penilaian_Melverse.xlsx',
    'Bobot Nilai',
    mapped,
    SAMPLE_EXAMPLES.grade_weights
  );
}

export function downloadRecapUploadTemplateExcel(
  rows: FinalGradeRow[],
  subjectName: string,
  className: string
) {
  const mapped = rows.map((r, i) => ({
    No: i + 1,
    NISN: r.nisn,
    'Nama Siswa': r.student_name,
    Kelas: r.class_name,
    'Asesmen Awal': r.initial_score ?? '',
    UTS: r.midterm_score ?? '',
    'AAS/UAS': r.final_exam_score ?? '',
    'Catatan Guru': r.teacher_note || '',
  }));
  downloadExcelSheetWithSample(
    `Template_Impor_Rekap_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}.xlsx`,
    'Template Rekap Nilai',
    mapped,
    SAMPLE_EXAMPLES.recapitulation
  );
}

export function downloadParentContactsTemplateExcel(
  rows: FinalGradeRow[],
  subjectName: string,
  className: string
) {
  const mapped = rows.map((r, i) => ({
    No: i + 1,
    NISN: r.nisn,
    'Nama Siswa': r.student_name,
    Kelas: r.class_name,
    'Nama Wali Murid': r.parent_name || '',
    'No WhatsApp Wali': r.parent_whatsapp || '',
    'Asesmen Awal': r.initial_score ?? '',
    UTS: r.midterm_score ?? '',
    'AAS/UAS': r.final_exam_score ?? '',
  }));
  downloadExcelSheetWithSample(
    `Template_Kontak_Wali_dan_Nilai_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}.xlsx`,
    'Kontak Wali & Nilai',
    mapped,
    SAMPLE_EXAMPLES.reports_contacts
  );
}

function buildLearningObjectivesSheetRows(rows: Meeting[]) {
  const byNum = new Map<number, Meeting>(rows.map((r) => [Number(r.meeting_number), r]));
  return Array.from({ length: 20 }, (_, i) => {
    const m = i + 1;
    const item = byNum.get(m);
    return {
      'Pertemuan Ke': m,
      'Kode Pertemuan': `P${String(m).padStart(2, '0')}`,
      Tanggal: item?.meeting_date || '',
      'Materi Pokok / Topik': item?.topic || '',
      'Tujuan Pembelajaran': item?.learning_objective || '',
      'Metode / Aktivitas': item?.teaching_method || '',
    };
  });
}

export function downloadLearningObjectivesTemplateExcel(
  rows: Meeting[],
  subjectName: string,
  className: string,
  semesterName: string
) {
  const mapped = buildLearningObjectivesSheetRows(rows);
  downloadExcelSheetWithSample(
    `Template_Tujuan_Pembelajaran_20_Pertemuan_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}_${semesterName}.xlsx`,
    'TP 20 Pertemuan',
    mapped,
    SAMPLE_EXAMPLES.learning_objectives
  );
}

export function exportLearningObjectivesExcel(
  rows: Meeting[],
  subjectName: string,
  className: string,
  semesterName: string
) {
  const mapped = buildLearningObjectivesSheetRows(rows);
  downloadExcelSheet(
    `Tujuan_Pembelajaran_20_Pertemuan_${className || 'Kelas'}_${subjectName.replace(/\s+/g, '_')}_${semesterName}.xlsx`,
    'TP 20 Pertemuan',
    mapped
  );
}
