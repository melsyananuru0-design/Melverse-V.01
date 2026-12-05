export type UserRole = 'admin' | 'guru' | 'wali_kelas' | 'kepala_sekolah' | 'siswa';

export type NavTabId =
  | 'dashboard'
  | 'students'
  | 'teachers'
  | 'classes'
  | 'subjects'
  | 'learning_objectives'
  | 'initial_assessments'
  | 'assignments'
  | 'critical_thinking'
  | 'deep_learning'
  | 'daily_tests'
  | 'midterm'
  | 'final_exam'
  | 'grade_processing'
  | 'recapitulation'
  | 'reports'
  | 'settings';

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  email: string;
  phone: string;
  teacher_id?: number | null;
  student_id?: number | null;
  homeroom_class_id?: number | null;
  subject_ids?: number[];
}

export interface AcademicYear {
  id: number;
  year_label: string;
  is_active: number;
}

export interface Semester {
  id: number;
  academic_year_id: number;
  name: string;
  period_label: string;
  is_active: number;
}

export interface SchoolClass {
  id: number;
  name: string;
  grade_level: string;
  homeroom_teacher_id: number | null;
  homeroom_teacher_name?: string;
  academic_year_id: number;
  capacity: number;
  student_count?: number;
}

export interface Teacher {
  id: number;
  user_id: number | null;
  nip: string;
  full_name: string;
  subject_ids: number[];
  subject_names?: string[];
  homeroom_class_id: number | null;
  homeroom_class_name?: string;
  phone: string;
  email: string;
  role_title: string;
  gender?: string;
  birth_place?: string;
  birth_date?: string;
  nik?: string;
  employment_status?: string;
}

export interface Subject {
  id: number;
  code: string;
  name: string;
  kktp: number;
  teacher_id: number | null;
  teacher_name?: string;
  description: string;
}

export interface Student {
  id: number;
  nisn: string;
  nipd?: string;
  full_name: string;
  gender: 'L' | 'P';
  class_id: number;
  class_name?: string;
  parent_name: string;
  parent_whatsapp: string;
  address: string;
  birth_place?: string;
  birth_date?: string;
  nik?: string;
  religion?: string;
  login_username?: string;
  status: 'Aktif' | 'Nonaktif';
  created_at?: string;
}

export interface Meeting {
  id?: number;
  class_id: number;
  subject_id: number;
  semester_id: number;
  academic_year_id: number;
  meeting_number: number;
  topic: string;
  learning_objective?: string;
  teaching_method?: string;
  meeting_date: string;
  teacher_id?: number | null;
}

export type SubmissionStatus = 'Tepat Waktu' | 'Terlambat' | 'Belum Mengumpulkan' | 'Izin' | 'Belum Dinilai';
export type AttendanceStatus = 'H' | 'S' | 'I' | 'A';

export interface AssignmentEntry {
  id?: number;
  student_id: number;
  class_id: number;
  subject_id: number;
  semester_id: number;
  academic_year_id: number;
  meeting_number: number;
  score: number | null;
  submission_status: SubmissionStatus;
  attendance_status: AttendanceStatus;
  teacher_note: string;
  graded_at: string;
  teacher_id?: number | null;
}

export interface InitialAssessment {
  id?: number;
  student_id: number;
  nisn?: string;
  student_name?: string;
  class_id: number;
  class_name?: string;
  subject_id: number;
  semester_id: number;
  academic_year_id: number;
  score: number | null;
  diagnostic_note: string;
  assessed_at: string;
  teacher_id?: number | null;
}

export interface CriticalThinkingEntry {
  id?: number;
  student_id: number;
  nisn?: string;
  student_name?: string;
  class_id: number;
  class_name?: string;
  subject_id: number;
  semester_id: number;
  academic_year_id: number;
  activity_title: string;
  teacher_question: string;
  student_answer: string;
  accuracy_score: number;
  analysis_score: number;
  reasoning_score: number;
  expression_score: number;
  conclusion_score: number;
  average_score: number;
  category_label: string;
  assessed_at: string;
  teacher_id?: number | null;
}

