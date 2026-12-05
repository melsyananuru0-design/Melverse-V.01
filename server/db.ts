import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'melverse.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'guru', 'wali_kelas', 'kepala_sekolah')),
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS academic_years (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      year_label TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS semesters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      period_label TEXT NOT NULL DEFAULT 'Asesmen Akhir Semester 2026',
      is_active INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      grade_level TEXT NOT NULL,
      homeroom_teacher_id INTEGER,
      academic_year_id INTEGER NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 32,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      nip TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      subject_ids_json TEXT NOT NULL DEFAULT '[]',
      homeroom_class_id INTEGER,
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      role_title TEXT DEFAULT 'Guru Mata Pelajaran',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (homeroom_class_id) REFERENCES classes(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      kktp REAL NOT NULL DEFAULT 75,
      teacher_id INTEGER,
      description TEXT DEFAULT '',
      FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nisn TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      gender TEXT NOT NULL CHECK(gender IN ('L', 'P')),
      class_id INTEGER NOT NULL,
      parent_name TEXT DEFAULT '',
      parent_whatsapp TEXT DEFAULT '',
      address TEXT DEFAULT 'Kota Sorong',
      status TEXT NOT NULL DEFAULT 'Aktif',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS meetings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      meeting_number INTEGER NOT NULL CHECK(meeting_number BETWEEN 1 AND 20),
      topic TEXT DEFAULT '',
      learning_objective TEXT DEFAULT '',
      teaching_method TEXT DEFAULT '',
      meeting_date TEXT DEFAULT '',
      teacher_id INTEGER,
      UNIQUE(class_id, subject_id, semester_id, academic_year_id, meeting_number),
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      meeting_number INTEGER NOT NULL CHECK(meeting_number BETWEEN 1 AND 20),
      score REAL,
      submission_status TEXT NOT NULL DEFAULT 'Belum Dinilai',
      attendance_status TEXT NOT NULL DEFAULT 'H' CHECK(attendance_status IN ('H', 'S', 'I', 'A')),
      teacher_note TEXT DEFAULT '',
      graded_at TEXT DEFAULT '',
      teacher_id INTEGER,
      UNIQUE(student_id, subject_id, semester_id, academic_year_id, meeting_number),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS initial_assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      score REAL,
      diagnostic_note TEXT DEFAULT '',
      assessed_at TEXT DEFAULT '',
      teacher_id INTEGER,
      UNIQUE(student_id, subject_id, semester_id, academic_year_id),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS critical_thinking (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      activity_title TEXT NOT NULL,
      teacher_question TEXT NOT NULL,
      student_answer TEXT DEFAULT '',
      accuracy_score REAL NOT NULL,
      analysis_score REAL NOT NULL,
      reasoning_score REAL NOT NULL,
      expression_score REAL NOT NULL,
      conclusion_score REAL NOT NULL,
      average_score REAL NOT NULL,
      category_label TEXT NOT NULL,
      assessed_at TEXT DEFAULT '',
      teacher_id INTEGER,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS daily_tests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      test_index INTEGER NOT NULL CHECK(test_index >= 1),
      test_name TEXT NOT NULL,
      topic TEXT DEFAULT '',
      test_date TEXT DEFAULT '',
      score REAL,
      note TEXT DEFAULT '',
      teacher_id INTEGER,
      UNIQUE(student_id, subject_id, semester_id, academic_year_id, test_index),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS midterm_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      score REAL,
      exam_date TEXT DEFAULT '',
      note TEXT DEFAULT '',
      teacher_id INTEGER,
      UNIQUE(student_id, subject_id, semester_id, academic_year_id),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS final_assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      score REAL,
      exam_date TEXT DEFAULT '',
      note TEXT DEFAULT '',
      teacher_id INTEGER,
      UNIQUE(student_id, subject_id, semester_id, academic_year_id),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grade_weights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      w_initial REAL NOT NULL DEFAULT 5,
      w_assignments REAL NOT NULL DEFAULT 25,
      w_critical REAL NOT NULL DEFAULT 15,
      w_daily REAL NOT NULL DEFAULT 15,
      w_midterm REAL NOT NULL DEFAULT 15,
      w_final REAL NOT NULL DEFAULT 25,
      updated_by TEXT DEFAULT 'Sistem',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(subject_id, academic_year_id, semester_id),
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grade_weight_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      w_initial REAL NOT NULL,
      w_assignments REAL NOT NULL,
      w_critical REAL NOT NULL,
      w_daily REAL NOT NULL,
      w_midterm REAL NOT NULL,
      w_final REAL NOT NULL,
      changed_by TEXT NOT NULL,
      reason TEXT DEFAULT '',
      changed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS final_grades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      initial_score REAL,
      assignment_avg REAL,
      critical_avg REAL,
      daily_avg REAL,
      midterm_score REAL,
      final_exam_score REAL,
      final_score REAL,
      predicate TEXT NOT NULL DEFAULT 'Belum Dinilai',
      is_passed INTEGER NOT NULL DEFAULT 0,
      completeness_status TEXT NOT NULL DEFAULT 'BELUM LENGKAP',
      missing_components_json TEXT NOT NULL DEFAULT '[]',
      teacher_note TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, subject_id, semester_id, academic_year_id),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      old_value TEXT DEFAULT '',
      new_value TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER,
      student_name TEXT NOT NULL,
      class_name TEXT DEFAULT '',
      recipient_name TEXT NOT NULL,
      recipient_phone TEXT NOT NULL,
      notification_type TEXT NOT NULL,
      message_body TEXT NOT NULL,
      delivery_status TEXT NOT NULL DEFAULT 'Terkirim',
      wa_link TEXT NOT NULL,
      sent_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS monthly_report_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month_label TEXT NOT NULL,
      class_id INTEGER,
      subject_id INTEGER,
      auto_send_day INTEGER NOT NULL DEFAULT 28,
      include_attendance INTEGER NOT NULL DEFAULT 1,
      include_scores INTEGER NOT NULL DEFAULT 1,
      include_teacher_note INTEGER NOT NULL DEFAULT 1,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      last_dispatched_at TEXT,
      dispatched_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS school_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deep_learning_assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      p_keimanan REAL,
      p_kewargaan REAL,
      p_penalaran_kritis REAL,
      p_kreativitas REAL,
      p_kolaborasi REAL,
      p_kemandirian REAL,
      p_kesehatan REAL,
      p_komunikasi REAL,
      pr_berkesadaran REAL,
      pr_bermakna REAL,
      pr_menggembirakan REAL,
      pr_berkesadaran_note TEXT DEFAULT '',
      pr_bermakna_note TEXT DEFAULT '',
      pr_menggembirakan_note TEXT DEFAULT '',
      exp_memahami REAL,
      exp_mengaplikasi REAL,
      exp_merefleksikan REAL,
      exp_memahami_note TEXT DEFAULT '',
      exp_mengaplikasi_note TEXT DEFAULT '',
      exp_merefleksikan_note TEXT DEFAULT '',
      profile_avg REAL,
      principles_avg REAL,
      experience_avg REAL,
      integrated_score REAL,
      predicate TEXT NOT NULL DEFAULT 'Belum Dinilai',
      integration_note TEXT DEFAULT '',
      teacher_id INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, subject_id, semester_id, academic_year_id),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS deep_learning_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      principle_type TEXT NOT NULL CHECK(principle_type IN ('Berkesadaran', 'Bermakna', 'Menggembirakan')),
      experience_stage TEXT NOT NULL CHECK(experience_stage IN ('Memahami', 'Mengaplikasi', 'Merefleksikan')),
      profile_dimensions_json TEXT NOT NULL DEFAULT '[]',
      score REAL NOT NULL,
      teacher_observation TEXT DEFAULT '',
      student_reflection TEXT DEFAULT '',
      assessed_at TEXT DEFAULT '',
      teacher_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );
  `);

  // Safe migration for existing databases: ensure users CHECK allows 'siswa' and students has user_id
  const userTableSql = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`)
    .get() as { sql: string } | undefined;

  if (userTableSql && !userTableSql.sql.includes("'siswa'")) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      BEGIN TRANSACTION;
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'guru', 'wali_kelas', 'kepala_sekolah', 'siswa')),
        email TEXT DEFAULT '',
        phone TEXT DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO users_new (id, username, password_hash, full_name, role, email, phone, is_active, created_at)
      SELECT id, username, password_hash, full_name, role, email, phone, is_active, created_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      COMMIT;
    `);
    db.pragma('foreign_keys = ON');
  }

  const studentCols = db.prepare(`PRAGMA table_info(students)`).all() as { name: string }[];
  const ensureStudentCol = (col: string, def: string) => {
    if (!studentCols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE students ADD COLUMN ${col} ${def};`);
    }
  };
  ensureStudentCol('user_id', 'INTEGER');
  ensureStudentCol('nipd', `TEXT DEFAULT ''`);
  ensureStudentCol('birth_place', `TEXT DEFAULT ''`);
  ensureStudentCol('birth_date', `TEXT DEFAULT ''`);
  ensureStudentCol('nik', `TEXT DEFAULT ''`);
  ensureStudentCol('religion', `TEXT DEFAULT ''`);

  const teacherCols = db.prepare(`PRAGMA table_info(teachers)`).all() as { name: string }[];
  const ensureTeacherCol = (col: string, def: string) => {
    if (!teacherCols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE teachers ADD COLUMN ${col} ${def};`);
    }
  };
  ensureTeacherCol('gender', `TEXT DEFAULT ''`);
  ensureTeacherCol('birth_place', `TEXT DEFAULT ''`);
  ensureTeacherCol('birth_date', `TEXT DEFAULT ''`);
  ensureTeacherCol('nik', `TEXT DEFAULT ''`);
  ensureTeacherCol('employment_status', `TEXT DEFAULT ''`);

  const meetingCols = db.prepare(`PRAGMA table_info(meetings)`).all() as { name: string }[];
  const ensureMeetingCol = (col: string, def: string) => {
    if (!meetingCols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE meetings ADD COLUMN ${col} ${def};`);
    }
  };
  ensureMeetingCol('learning_objective', `TEXT DEFAULT ''`);
  ensureMeetingCol('teaching_method', `TEXT DEFAULT ''`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_activity INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grade_publications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      is_published INTEGER NOT NULL DEFAULT 0,
      published_by TEXT DEFAULT '',
      published_at TEXT DEFAULT '',
      unpublished_by TEXT DEFAULT '',
      unpublished_at TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(subject_id, class_id, semester_id, academic_year_id),
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grade_publication_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      semester_id INTEGER NOT NULL,
      academic_year_id INTEGER NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('PUBLISHED', 'UNPUBLISHED')),
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      student_snapshots_json TEXT NOT NULL DEFAULT '[]',
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backup_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_type TEXT NOT NULL CHECK(backup_type IN ('daily_auto', 'pre_update', 'pre_bulk', 'manual')),
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      row_counts_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL CHECK(status IN ('Berhasil', 'Gagal')),
      triggered_by TEXT NOT NULL DEFAULT 'Sistem',
      error_message TEXT DEFAULT '',
      tested_at TEXT DEFAULT '',
      test_status TEXT DEFAULT 'Belum Diuji',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_students_class_status ON students(class_id, status);
    CREATE INDEX IF NOT EXISTS idx_students_user_id ON students(user_id);
    CREATE INDEX IF NOT EXISTS idx_final_grades_lookup ON final_grades(subject_id, semester_id, academic_year_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_assignments_lookup ON assignments(subject_id, semester_id, academic_year_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_deep_learning_lookup ON deep_learning_assessments(subject_id, semester_id, academic_year_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_grade_publications_lookup ON grade_publications(subject_id, class_id, semester_id, academic_year_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  `);
}