export interface DailyTestEntry {
  id?: number;
  student_id: number;
  class_id: number;
  subject_id: number;
  semester_id: number;
  academic_year_id: number;
  test_index: number;
  test_name: string;
  topic: string;
  test_date: string;
  score: number | null;
  note: string;
  teacher_id?: number | null;
}

export interface MidtermOrFinalScore {
  id?: number;
  student_id: number;
  nisn?: string;
  student_name?: string;
  class_id: number;
  class_name?: string;
  subject_id: number;
  semester_id: number;
  academic_year_id: number;
  score: number | null;
  exam_date: string;
  note: string;
  teacher_id?: number | null;
}

export interface GradeWeight {
  id?: number;
  subject_id: number;
  subject_name?: string;
  academic_year_id: number;
  semester_id: number;
  w_initial: number;
  w_assignments: number;
  w_critical: number;
  w_daily: number;
  w_midterm: number;
  w_final: number;
  updated_by?: string;
  updated_at?: string;
}

export interface GradeWeightHistory {
  id: number;
  subject_id: number;
  subject_name?: string;
  semester_id: number;
  w_initial: number;
  w_assignments: number;
  w_critical: number;
  w_daily: number;
  w_midterm: number;
  w_final: number;
  changed_by: string;
  reason: string;
  changed_at: string;
}

export interface FinalGradeRow {
  id?: number;
  student_id: number;
  nisn: string;
  student_name: string;
  gender: 'L' | 'P';
  class_id: number;
  class_name: string;
  subject_id: number;
  subject_name?: string;
  kktp: number;
  semester_id: number;
  academic_year_id: number;
  initial_score: number | null;
  assignment_avg: number | null;
  assignment_count: number;
  critical_avg: number | null;
  critical_count: number;
  daily_avg: number | null;
  daily_count: number;
  midterm_score: number | null;
  final_exam_score: number | null;
  final_score: number | null;
  predicate: string;
  is_passed: number;
  completeness_status: 'LENGKAP' | 'BELUM LENGKAP';
  missing_components: string[];
  teacher_note: string;
  parent_name?: string;
  parent_whatsapp?: string;
  attendance_h?: number;
  attendance_s?: number;
  attendance_i?: number;
  attendance_a?: number;
  updated_at?: string;
}

export interface AuditLog {
  id: number;
  user_id: number | null;
  user_name: string;
  user_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  old_value: string;
  new_value: string;
  details: string;
  created_at: string;
}

export interface WhatsAppNotification {
  id: number;
  student_id: number | null;
  student_name: string;
  class_name: string;
  recipient_name: string;
  recipient_phone: string;
  notification_type: 'nilai_baru' | 'kehadiran' | 'laporan_bulanan' | 'pendampingan';
  message_body: string;
  delivery_status: 'Terkirim' | 'Menunggu Gateway' | 'Simulasi Web';
  wa_link: string;
  sent_by: string;
  created_at: string;
}

export interface MonthlyReportSchedule {
  id: number;
  month_label: string;
  class_id: number | null;
  class_name?: string;
  subject_id: number | null;
  subject_name?: string;
  auto_send_day: number;
  include_attendance: number;
  include_scores: number;
  include_teacher_note: number;
  is_enabled: number;
  last_dispatched_at: string | null;
  dispatched_count: number;
}

export interface DashboardAnalytics {
  total_students: number;
  graded_students: number;
  incomplete_students: number;
  class_average: number;
  highest_score: number;
  lowest_score: number;
  pass_percentage: number;
  needs_guidance_count: number;
  component_averages: {
    initial: number;
    assignments: number;
    critical: number;
    daily: number;
    midterm: number;
    final_exam: number;
  };
  distribution: { label: string; range: string; count: number; color: string }[];
  class_averages: { class_name: string; average: number; pass_rate: number; student_count: number }[];
  initial_vs_final: { class_name: string; initial_avg: number; final_avg: number }[];
  meeting_trend: { meeting_number: number; average: number; attendance_rate: number }[];
  top_students: FinalGradeRow[];
  guidance_students: FinalGradeRow[];
}

export interface SchoolSettings {
  school_name: string;
  npsn: string;
  address: string;
  city: string;
  principal_name: string;
  principal_nip: string;
  motto: string;
  whatsapp_auto_enabled: boolean;
  monthly_report_day: number;
}

export type GraduateProfileKey =
  | 'p_keimanan'
  | 'p_kewargaan'
  | 'p_penalaran_kritis'
  | 'p_kreativitas'
  | 'p_kolaborasi'
  | 'p_kemandirian'
  | 'p_kesehatan'
  | 'p_komunikasi';

export type DeepLearningPrinciple = 'Berkesadaran' | 'Bermakna' | 'Menggembirakan';
export type LearningExperienceStage = 'Memahami' | 'Mengaplikasi' | 'Merefleksikan';

export interface DeepLearningAssessmentRow {
  id?: number;
  student_id: number;
  nisn: string;
  student_name: string;
  gender: 'L' | 'P';
  class_id: number;
  class_name: string;
  subject_id: number;
  subject_name?: string;
  semester_id: number;
  academic_year_id: number;
  p_keimanan: number | null;
  p_kewargaan: number | null;
  p_penalaran_kritis: number | null;
  p_kreativitas: number | null;
  p_kolaborasi: number | null;
  p_kemandirian: number | null;
  p_kesehatan: number | null;
  p_komunikasi: number | null;
  pr_berkesadaran: number | null;
  pr_bermakna: number | null;
  pr_menggembirakan: number | null;
  pr_berkesadaran_note: string;
  pr_bermakna_note: string;
  pr_menggembirakan_note: string;
  exp_memahami: number | null;
  exp_mengaplikasi: number | null;
  exp_merefleksikan: number | null;
  exp_memahami_note: string;
  exp_mengaplikasi_note: string;
  exp_merefleksikan_note: string;
  profile_avg: number | null;
  principles_avg: number | null;
  experience_avg: number | null;
  integrated_score: number | null;
  predicate: string;
  integration_note: string;
  critical_thinking_ref?: number | null;
  updated_at?: string;
}

export interface DeepLearningObservation {
  id: number;
  student_id: number;
  nisn?: string;
  student_name?: string;
  class_id: number;
  class_name?: string;
  subject_id: number;
  semester_id: number;
  academic_year_id: number;
  principle_type: DeepLearningPrinciple;
  experience_stage: LearningExperienceStage;
  profile_dimensions: GraduateProfileKey[];
  score: number;
  teacher_observation: string;
  student_reflection: string;
  assessed_at: string;
}

export interface DeepLearningSummary {
  assessed_count: number;
  avg_integrated: number;
  dimensions: { key: GraduateProfileKey; label: string; average: number }[];
  principles: { key: string; label: string; average: number }[];
  experiences: { key: string; label: string; average: number }[];
}

export interface GradePublicationStatus {
  subject_id: number;
  class_id: number | null;
  semester_id: number;
  academic_year_id: number;
  is_published: boolean;
  published_classes_count?: number;
  total_classes_count?: number;
  published_by?: string;
  published_at?: string;
  unpublished_by?: string;
  unpublished_at?: string;
}

export interface StudentPublishedHistoryItem {
  id: number;
  subject_id: number;
  subject_name: string;
  published_at: string;
  published_by: string;
  final_score: number | null;
  predicate: string;
  completeness_status: string;
}

export interface BackupHistoryEntry {
  id: number;
  backup_type: 'daily_auto' | 'pre_update' | 'pre_bulk' | 'manual';
  file_name: string;
  file_path: string;
  size_bytes: number;
  row_counts_json: string;
  status: 'Berhasil' | 'Gagal';
  triggered_by: string;
  error_message: string;
  tested_at: string;
  test_status: string;
  created_at: string;
}


