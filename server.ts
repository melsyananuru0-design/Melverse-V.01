import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { db, initSchema } from './server/db.ts';
import {
  seedIfEmpty,
  syncTeacherAndStudentAccounts,
  ensureDeepLearningSeededIfEmpty,
  syncOfficialSubjects,
  syncOfficialRoster,
} from './server/seed.ts';
import {
  authMiddleware,
  getFullAuthUser,
  hashPassword,
  logAudit,
  requireRole,
  revokeSessionByToken,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import {
  buildDatabaseSnapshot,
  createServerBackup,
  ensureStartupBackups,
  readBackupPayloadById,
  restoreDatabaseFromSnapshot,
  testBackupRestoreIntegrity,
} from './server/backup.ts';
import {
  computeCriticalCategory,
  computeDeepLearningMetrics,
  getOrCreateWeight,
  recalculateAllForSubject,
  recalculateStudentFinalGrade,
} from './server/gradeEngine.ts';
import type { UserRole } from './src/types/melverse.ts';

initSchema();
seedIfEmpty();
syncOfficialSubjects();
syncOfficialRoster();
syncTeacherAndStudentAccounts();
ensureDeepLearningSeededIfEmpty();
ensureStartupBackups();

const app = express();
app.use(express.json({ limit: '15mb' }));

function assertTeacherSubjectAccess(req: AuthedRequest, res: express.Response, subjectId: number): boolean {
  if (!req.user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return false;
  }
  if (req.user.role === 'admin') return true;
  if (req.user.role === 'guru') {
    const allowed = req.user.subject_ids || [];
    if (!allowed.includes(Number(subjectId))) {
      res.status(403).json({
        error: 'Akses ditolak: Guru hanya dapat mengubah nilai dan data pada mata pelajaran yang diampu.',
      });
      return false;
    }
  }
  return true;
}

// CSRF / Origin check for state-changing requests if needed (Bearer auth already mitigates CSRF)
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', app: 'PENILAIAN MELVERSE V.01' });
});

// ==================== AUTH, RATE LIMITING & SESSION SECURITY ====================

const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const LOGIN_LOCK_MS = 5 * 60 * 1000; // 5 minutes lockout

const loginAttempts = new Map<string, { count: number; firstAttemptAt: number; lockedUntil: number }>();

function getClientKey(req: express.Request, identifier: string): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return `${ip}::${identifier.trim().toLowerCase()}`;
}

function checkLoginRateLimit(req: express.Request, identifier: string): { blocked: boolean; retrySeconds: number } {
  const key = getClientKey(req, identifier);
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry) return { blocked: false, retrySeconds: 0 };
  if (entry.lockedUntil > now) {
    return { blocked: true, retrySeconds: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  if (now - entry.firstAttemptAt > LOGIN_WINDOW_MS) {
    loginAttempts.delete(key);
    return { blocked: false, retrySeconds: 0 };
  }
  return { blocked: false, retrySeconds: 0 };
}

function recordLoginFailure(req: express.Request, identifier: string): { lockedNow: boolean } {
  const key = getClientKey(req, identifier);
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.firstAttemptAt > LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAttemptAt: now, lockedUntil: 0 });
    return { lockedNow: false };
  }
  entry.count += 1;
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    entry.lockedUntil = now + LOGIN_LOCK_MS;
    return { lockedNow: true };
  }
  return { lockedNow: false };
}

function clearLoginFailures(req: express.Request, identifier: string): void {
  loginAttempts.delete(getClientKey(req, identifier));
}

app.get('/api/auth/status', (_req, res) => {
  const adminUser = db
    .prepare(`SELECT id, password_hash FROM users WHERE username = 'admin'`)
    .get() as { id: number; password_hash: string | null } | undefined;
  const envConfigured = Boolean(process.env.MELVERSE_ADMIN_PASSCODE && process.env.MELVERSE_ADMIN_PASSCODE.trim());
  const initialized = Boolean(adminUser?.password_hash) || envConfigured;
  // Never expose admin usernames, accounts, NIPs, or credential hints on public endpoints
  res.json({ initialized });
});

app.post('/api/auth/setup', (req, res) => {
  const envPass = process.env.MELVERSE_ADMIN_PASSCODE?.trim();
  const adminUser = db
    .prepare(`SELECT id, password_hash FROM users WHERE username = 'admin'`)
    .get() as { id: number; password_hash: string | null } | undefined;

  if (adminUser?.password_hash || envPass) {
    res.status(403).json({ error: 'Sistem sudah diaktivasi. Silakan masuk dengan kata sandi Anda.' });
    return;
  }

  const { password } = req.body as { password?: string };
  if (!password || typeof password !== 'string' || password.trim().length < 6) {
    res.status(400).json({ error: 'Kata sandi aktivasi minimal 6 karakter.' });
    return;
  }

  const hashed = hashPassword(password.trim());
  const tx = db.transaction(() => {
    db.prepare(`UPDATE users SET password_hash = ? WHERE password_hash IS NULL`).run(hashed);
  });
  tx();

  const loginTarget = db
    .prepare(`SELECT id, username, role FROM users WHERE username = 'admin'`)
    .get() as { id: number; username: string; role: UserRole };

  const user = getFullAuthUser(loginTarget.id)!;
  const token = signToken(loginTarget);
  logAudit(user, 'ACTIVATE_SYSTEM', 'users', loginTarget.id, '', 'Activated', 'Aktivasi kata sandi awal sistem');
  res.json({ token, user });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password, portal } = req.body as {
    username?: string;
    password?: string;
    portal?: 'admin' | 'guru' | 'siswa';
  };
  if (!username || !password) {
    res.status(400).json({ error: 'Username/NISN dan kata sandi wajib diisi.' });
    return;
  }

  const cleanIdent = username.trim();
  const limitStatus = checkLoginRateLimit(req, cleanIdent);
  if (limitStatus.blocked) {
    logAudit(undefined, 'LOGIN_BLOCKED', 'security', cleanIdent, '', 'Blocked', `Percobaan login melebihi batas pada jalur ${portal || 'umum'}`);
    res.status(429).json({
      error: `Terlalu banyak percobaan masuk yang gagal. Silakan coba lagi dalam ${Math.ceil(limitStatus.retrySeconds / 60)} menit.`,
    });
    return;
  }

  let u = db
    .prepare(`SELECT id, username, password_hash, role, is_active FROM users WHERE LOWER(username) = LOWER(?)`)
    .get(cleanIdent) as
    | { id: number; username: string; password_hash: string | null; role: UserRole; is_active: number }
    | undefined;

  // Support student login via NISN as well as username
  if (!u && (portal === 'siswa' || !portal)) {
    u = db
      .prepare(
        `SELECT u.id, u.username, u.password_hash, u.role, u.is_active
         FROM students s
         JOIN users u ON s.user_id = u.id
         WHERE s.nisn = ?`
      )
      .get(cleanIdent) as
      | { id: number; username: string; password_hash: string | null; role: UserRole; is_active: number }
      | undefined;
  }

  if (!u || !u.is_active) {
    recordLoginFailure(req, cleanIdent);
    res.status(401).json({ error: 'Kredensial tidak valid atau akun tidak aktif.' });
    return;
  }

  const envPass = process.env.MELVERSE_ADMIN_PASSCODE?.trim();
  const isEnvAdminMatch = u.username === 'admin' && envPass && password === envPass;
  const isHashMatch = u.password_hash ? verifyPassword(password, u.password_hash) : false;

  if (!isEnvAdminMatch && !isHashMatch) {
    const fail = recordLoginFailure(req, cleanIdent);
    logAudit(undefined, 'LOGIN_FAILED', 'security', u.username, '', fail.lockedNow ? 'Locked' : 'Failed', `Percobaan sandi gagal pada jalur ${portal || 'umum'}`);
    res.status(fail.lockedNow ? 429 : 401).json({
      error: fail.lockedNow
        ? 'Terlalu banyak percobaan masuk yang salah. Akses dikunci sementara selama 5 menit.'
        : 'Kredensial masuk tidak sesuai.',
    });
    return;
  }

  // Strict portal isolation: never leak admin info in student/guru error responses
  if (portal === 'siswa' && u.role !== 'siswa') {
    res.status(403).json({
      error: 'Akses ditolak: Gunakan akun siswa yang terdaftar.',
    });
    return;
  }
  if (portal === 'guru' && !['guru', 'wali_kelas', 'kepala_sekolah'].includes(u.role)) {
    res.status(403).json({
      error: 'Akses ditolak: Portal ini khusus untuk pendidik dan wali kelas.',
    });
    return;
  }
  if (portal === 'admin' && !['admin', 'kepala_sekolah', 'wali_kelas'].includes(u.role)) {
    res.status(403).json({
      error: 'Akses ditolak: Portal ini khusus untuk administrator resmi.',
    });
    return;
  }
  if ((portal === 'admin' || portal === 'guru') && u.role === 'siswa') {
    res.status(403).json({
      error: 'Akses ditolak: Akun siswa hanya dapat masuk melalui Portal Siswa.',
    });
    return;
  }

  const user = getFullAuthUser(u.id);
  if (!user) {
    res.status(401).json({ error: 'Gagal memuat profil pengguna.' });
    return;
  }

  clearLoginFailures(req, cleanIdent);
  const token = signToken({ id: u.id, username: u.username, role: u.role });
  logAudit(user, 'LOGIN', 'users', u.id, '', 'Signed In', `${user.full_name} masuk ke portal ${portal || u.role}`);
  res.json({ token, user });
});

app.post('/api/auth/logout', authMiddleware, (req: AuthedRequest, res) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    revokeSessionByToken(authHeader.slice(7).trim());
  }
  logAudit(req.user, 'LOGOUT', 'users', req.user?.id || 0, 'Signed In', 'Signed Out', `${req.user?.full_name || 'Pengguna'} keluar dari sistem`);
  res.json({ success: true });
});

app.post('/api/auth/change-password', authMiddleware, (req: AuthedRequest, res) => {
  const { current_password, new_password } = req.body as { current_password?: string; new_password?: string };
  if (!current_password || !new_password || new_password.trim().length < 6) {
    res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
    return;
  }
  const u = db.prepare(`SELECT id, password_hash FROM users WHERE id = ?`).get(req.user!.id) as
    | { id: number; password_hash: string | null }
    | undefined;
  if (!u || !u.password_hash || !verifyPassword(current_password, u.password_hash)) {
    res.status(401).json({ error: 'Kata sandi saat ini tidak sesuai.' });
    return;
  }
  db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(new_password.trim()), req.user!.id);
  logAudit(req.user, 'CHANGE_PASSWORD', 'users', req.user!.id, '', 'Changed', 'Pengguna memperbarui kata sandi');
  res.json({ success: true });
});

app.get('/api/auth/me', authMiddleware, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ==================== BOOTSTRAP & MASTER DATA ====================

app.get('/api/bootstrap', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (_req, res) => {
  const academic_years = db.prepare(`SELECT * FROM academic_years ORDER BY id DESC`).all();
  const semesters = db.prepare(`SELECT * FROM semesters ORDER BY id ASC`).all();
  const classes = db
    .prepare(
      `SELECT c.*, t.full_name as homeroom_teacher_name,
        (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'Aktif') as student_count
       FROM classes c
       LEFT JOIN teachers t ON c.homeroom_teacher_id = t.id
       ORDER BY c.name ASC`
    )
    .all();
  const subjects = db
    .prepare(
      `SELECT s.*, t.full_name as teacher_name
       FROM subjects s
       LEFT JOIN teachers t ON s.teacher_id = t.id
       ORDER BY s.name ASC`
    )
    .all();
  const teachersRaw = db
    .prepare(
      `SELECT t.*, c.name as homeroom_class_name
       FROM teachers t
       LEFT JOIN classes c ON t.homeroom_class_id = c.id
       ORDER BY t.full_name ASC`
    )
    .all() as {
    id: number;
    user_id: number | null;
    nip: string;
    full_name: string;
    subject_ids_json: string;
    homeroom_class_id: number | null;
    homeroom_class_name: string | null;
    phone: string;
    email: string;
    role_title: string;
  }[];
  const teachers = teachersRaw.map((t) => {
    const sidSet = new Set<number>();
    try {
      const parsed = JSON.parse(t.subject_ids_json || '[]');
      if (Array.isArray(parsed)) {
        parsed.forEach((v) => {
          const n = Number(v);
          if (Number.isInteger(n) && n > 0) sidSet.add(n);
        });
      }
    } catch {
      // ignore
    }
    for (const sub of subjects as { id: number; teacher_id: number | null }[]) {
      if (sub.teacher_id === t.id) sidSet.add(Number(sub.id));
    }
    return {
      ...t,
      subject_ids: Array.from(sidSet).sort((a, b) => a - b),
    };
  });

  const settingsRows = db.prepare(`SELECT key, value FROM school_settings`).all() as {
    key: string;
    value: string;
  }[];
  const settingsMap: Record<string, string> = {};
  for (const r of settingsRows) settingsMap[r.key] = r.value;

  res.json({
    academic_years,
    semesters,
    classes,
    subjects,
    teachers,
    settings: {
      school_name: settingsMap.school_name || 'SMP NEGERI 1 KOTA SORONG',
      npsn: settingsMap.npsn || '60400342',
      address: settingsMap.address || 'Kota Sorong',
      city: settingsMap.city || 'Kota Sorong, Papua Barat Daya',
      principal_name: settingsMap.principal_name || 'Drs. Markus Rumabar, M.Pd.',
      principal_nip: settingsMap.principal_nip || '196805141994121002',
      motto: settingsMap.motto || 'Mengukur Proses, Menghargai Perkembangan, Mewujudkan Prestasi.',
      whatsapp_auto_enabled: settingsMap.whatsapp_auto_enabled === 'true',
      monthly_report_day: Number(settingsMap.monthly_report_day || 28),
    },
  });
});

// ==================== DASHBOARD ANALYTICS ====================

app.get('/api/dashboard', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req: AuthedRequest, res) => {
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;
  const classId = req.query.class_id ? Number(req.query.class_id) : null;
  const subjectId = req.query.subject_id ? Number(req.query.subject_id) : 1;

  // Ensure final_grades exist for active students using batched NOT EXISTS inside a transaction
  const missingStudents = db
    .prepare(
      `SELECT s.id, s.class_id FROM students s
       WHERE s.status = 'Aktif'
         AND NOT EXISTS (
           SELECT 1 FROM final_grades fg
           WHERE fg.student_id = s.id AND fg.subject_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ?
         )`
    )
    .all(subjectId, semesterId, academicYearId) as { id: number; class_id: number }[];
  if (missingStudents.length > 0) {
    const initMissingTx = db.transaction(() => {
      for (const st of missingStudents) {
        recalculateStudentFinalGrade(st.id, st.class_id, subjectId, semesterId, academicYearId);
      }
    });
    initMissingTx();
  }

  let whereClause = `WHERE fg.subject_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ? AND s.status = 'Aktif'`;
  const params: (number | string)[] = [subjectId, semesterId, academicYearId];
  if (classId) {
    whereClause += ` AND fg.class_id = ?`;
    params.push(classId);
  }

  const rows = db
    .prepare(
      `SELECT fg.*, s.nisn, s.full_name as student_name, s.gender, c.name as class_name, sub.name as subject_name, sub.kktp
       FROM final_grades fg
       JOIN students s ON fg.student_id = s.id
       JOIN classes c ON fg.class_id = c.id
       JOIN subjects sub ON fg.subject_id = sub.id
       ${whereClause}
       ORDER BY COALESCE(fg.final_score, -1) DESC, s.full_name ASC`
    )
    .all(...params) as any[];

  const totalStudents = rows.length;
  const scoredRows = rows.filter((r) => r.final_score !== null && r.final_score !== undefined);
  const gradedStudents = rows.filter((r) => r.completeness_status === 'LENGKAP').length;
  const incompleteStudents = rows.filter((r) => r.completeness_status === 'BELUM LENGKAP').length;

  const scores = scoredRows.map((r) => Number(r.final_score));
  const classAvg = scores.length > 0 ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)) : 0;
  const highestScore = scores.length > 0 ? Math.max(...scores) : 0;
  const lowestScore = scores.length > 0 ? Math.min(...scores) : 0;
  const passedCount = scoredRows.filter((r) => r.is_passed === 1).length;
  const passPercentage = scoredRows.length > 0 ? Number(((passedCount / scoredRows.length) * 100).toFixed(1)) : 0;
  const needsGuidanceCount = scoredRows.filter((r) => !r.is_passed || Number(r.final_score) < 70).length;

  const avgField = (key: string) => {
    const vals = rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined).map(Number);
    return vals.length > 0 ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)) : 0;
  };

  const distribution = [
    {
      label: 'Sangat Baik',
      range: '90–100',
      count: scoredRows.filter((r) => r.final_score >= 90).length,
      color: '#0D9488',
    },
    {
      label: 'Baik',
      range: '80–89.99',
      count: scoredRows.filter((r) => r.final_score >= 80 && r.final_score < 90).length,
      color: '#0F294A',
    },
    {
      label: 'Cukup',
      range: '70–79.99',
      count: scoredRows.filter((r) => r.final_score >= 70 && r.final_score < 80).length,
      color: '#C59B27',
    },
    {
      label: 'Perlu Bimbingan',
      range: '< 70',
      count: scoredRows.filter((r) => r.final_score < 70).length,
      color: '#DC2626',
    },
  ];

  // Class averages across all classes for this subject
  const classAvgRows = db
    .prepare(
      `SELECT c.name as class_name,
        ROUND(AVG(fg.final_score), 2) as average,
        COUNT(fg.id) as student_count,
        ROUND(AVG(CASE WHEN fg.is_passed = 1 THEN 100.0 ELSE 0.0 END), 1) as pass_rate,
        ROUND(AVG(fg.initial_score), 2) as initial_avg,
        ROUND(AVG(fg.final_exam_score), 2) as final_exam_avg
       FROM final_grades fg
       JOIN classes c ON fg.class_id = c.id
       JOIN students s ON fg.student_id = s.id
       WHERE fg.subject_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ? AND s.status = 'Aktif' AND fg.final_score IS NOT NULL
       GROUP BY c.id
       ORDER BY c.name ASC`
    )
    .all(subjectId, semesterId, academicYearId) as any[];

  // Meeting trend 1..20
  const meetingTrendParams: (number | string)[] = [subjectId, semesterId, academicYearId];
  let meetingWhere = `WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ?`;
  if (classId) {
    meetingWhere += ` AND class_id = ?`;
    meetingTrendParams.push(classId);
  }
  const meetingRows = db
    .prepare(
      `SELECT meeting_number,
        ROUND(AVG(CASE WHEN score IS NOT NULL THEN score END), 2) as average,
        ROUND(AVG(CASE WHEN attendance_status = 'H' THEN 100.0 ELSE 0.0 END), 1) as attendance_rate
       FROM assignments
       ${meetingWhere}
       GROUP BY meeting_number
       ORDER BY meeting_number ASC`
    )
    .all(...meetingTrendParams) as any[];

  const mapRow = (r: any) => ({
    ...r,
    missing_components: (() => {
      try {
        return JSON.parse(r.missing_components_json || '[]');
      } catch {
        return [];
      }
    })(),
  });

  const topStudents = scoredRows.slice(0, 5).map(mapRow);
  const guidanceStudents = scoredRows
    .filter((r) => !r.is_passed || Number(r.final_score) < 75)
    .sort((a, b) => Number(a.final_score) - Number(b.final_score))
    .slice(0, 5)
    .map(mapRow);

  res.json({
    total_students: totalStudents,
    graded_students: gradedStudents,
    incomplete_students: incompleteStudents,
    class_average: classAvg,
    highest_score: highestScore,
    lowest_score: lowestScore,
    pass_percentage: passPercentage,
    needs_guidance_count: needsGuidanceCount,
    component_averages: {
      initial: avgField('initial_score'),
      assignments: avgField('assignment_avg'),
      critical: avgField('critical_avg'),
      daily: avgField('daily_avg'),
      midterm: avgField('midterm_score'),
      final_exam: avgField('final_exam_score'),
    },
    distribution,
    class_averages: classAvgRows.map((c) => ({
      class_name: c.class_name,
      average: c.average ?? 0,
      pass_rate: c.pass_rate ?? 0,
      student_count: c.student_count ?? 0,
    })),
    initial_vs_final: classAvgRows.map((c) => ({
      class_name: c.class_name,
      initial_avg: c.initial_avg ?? 0,
      final_avg: c.final_exam_avg ?? c.average ?? 0,
    })),
    meeting_trend: meetingRows.map((m) => ({
      meeting_number: m.meeting_number,
      average: m.average ?? 0,
      attendance_rate: m.attendance_rate ?? 100,
    })),
    top_students: topStudents,
    guidance_students: guidanceStudents,
  });
});

// ==================== STUDENTS CRUD & EXCEL IMPORT ====================

app.get('/api/students', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const classId = req.query.class_id ? Number(req.query.class_id) : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  let sql = `SELECT s.*, c.name as class_name, u.username as login_username
    FROM students s
    JOIN classes c ON s.class_id = c.id
    LEFT JOIN users u ON s.user_id = u.id
    WHERE 1=1`;
  const params: (string | number)[] = [];
  if (classId) {
    sql += ` AND s.class_id = ?`;
    params.push(classId);
  }
  if (search) {
    sql += ` AND (s.full_name LIKE ? OR s.nisn LIKE ? OR s.nipd LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  sql += ` ORDER BY c.name ASC, s.full_name ASC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

app.post('/api/students', authMiddleware, requireRole('admin', 'wali_kelas'), (req: AuthedRequest, res) => {
  const { nisn, full_name, gender, class_id, parent_name, parent_whatsapp, address } = req.body;
  if (!nisn || !full_name || !class_id) {
    res.status(400).json({ error: 'NISN, Nama Lengkap, dan Kelas wajib diisi.' });
    return;
  }
  const cleanNisn = String(nisn).trim();
  const dup = db.prepare(`SELECT id FROM students WHERE nisn = ?`).get(cleanNisn);
  if (dup) {
    res.status(409).json({ error: `NISN ${cleanNisn} sudah terdaftar.` });
    return;
  }
  const info = db
    .prepare(
      `INSERT INTO students (nisn, full_name, gender, class_id, parent_name, parent_whatsapp, address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      cleanNisn,
      String(full_name).trim(),
      gender === 'P' ? 'P' : 'L',
      Number(class_id),
      String(parent_name || '').trim(),
      String(parent_whatsapp || '').trim(),
      String(address || 'Kota Sorong').trim()
    );
  syncTeacherAndStudentAccounts();
  logAudit(req.user, 'CREATE_STUDENT', 'students', Number(info.lastInsertRowid), null, req.body, `Tambah siswa ${full_name}`);
  res.json({ id: Number(info.lastInsertRowid), success: true });
});

app.put('/api/students/:id', authMiddleware, requireRole('admin', 'wali_kelas'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const old = db.prepare(`SELECT * FROM students WHERE id = ?`).get(id);
  if (!old) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }
  const { nisn, full_name, gender, class_id, parent_name, parent_whatsapp, address, status } = req.body;
  const cleanNisn = String(nisn).trim();
  const dup = db.prepare(`SELECT id FROM students WHERE nisn = ? AND id != ?`).get(cleanNisn, id);
  if (dup) {
    res.status(409).json({ error: `NISN ${cleanNisn} sudah digunakan siswa lain.` });
    return;
  }
  db.prepare(
    `UPDATE students SET nisn = ?, full_name = ?, gender = ?, class_id = ?, parent_name = ?, parent_whatsapp = ?, address = ?, status = ? WHERE id = ?`
  ).run(
    cleanNisn,
    String(full_name).trim(),
    gender === 'P' ? 'P' : 'L',
    Number(class_id),
    String(parent_name || '').trim(),
    String(parent_whatsapp || '').trim(),
    String(address || 'Kota Sorong').trim(),
    status === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
    id
  );
  logAudit(req.user, 'UPDATE_STUDENT', 'students', id, old, req.body, `Ubah data siswa ${full_name}`);
  res.json({ success: true });
});

app.delete('/api/students/:id', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const old = db.prepare(`SELECT * FROM students WHERE id = ?`).get(id);
  if (!old) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }
  db.prepare(`DELETE FROM students WHERE id = ?`).run(id);
  logAudit(req.user, 'DELETE_STUDENT', 'students', id, old, null, `Hapus siswa ID ${id}`);
  res.json({ success: true });
});

app.post('/api/students/import', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const { rows } = req.body as {
    rows: {
      nisn: string;
      nipd?: string;
      full_name: string;
      gender: string;
      class_name: string;
      birth_place?: string;
      birth_date?: string;
      religion?: string;
      parent_name?: string;
      parent_whatsapp?: string;
    }[];
  };
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data impor kosong.' });
    return;
  }
  createServerBackup('pre_bulk', `${req.user?.full_name || 'Admin'} (Impor Siswa)`);
  const classes = db.prepare(`SELECT id, name FROM classes`).all() as { id: number; name: string }[];
  const classMap = new Map(classes.map((c) => [c.name.toUpperCase(), c.id]));

  let inserted = 0;
  const duplicates: string[] = [];
  const errors: string[] = [];

  const tx = db.transaction(() => {
    for (const r of rows) {
      const nisn = String(r.nisn || '').trim();
      const name = String(r.full_name || '').trim();
      if (!nisn || !name) {
        errors.push(`Baris tidak lengkap: ${name || nisn}`);
        continue;
      }
      const existing = db.prepare(`SELECT id FROM students WHERE nisn = ?`).get(nisn);
      if (existing) {
        duplicates.push(`${nisn} - ${name}`);
        continue;
      }
      const cid = classMap.get(String(r.class_name || '').trim().toUpperCase()) ?? classes[0]?.id;
      if (!cid) {
        errors.push(`Kelas tidak valid untuk ${name}`);
        continue;
      }
      db.prepare(
        `INSERT INTO students (nisn, nipd, full_name, gender, class_id, birth_place, birth_date, religion, parent_name, parent_whatsapp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        nisn,
        String(r.nipd || '').trim(),
        name,
        String(r.gender || 'L').toUpperCase().startsWith('P') ? 'P' : 'L',
        cid,
        String(r.birth_place || '').trim(),
        String(r.birth_date || '').trim(),
        String(r.religion || '').trim(),
        String(r.parent_name || '').trim(),
        String(r.parent_whatsapp || '').trim()
      );
      inserted++;
    }
  });
  tx();
  syncTeacherAndStudentAccounts();

  logAudit(req.user, 'IMPORT_STUDENTS', 'students', 'bulk', null, { inserted, duplicates: duplicates.length }, `Impor ${inserted} siswa dari Excel`);
  res.json({ inserted, duplicates, errors });
});

app.post('/api/students/import-contacts', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const { rows } = req.body as {
    rows: { nisn: string; parent_name?: string; parent_whatsapp?: string }[];
  };
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data kontak wali kosong.' });
    return;
  }

  let updated = 0;
  const unmatched: string[] = [];
  const tx = db.transaction(() => {
    const findSt = db.prepare(`SELECT id FROM students WHERE nisn = ?`);
    const updSt = db.prepare(`UPDATE students SET parent_name = COALESCE(NULLIF(?, ''), parent_name), parent_whatsapp = COALESCE(NULLIF(?, ''), parent_whatsapp) WHERE id = ?`);
    for (const r of rows) {
      const nisn = String(r.nisn || '').trim();
      if (!nisn) continue;
      const st = findSt.get(nisn) as { id: number } | undefined;
      if (!st) {
        unmatched.push(nisn);
        continue;
      }
      updSt.run(String(r.parent_name || '').trim(), String(r.parent_whatsapp || '').trim(), st.id);
      updated++;
    }
  });
  tx();

  logAudit(req.user, 'IMPORT_PARENT_CONTACTS', 'students', 'contacts', null, { updated, unmatched: unmatched.length }, `Perbarui kontak wali (${updated} siswa)`);
  res.json({ updated, unmatched });
});

// ==================== TEACHERS, CLASSES, SUBJECTS, ACADEMIC YEARS ====================

app.post('/api/teachers', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const { nip, full_name, subject_ids, homeroom_class_id, phone, email, role_title } = req.body;
  if (!nip || !full_name) {
    res.status(400).json({ error: 'NIP dan Nama Guru wajib diisi.' });
    return;
  }
  const dup = db.prepare(`SELECT id FROM teachers WHERE nip = ?`).get(String(nip).trim());
  if (dup) {
    res.status(409).json({ error: 'NIP sudah terdaftar.' });
    return;
  }
  const info = db
    .prepare(
      `INSERT INTO teachers (nip, full_name, subject_ids_json, homeroom_class_id, phone, email, role_title)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(nip).trim(),
      String(full_name).trim(),
      JSON.stringify(Array.isArray(subject_ids) ? subject_ids : []),
      homeroom_class_id ? Number(homeroom_class_id) : null,
      String(phone || ''),
      String(email || ''),
      String(role_title || 'Guru Mata Pelajaran')
    );
  syncTeacherAndStudentAccounts();
  logAudit(req.user, 'CREATE_TEACHER', 'teachers', Number(info.lastInsertRowid), null, req.body, `Tambah guru ${full_name}`);
  res.json({ id: Number(info.lastInsertRowid), success: true });
});

app.put('/api/teachers/:id', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { nip, full_name, subject_ids, homeroom_class_id, phone, email, role_title } = req.body;
  db.prepare(
    `UPDATE teachers SET nip = ?, full_name = ?, subject_ids_json = ?, homeroom_class_id = ?, phone = ?, email = ?, role_title = ? WHERE id = ?`
  ).run(
    String(nip).trim(),
    String(full_name).trim(),
    JSON.stringify(Array.isArray(subject_ids) ? subject_ids : []),
    homeroom_class_id ? Number(homeroom_class_id) : null,
    String(phone || ''),
    String(email || ''),
    String(role_title || 'Guru Mata Pelajaran'),
    id
  );
  logAudit(req.user, 'UPDATE_TEACHER', 'teachers', id, null, req.body, `Perbarui data guru ${full_name}`);
  res.json({ success: true });
});

app.delete('/api/teachers/:id', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  db.prepare(`DELETE FROM teachers WHERE id = ?`).run(id);
  logAudit(req.user, 'DELETE_TEACHER', 'teachers', id, null, null, `Hapus guru ID ${id}`);
  res.json({ success: true });
});

app.post('/api/classes', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const { name, grade_level, homeroom_teacher_id, academic_year_id, capacity } = req.body;
  if (!name || !grade_level) {
    res.status(400).json({ error: 'Nama kelas dan tingkat wajib diisi.' });
    return;
  }
  const info = db
    .prepare(
      `INSERT INTO classes (name, grade_level, homeroom_teacher_id, academic_year_id, capacity)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      String(name).trim(),
      String(grade_level).trim(),
      homeroom_teacher_id ? Number(homeroom_teacher_id) : null,
      Number(academic_year_id || 1),
      Number(capacity || 32)
    );
  logAudit(req.user, 'CREATE_CLASS', 'classes', Number(info.lastInsertRowid), null, req.body, `Tambah kelas ${name}`);
  res.json({ id: Number(info.lastInsertRowid), success: true });
});

app.put('/api/classes/:id', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { name, grade_level, homeroom_teacher_id, capacity } = req.body;
  db.prepare(`UPDATE classes SET name = ?, grade_level = ?, homeroom_teacher_id = ?, capacity = ? WHERE id = ?`).run(
    String(name).trim(),
    String(grade_level).trim(),
    homeroom_teacher_id ? Number(homeroom_teacher_id) : null,
    Number(capacity || 32),
    id
  );
  logAudit(req.user, 'UPDATE_CLASS', 'classes', id, null, req.body, `Perbarui kelas ${name}`);
  res.json({ success: true });
});

app.delete('/api/classes/:id', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const count = db.prepare(`SELECT COUNT(*) as cnt FROM students WHERE class_id = ?`).get(id) as { cnt: number };
  if (count.cnt > 0) {
    res.status(400).json({ error: 'Kelas masih memiliki siswa aktif. Pindahkan siswa terlebih dahulu.' });
    return;
  }
  db.prepare(`DELETE FROM classes WHERE id = ?`).run(id);
  res.json({ success: true });
});

app.post('/api/subjects', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const { code, name, kktp, teacher_id, description } = req.body;
  if (!code || !name) {
    res.status(400).json({ error: 'Kode dan Nama Mata Pelajaran wajib diisi.' });
    return;
  }
  const info = db
    .prepare(`INSERT INTO subjects (code, name, kktp, teacher_id, description) VALUES (?, ?, ?, ?, ?)`)
    .run(String(code).trim(), String(name).trim(), Number(kktp || 75), teacher_id ? Number(teacher_id) : null, String(description || ''));
  logAudit(req.user, 'CREATE_SUBJECT', 'subjects', Number(info.lastInsertRowid), null, req.body, `Tambah mapel ${name}`);
  res.json({ id: Number(info.lastInsertRowid), success: true });
});

app.put('/api/subjects/:id', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!assertTeacherSubjectAccess(req, res, id)) return;
  const existing = db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(id) as
    | { id: number; code: string; name: string; kktp: number; teacher_id: number | null; description: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Mata pelajaran tidak ditemukan.' });
    return;
  }
  const { code, name, kktp, teacher_id, description, semester_id, academic_year_id } = req.body;
  const nextTeacherId = req.user?.role === 'admin' ? (teacher_id ? Number(teacher_id) : null) : existing.teacher_id;
  db.prepare(`UPDATE subjects SET code = ?, name = ?, kktp = ?, teacher_id = ?, description = ? WHERE id = ?`).run(
    String(code || existing.code).trim(),
    String(name || existing.name).trim(),
    Number(kktp || existing.kktp || 75),
    nextTeacherId,
    String(description ?? existing.description ?? ''),
    id
  );
  recalculateAllForSubject(id, Number(semester_id || 1), Number(academic_year_id || 1));
  logAudit(req.user, 'UPDATE_SUBJECT', 'subjects', id, null, req.body, `Ubah KKTP/mapel ${name || existing.name}`);
  res.json({ success: true });
});

app.delete('/api/subjects/:id', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  db.prepare(`DELETE FROM subjects WHERE id = ?`).run(id);
  res.json({ success: true });
});

app.post('/api/teachers/import', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const { rows } = req.body as {
    rows: {
      nip: string;
      full_name: string;
      gender?: string;
      birth_place?: string;
      birth_date?: string;
      nik?: string;
      employment_status?: string;
      role_title?: string;
      phone?: string;
      email?: string;
      subject_codes?: string;
    }[];
  };
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data guru pada berkas kosong.' });
    return;
  }
  createServerBackup('pre_bulk', `${req.user?.full_name || 'Admin'} (Impor Guru)`);

  const allSubjects = db.prepare(`SELECT id, code, name FROM subjects`).all() as { id: number; code: string; name: string }[];
  const subjCodeMap = new Map(allSubjects.map((s) => [s.code.trim().toUpperCase(), s.id]));
  const subjNameMap = new Map(allSubjects.map((s) => [s.name.trim().toLowerCase(), s.id]));

  const resolveSubjectIds = (raw?: string): number[] | null => {
    const str = String(raw || '').trim();
    if (!str) return null;
    const parts = str.split(/[,;|]+/).map((p) => p.trim()).filter(Boolean);
    const ids = new Set<number>();
    for (const p of parts) {
      const id = subjCodeMap.get(p.toUpperCase()) ?? subjNameMap.get(p.toLowerCase());
      if (id) ids.add(id);
    }
    return Array.from(ids).sort((a, b) => a - b);
  };

  let inserted = 0;
  let updated = 0;
  const errors: string[] = [];

  const tx = db.transaction(() => {
    const findT = db.prepare(`SELECT id, subject_ids_json FROM teachers WHERE nip = ?`);
    const updT = db.prepare(
      `UPDATE teachers SET full_name = ?, subject_ids_json = ?, gender = ?, birth_place = ?, birth_date = ?, nik = ?, employment_status = ?, role_title = ?, phone = ?, email = ? WHERE id = ?`
    );
    const insT = db.prepare(
      `INSERT INTO teachers (nip, full_name, subject_ids_json, gender, birth_place, birth_date, nik, employment_status, role_title, phone, email)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const r of rows) {
      const nip = String(r.nip || r.nik || '').trim();
      const name = String(r.full_name || '').trim();
      if (!nip || !name) {
        errors.push(`Baris tidak lengkap: ${name || nip || '(kosong)'}`);
        continue;
      }
      const gender = String(r.gender || '').toUpperCase().startsWith('P') ? 'P' : String(r.gender || '').toUpperCase().startsWith('L') ? 'L' : '';
      const status = String(r.employment_status || '').trim();
      const roleTitle = String(r.role_title || (status ? `Guru (${status})` : 'Guru Mata Pelajaran')).trim();
      const parsedSids = resolveSubjectIds(r.subject_codes);
      const existing = findT.get(nip) as { id: number; subject_ids_json: string } | undefined;
      if (existing) {
        const nextSidsJson = parsedSids !== null ? JSON.stringify(parsedSids) : existing.subject_ids_json || '[]';
        updT.run(
          name,
          nextSidsJson,
          gender,
          String(r.birth_place || '').trim(),
          String(r.birth_date || '').trim(),
          String(r.nik || '').trim(),
          status,
          roleTitle,
          String(r.phone || '').trim(),
          String(r.email || '').trim(),
          existing.id
        );
        updated++;
      } else {
        insT.run(
          nip,
          name,
          JSON.stringify(parsedSids || []),
          gender,
          String(r.birth_place || '').trim(),
          String(r.birth_date || '').trim(),
          String(r.nik || '').trim(),
          status,
          roleTitle,
          String(r.phone || '').trim(),
          String(r.email || '').trim()
        );
        inserted++;
      }
    }
  });
  tx();
  syncTeacherAndStudentAccounts();

  logAudit(req.user, 'IMPORT_TEACHERS', 'teachers', 'bulk', null, { inserted, updated }, `Impor berkas guru (${inserted} baru, ${updated} diperbarui)`);
  res.json({ inserted, updated, errors });
});

app.post('/api/classes/import', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const { rows, academic_year_id } = req.body as {
    academic_year_id?: number;
    rows: { name: string; grade_level?: string; capacity?: number; homeroom_teacher_nip?: string }[];
  };
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data kelas pada berkas kosong.' });
    return;
  }
  const yearId = Number(academic_year_id) || 1;
  const teacherRows = db.prepare(`SELECT id, nip FROM teachers`).all() as { id: number; nip: string }[];
  const teacherMap = new Map(teacherRows.map((t) => [t.nip.trim(), t.id]));

  let inserted = 0;
  let updated = 0;
  const errors: string[] = [];

  const tx = db.transaction(() => {
    const findC = db.prepare(`SELECT id FROM classes WHERE UPPER(name) = UPPER(?)`);
    const updC = db.prepare(`UPDATE classes SET grade_level = ?, capacity = ?, homeroom_teacher_id = COALESCE(?, homeroom_teacher_id) WHERE id = ?`);
    const insC = db.prepare(`INSERT INTO classes (name, grade_level, academic_year_id, capacity, homeroom_teacher_id) VALUES (?, ?, ?, ?, ?)`);

    for (const r of rows) {
      const name = String(r.name || '').trim();
      if (!name) {
        errors.push('Baris tanpa nama kelas dilewati.');
        continue;
      }
      const inferredGrade = name.split(/[-\s]/)[0]?.toUpperCase();
      const gradeLevel = String(r.grade_level || inferredGrade || 'VII').trim().toUpperCase();
      const cap = Math.max(10, Math.min(60, Number(r.capacity) || 36));
      const tid = r.homeroom_teacher_nip ? teacherMap.get(String(r.homeroom_teacher_nip).trim()) ?? null : null;

      const existing = findC.get(name) as { id: number } | undefined;
      if (existing) {
        updC.run(gradeLevel, cap, tid, existing.id);
        updated++;
      } else {
        insC.run(name, gradeLevel, yearId, cap, tid);
        inserted++;
      }
    }
  });
  tx();

  logAudit(req.user, 'IMPORT_CLASSES', 'classes', 'bulk', null, { inserted, updated }, `Impor berkas kelas (${inserted} baru, ${updated} diperbarui)`);
  res.json({ inserted, updated, errors });
});

app.post('/api/subjects/import', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { rows, semester_id, academic_year_id } = req.body as {
    semester_id?: number;
    academic_year_id?: number;
    rows: { code: string; name: string; kktp?: number; teacher_nip?: string; description?: string }[];
  };
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data mata pelajaran pada berkas kosong.' });
    return;
  }

  const teacherRows = db.prepare(`SELECT id, nip FROM teachers`).all() as { id: number; nip: string }[];
  const teacherMap = new Map(teacherRows.map((t) => [t.nip.trim(), t.id]));

  let inserted = 0;
  let updated = 0;
  const errors: string[] = [];
  const changedSubjectIds: number[] = [];

  const isGuru = req.user?.role === 'guru';
  const allowedSubjectIds = new Set(req.user?.subject_ids || []);

  const tx = db.transaction(() => {
    const findS = db.prepare(`SELECT id, teacher_id FROM subjects WHERE UPPER(code) = UPPER(?)`);
    const updS = db.prepare(`UPDATE subjects SET name = ?, kktp = ?, teacher_id = COALESCE(?, teacher_id), description = ? WHERE id = ?`);
    const insS = db.prepare(`INSERT INTO subjects (code, name, kktp, teacher_id, description) VALUES (?, ?, ?, ?, ?)`);

    for (const r of rows) {
      const code = String(r.code || '').trim().toUpperCase();
      const name = String(r.name || '').trim();
      if (!code || !name) {
        errors.push(`Baris mapel tidak lengkap: ${code || name || '(kosong)'}`);
        continue;
      }
      const kktp = Math.max(50, Math.min(95, Number(r.kktp) || 75));
      const tid = isGuru ? null : (r.teacher_nip ? teacherMap.get(String(r.teacher_nip).trim()) ?? null : null);
      const desc = String(r.description || '').trim();

      const existing = findS.get(code) as { id: number; teacher_id: number | null } | undefined;
      if (existing) {
        if (isGuru && !allowedSubjectIds.has(existing.id)) {
          errors.push(`${code}: dilewati (bukan mata pelajaran yang Anda ampu).`);
          continue;
        }
        updS.run(name, kktp, tid, desc, existing.id);
        changedSubjectIds.push(existing.id);
        updated++;
      } else {
        if (isGuru) {
          errors.push(`${code}: guru tidak dapat menambahkan mata pelajaran baru.`);
          continue;
        }
        const info = insS.run(code, name, kktp, tid, desc);
        changedSubjectIds.push(Number(info.lastInsertRowid));
        inserted++;
      }
    }
  });
  tx();

  if (isGuru && updated === 0 && errors.length > 0) {
    res.status(403).json({ error: 'Akses ditolak: Guru hanya dapat memperbarui mata pelajaran yang diampu.' });
    return;
  }

  const semId = Number(semester_id) || 1;
  const yearId = Number(academic_year_id) || 1;
  for (const sid of changedSubjectIds) {
    recalculateAllForSubject(sid, semId, yearId);
  }

  logAudit(req.user, 'IMPORT_SUBJECTS', 'subjects', 'bulk', null, { inserted, updated }, `Impor berkas mapel (${inserted} baru, ${updated} diperbarui)`);
  res.json({ inserted, updated, errors });
});

// ==================== ASSESSMENT MODULES ====================

// 1. Asesmen Awal
app.get('/api/initial-assessments', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const classId = Number(req.query.class_id) || 0;
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;

  let classFilter = '';
  const params: (number | string)[] = [subjectId, semesterId, academicYearId];
  if (classId) {
    classFilter = 'AND s.class_id = ?';
    params.push(classId);
  }

  const rows = db
    .prepare(
      `SELECT s.id as student_id, s.nisn, s.full_name as student_name, s.class_id, c.name as class_name,
        ia.id, ia.score, ia.diagnostic_note, ia.assessed_at
       FROM students s
       JOIN classes c ON s.class_id = c.id
       LEFT JOIN initial_assessments ia
         ON ia.student_id = s.id AND ia.subject_id = ? AND ia.semester_id = ? AND ia.academic_year_id = ?
       WHERE s.status = 'Aktif' ${classFilter}
       ORDER BY c.name ASC, s.full_name ASC`
    )
    .all(...params);
  res.json(rows);
});

app.post('/api/initial-assessments', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { entries, subject_id, semester_id, academic_year_id } = req.body as {
    entries: { student_id: number; class_id: number; score: number | null; diagnostic_note: string; assessed_at: string }[];
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  const selectOld = db.prepare(
    `SELECT score FROM initial_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
  );
  const stmt = db.prepare(
    `INSERT INTO initial_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, diagnostic_note, assessed_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET
       score = excluded.score,
       diagnostic_note = excluded.diagnostic_note,
       assessed_at = excluded.assessed_at,
       teacher_id = excluded.teacher_id`
  );
  const diffs: { student_id: number; before: number | null; after: number | null }[] = [];
  const tx = db.transaction(() => {
    for (const e of entries) {
      const val = e.score === null || e.score === undefined || String(e.score) === '' ? null : Math.max(0, Math.min(100, Number(e.score)));
      const prev = selectOld.get(e.student_id, subject_id, semester_id, academic_year_id) as { score: number | null } | undefined;
      const oldVal = prev?.score ?? null;
      if (oldVal !== val && diffs.length < 30) {
        diffs.push({ student_id: e.student_id, before: oldVal, after: val });
      }
      stmt.run(
        e.student_id,
        e.class_id,
        subject_id,
        semester_id,
        academic_year_id,
        val,
        e.diagnostic_note || '',
        e.assessed_at || new Date().toISOString().slice(0, 10),
        req.user?.teacher_id ?? null
      );
      recalculateStudentFinalGrade(e.student_id, e.class_id, subject_id, semester_id, academic_year_id);
    }
  });
  tx();
  logAudit(
    req.user,
    'SAVE_INITIAL_ASSESSMENT',
    'initial_assessments',
    subject_id,
    diffs.map((d) => ({ student_id: d.student_id, score: d.before })),
    diffs.map((d) => ({ student_id: d.student_id, score: d.after })),
    `Simpan asesmen awal (${entries.length} siswa, ${diffs.length} perubahan nilai)`
  );
  res.json({ success: true });
});

// 2. Tugas 20 Pertemuan + Kehadiran Interaktif
app.get('/api/assignments', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const classId = Number(req.query.class_id);
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;

  const students = db
    .prepare(
      `SELECT s.id, s.nisn, s.full_name, s.class_id, c.name as class_name
       FROM students s
       JOIN classes c ON s.class_id = c.id
       WHERE s.status = 'Aktif' ${classId ? 'AND s.class_id = ?' : ''}
       ORDER BY c.name ASC, s.full_name ASC`
    )
    .all(...(classId ? [classId] : [])) as any[];

  const meetings = db
    .prepare(
      `SELECT * FROM meetings WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ? ${classId ? 'AND class_id = ?' : ''} ORDER BY meeting_number ASC`
    )
    .all(...(classId ? [subjectId, semesterId, academicYearId, classId] : [subjectId, semesterId, academicYearId])) as any[];

  const entries = db
    .prepare(
      `SELECT * FROM assignments WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ? ${classId ? 'AND class_id = ?' : ''}`
    )
    .all(...(classId ? [subjectId, semesterId, academicYearId, classId] : [subjectId, semesterId, academicYearId])) as any[];

  res.json({ students, meetings, entries });
});

app.post('/api/assignments/cell', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const {
    student_id,
    class_id,
    subject_id,
    semester_id,
    academic_year_id,
    meeting_number,
    score,
    submission_status,
    attendance_status,
    teacher_note,
    graded_at,
  } = req.body;
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  const old = db
    .prepare(
      `SELECT * FROM assignments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? AND meeting_number = ?`
    )
    .get(student_id, subject_id, semester_id, academic_year_id, meeting_number) as
    | { score: number | null; submission_status: string; attendance_status: string; teacher_note: string }
    | undefined;

  const parsedScore =
    req.user?.role === 'wali_kelas'
      ? old?.score ?? null
      : score === null || score === undefined || score === ''
      ? null
      : Math.max(0, Math.min(100, Number(score)));

  db.prepare(
    `INSERT INTO assignments (student_id, class_id, subject_id, semester_id, academic_year_id, meeting_number, score, submission_status, attendance_status, teacher_note, graded_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id, meeting_number) DO UPDATE SET
       score = excluded.score,
       submission_status = excluded.submission_status,
       attendance_status = excluded.attendance_status,
       teacher_note = excluded.teacher_note,
       graded_at = excluded.graded_at,
       teacher_id = excluded.teacher_id`
  ).run(
    student_id,
    class_id,
    subject_id,
    semester_id,
    academic_year_id,
    meeting_number,
    parsedScore,
    req.user?.role === 'wali_kelas'
      ? old?.submission_status || 'Belum Dinilai'
      : submission_status || (parsedScore !== null ? 'Tepat Waktu' : 'Belum Dinilai'),
    attendance_status || 'H',
    teacher_note || '',
    graded_at || new Date().toISOString().slice(0, 10),
    req.user?.teacher_id ?? null
  );

  recalculateStudentFinalGrade(student_id, class_id, subject_id, semester_id, academic_year_id);
  logAudit(
    req.user,
    'UPDATE_ASSIGNMENT_CELL',
    'assignments',
    `${student_id}-P${meeting_number}`,
    old,
    { score: parsedScore, attendance_status, submission_status },
    `Perbarui Pertemuan ${meeting_number} siswa #${student_id}`
  );
  res.json({ success: true });
});

app.post('/api/assignments/meeting', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { class_id, subject_id, semester_id, academic_year_id, meeting_number, topic, learning_objective, teaching_method, meeting_date } = req.body;
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  const mNum = Number(meeting_number);
  if (!Number.isInteger(mNum) || mNum < 1 || mNum > 20) {
    res.status(400).json({ error: 'Nomor pertemuan harus antara 1 sampai 20.' });
    return;
  }
  db.prepare(
    `INSERT INTO meetings (class_id, subject_id, semester_id, academic_year_id, meeting_number, topic, learning_objective, teaching_method, meeting_date, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(class_id, subject_id, semester_id, academic_year_id, meeting_number) DO UPDATE SET
       topic = excluded.topic,
       learning_objective = excluded.learning_objective,
       teaching_method = excluded.teaching_method,
       meeting_date = excluded.meeting_date,
       teacher_id = excluded.teacher_id`
  ).run(
    class_id,
    subject_id,
    semester_id,
    academic_year_id,
    mNum,
    String(topic || '').trim(),
    String(learning_objective || '').trim(),
    String(teaching_method || '').trim(),
    String(meeting_date || '').trim(),
    req.user?.teacher_id ?? null
  );
  res.json({ success: true });
});

app.get('/api/learning-objectives', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const classId = Number(req.query.class_id) || 0;
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;

  const targetClassId =
    classId ||
    ((db.prepare(`SELECT id FROM classes ORDER BY name ASC LIMIT 1`).get() as { id: number } | undefined)?.id ?? 1);

  const savedRows = db
    .prepare(
      `SELECT * FROM meetings
       WHERE class_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?
       ORDER BY meeting_number ASC`
    )
    .all(targetClassId, subjectId, semesterId, academicYearId) as any[];

  const byNum = new Map<number, any>();
  for (const r of savedRows) {
    byNum.set(Number(r.meeting_number), r);
  }

  const slots = Array.from({ length: 20 }, (_, i) => {
    const num = i + 1;
    const found = byNum.get(num);
    return {
      id: found?.id,
      class_id: targetClassId,
      subject_id: subjectId,
      semester_id: semesterId,
      academic_year_id: academicYearId,
      meeting_number: num,
      topic: found?.topic || '',
      learning_objective: found?.learning_objective || '',
      teaching_method: found?.teaching_method || '',
      meeting_date: found?.meeting_date || '',
      teacher_id: found?.teacher_id ?? null,
    };
  });

  res.json(slots);
});

app.post('/api/learning-objectives', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { class_id, subject_id, semester_id, academic_year_id, apply_to_all_classes, entries } = req.body as {
    class_id: number;
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    apply_to_all_classes?: boolean;
    entries: {
      meeting_number: number;
      topic?: string;
      learning_objective?: string;
      teaching_method?: string;
      meeting_date?: string;
    }[];
  };

  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  if (!Array.isArray(entries) || entries.length === 0) {
    res.status(400).json({ error: 'Data tujuan pembelajaran kosong.' });
    return;
  }

  const targetClassIds = apply_to_all_classes
    ? (db.prepare(`SELECT id FROM classes`).all() as { id: number }[]).map((c) => c.id)
    : [Number(class_id)];

  const stmt = db.prepare(
    `INSERT INTO meetings (class_id, subject_id, semester_id, academic_year_id, meeting_number, topic, learning_objective, teaching_method, meeting_date, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(class_id, subject_id, semester_id, academic_year_id, meeting_number) DO UPDATE SET
       topic = excluded.topic,
       learning_objective = excluded.learning_objective,
       teaching_method = excluded.teaching_method,
       meeting_date = excluded.meeting_date,
       teacher_id = excluded.teacher_id`
  );

  let saved = 0;
  const tx = db.transaction(() => {
    for (const cid of targetClassIds) {
      if (!cid) continue;
      for (const e of entries) {
        const num = Number(e.meeting_number);
        if (!Number.isInteger(num) || num < 1 || num > 20) continue;
        stmt.run(
          cid,
          Number(subject_id),
          Number(semester_id),
          Number(academic_year_id),
          num,
          String(e.topic || '').trim(),
          String(e.learning_objective || '').trim(),
          String(e.teaching_method || '').trim(),
          String(e.meeting_date || '').trim(),
          req.user?.teacher_id ?? null
        );
        saved++;
      }
    }
  });
  tx();

  logAudit(
    req.user,
    'SAVE_LEARNING_OBJECTIVES',
    'meetings',
    subject_id,
    null,
    { saved, classes: targetClassIds.length },
    `Simpan Tujuan Pembelajaran (${entries.length} pertemuan, ${targetClassIds.length} kelas)`
  );
  res.json({ success: true, saved, classCount: targetClassIds.length });
});

app.post('/api/learning-objectives/import-bulk', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { class_id, subject_id, semester_id, academic_year_id, apply_to_all_classes, rows } = req.body as {
    class_id: number;
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    apply_to_all_classes?: boolean;
    rows: {
      meeting_number: number | string;
      topic?: string;
      learning_objective?: string;
      teaching_method?: string;
      meeting_date?: string;
    }[];
  };

  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data tujuan pembelajaran pada berkas kosong.' });
    return;
  }

  const targetClassIds = apply_to_all_classes
    ? (db.prepare(`SELECT id FROM classes`).all() as { id: number }[]).map((c) => c.id)
    : [Number(class_id)];

  const stmt = db.prepare(
    `INSERT INTO meetings (class_id, subject_id, semester_id, academic_year_id, meeting_number, topic, learning_objective, teaching_method, meeting_date, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(class_id, subject_id, semester_id, academic_year_id, meeting_number) DO UPDATE SET
       topic = CASE WHEN excluded.topic != '' THEN excluded.topic ELSE topic END,
       learning_objective = CASE WHEN excluded.learning_objective != '' THEN excluded.learning_objective ELSE learning_objective END,
       teaching_method = CASE WHEN excluded.teaching_method != '' THEN excluded.teaching_method ELSE teaching_method END,
       meeting_date = CASE WHEN excluded.meeting_date != '' THEN excluded.meeting_date ELSE meeting_date END,
       teacher_id = excluded.teacher_id`
  );

  let updatedMeetings = 0;
  const skipped: string[] = [];

  const tx = db.transaction(() => {
    for (const r of rows) {
      const rawNum = String(r.meeting_number ?? '').trim();
      const m = rawNum.match(/(\d+)/);
      const num = m ? Number(m[1]) : NaN;
      if (!Number.isInteger(num) || num < 1 || num > 20) {
        if (rawNum) skipped.push(rawNum);
        continue;
      }
      for (const cid of targetClassIds) {
        if (!cid) continue;
        stmt.run(
          cid,
          Number(subject_id),
          Number(semester_id),
          Number(academic_year_id),
          num,
          String(r.topic || '').trim(),
          String(r.learning_objective || '').trim(),
          String(r.teaching_method || '').trim(),
          String(r.meeting_date || '').trim(),
          req.user?.teacher_id ?? null
        );
      }
      updatedMeetings++;
    }
  });
  tx();

  logAudit(
    req.user,
    'IMPORT_LEARNING_OBJECTIVES',
    'meetings',
    subject_id,
    null,
    { updatedMeetings, classes: targetClassIds.length },
    `Impor ${updatedMeetings} tujuan pembelajaran (${targetClassIds.length} kelas)`
  );
  res.json({ updatedMeetings, classCount: targetClassIds.length, skipped });
});

app.post('/api/assignments/import-bulk', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, mode, rows } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    mode: 'scores' | 'attendance';
    rows: { nisn: string; meetings: Record<string, string | number | null> }[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (req.user?.role === 'wali_kelas' && mode !== 'attendance') {
    res.status(403).json({ error: 'Wali kelas hanya dapat mengunggah data kehadiran, bukan nilai tugas mata pelajaran.' });
    return;
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data tugas/kehadiran pada berkas kosong.' });
    return;
  }
  createServerBackup('pre_bulk', `${req.user?.full_name || 'Guru'} (Impor Tugas 20 Pertemuan)`);

  const studentRows = db.prepare(`SELECT id, nisn, class_id FROM students WHERE status = 'Aktif'`).all() as {
    id: number;
    nisn: string;
    class_id: number;
  }[];
  const studentMap = new Map(studentRows.map((s) => [s.nisn.trim(), s]));

  let updatedStudents = 0;
  let updatedCells = 0;
  const unmatched: string[] = [];
  const validAtt = new Set(['H', 'S', 'I', 'A']);

  const selectCell = db.prepare(
    `SELECT score, submission_status, attendance_status, teacher_note FROM assignments
     WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? AND meeting_number = ?`
  );
  const upsertCell = db.prepare(
    `INSERT INTO assignments (student_id, class_id, subject_id, semester_id, academic_year_id, meeting_number, score, submission_status, attendance_status, teacher_note, graded_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, date('now'), ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id, meeting_number) DO UPDATE SET
       score = excluded.score,
       submission_status = excluded.submission_status,
       attendance_status = excluded.attendance_status,
       teacher_note = excluded.teacher_note,
       graded_at = date('now'),
       teacher_id = excluded.teacher_id`
  );

  const tx = db.transaction(() => {
    for (const r of rows) {
      const nisn = String(r.nisn || '').trim();
      if (!nisn) continue;
      const st = studentMap.get(nisn);
      if (!st) {
        unmatched.push(nisn);
        continue;
      }

      let studentTouched = false;
      for (let m = 1; m <= 20; m++) {
        const raw = r.meetings?.[String(m)];
        if (raw === undefined) continue;
        const cur = selectCell.get(st.id, subject_id, semester_id, academic_year_id, m) as
          | { score: number | null; submission_status: string; attendance_status: string; teacher_note: string }
          | undefined;

        if (mode === 'attendance') {
          const attRaw = String(raw ?? '').trim().toUpperCase();
          if (!validAtt.has(attRaw)) continue;
          upsertCell.run(
            st.id,
            st.class_id,
            subject_id,
            semester_id,
            academic_year_id,
            m,
            cur?.score ?? null,
            cur?.submission_status || 'Belum Dinilai',
            attRaw,
            cur?.teacher_note || '',
            req.user?.teacher_id ?? null
          );
          updatedCells++;
          studentTouched = true;
        } else {
          const sStr = raw === null ? '' : String(raw).trim();
          const parsedScore = sStr === '' ? null : Number(sStr);
          if (parsedScore !== null && Number.isNaN(parsedScore)) continue;
          const clamped = parsedScore === null ? null : Math.max(0, Math.min(100, parsedScore));
          upsertCell.run(
            st.id,
            st.class_id,
            subject_id,
            semester_id,
            academic_year_id,
            m,
            clamped,
            clamped !== null ? 'Tepat Waktu' : 'Belum Dinilai',
            cur?.attendance_status || 'H',
            cur?.teacher_note || '',
            req.user?.teacher_id ?? null
          );
          updatedCells++;
          studentTouched = true;
        }
      }

      if (studentTouched) {
        recalculateStudentFinalGrade(st.id, st.class_id, subject_id, semester_id, academic_year_id);
        updatedStudents++;
      }
    }
  });
  tx();

  logAudit(req.user, 'IMPORT_ASSIGNMENTS_BULK', 'assignments', subject_id, null, { mode, updatedStudents, updatedCells }, `Impor ${updatedCells} sel ${mode} 20 pertemuan (${updatedStudents} siswa)`);
  res.json({ updatedStudents, updatedCells, unmatched });
});

app.post('/api/assignments/batch', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, entries } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    entries: {
      student_id: number;
      class_id: number;
      meeting_number: number;
      score: number | null;
      submission_status?: string;
      attendance_status?: string;
      teacher_note?: string;
      graded_at?: string;
    }[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!Array.isArray(entries)) {
    res.status(400).json({ error: 'Data spreadsheet tugas tidak valid.' });
    return;
  }

  const selectCell = db.prepare(
    `SELECT score, submission_status, attendance_status, teacher_note FROM assignments
     WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? AND meeting_number = ?`
  );
  const upsertCell = db.prepare(
    `INSERT INTO assignments (student_id, class_id, subject_id, semester_id, academic_year_id, meeting_number, score, submission_status, attendance_status, teacher_note, graded_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id, meeting_number) DO UPDATE SET
       score = excluded.score,
       submission_status = excluded.submission_status,
       attendance_status = excluded.attendance_status,
       teacher_note = excluded.teacher_note,
       graded_at = excluded.graded_at,
       teacher_id = excluded.teacher_id`
  );

  const touchedStudents = new Map<number, number>();
  const diffs: { student_id: number; meeting: number; before: number | null; after: number | null }[] = [];
  let savedCells = 0;

  const tx = db.transaction(() => {
    for (const e of entries) {
      const mNum = Number(e.meeting_number);
      if (!Number.isInteger(mNum) || mNum < 1 || mNum > 20) continue;
      const stId = Number(e.student_id);
      const clsId = Number(e.class_id);
      if (!stId || !clsId) continue;

      const old = selectCell.get(stId, subject_id, semester_id, academic_year_id, mNum) as
        | { score: number | null; submission_status: string; attendance_status: string; teacher_note: string }
        | undefined;

      const parsedScore =
        req.user?.role === 'wali_kelas'
          ? old?.score ?? null
          : e.score === null || e.score === undefined || String(e.score) === ''
          ? null
          : Math.max(0, Math.min(100, Number(e.score)));

      const oldScore = old?.score ?? null;
      if (oldScore !== parsedScore && diffs.length < 30) {
        diffs.push({ student_id: stId, meeting: mNum, before: oldScore, after: parsedScore });
      }

      const subStatus =
        req.user?.role === 'wali_kelas'
          ? old?.submission_status || 'Belum Dinilai'
          : e.submission_status || (parsedScore !== null ? 'Tepat Waktu' : 'Belum Dinilai');

      upsertCell.run(
        stId,
        clsId,
        subject_id,
        semester_id,
        academic_year_id,
        mNum,
        parsedScore,
        subStatus,
        e.attendance_status || old?.attendance_status || 'H',
        e.teacher_note !== undefined ? e.teacher_note : old?.teacher_note || '',
        e.graded_at || new Date().toISOString().slice(0, 10),
        req.user?.teacher_id ?? null
      );
      savedCells++;
      touchedStudents.set(stId, clsId);
    }

    for (const [stId, clsId] of touchedStudents.entries()) {
      recalculateStudentFinalGrade(stId, clsId, Number(subject_id), Number(semester_id), Number(academic_year_id));
    }
  });
  tx();

  logAudit(
    req.user,
    'BATCH_SAVE_ASSIGNMENTS',
    'assignments',
    subject_id,
    diffs.map((d) => ({ student_id: d.student_id, meeting: d.meeting, score: d.before })),
    diffs.map((d) => ({ student_id: d.student_id, meeting: d.meeting, score: d.after })),
    `Simpan spreadsheet 20 pertemuan (${savedCells} sel, ${touchedStudents.size} siswa, ${diffs.length} perubahan nilai)`
  );
  res.json({ success: true, savedCells, updatedStudents: touchedStudents.size });
});

// 3. Penalaran Kritis
app.get('/api/critical-thinking', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const classId = Number(req.query.class_id) || 0;
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;

  let sql = `SELECT ct.*, s.nisn, s.full_name as student_name, c.name as class_name
    FROM critical_thinking ct
    JOIN students s ON ct.student_id = s.id
    JOIN classes c ON ct.class_id = c.id
    WHERE ct.subject_id = ? AND ct.semester_id = ? AND ct.academic_year_id = ?`;
  const params: number[] = [subjectId, semesterId, academicYearId];
  if (classId) {
    sql += ` AND ct.class_id = ?`;
    params.push(classId);
  }
  sql += ` ORDER BY ct.assessed_at DESC, ct.id DESC`;
  res.json(db.prepare(sql).all(...params));
});

app.post('/api/critical-thinking', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const {
    student_id,
    class_id,
    subject_id,
    semester_id,
    academic_year_id,
    activity_title,
    teacher_question,
    student_answer,
    accuracy_score,
    analysis_score,
    reasoning_score,
    expression_score,
    conclusion_score,
    assessed_at,
  } = req.body;
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  const scores = [
    Number(accuracy_score),
    Number(analysis_score),
    Number(reasoning_score),
    Number(expression_score),
    Number(conclusion_score),
  ].map((n) => Math.max(0, Math.min(100, Number.isNaN(n) ? 0 : n)));

  const avg = Number((scores.reduce((a, b) => a + b, 0) / 5).toFixed(2));
  const category = computeCriticalCategory(avg);

  const info = db
    .prepare(
      `INSERT INTO critical_thinking (
        student_id, class_id, subject_id, semester_id, academic_year_id,
        activity_title, teacher_question, student_answer,
        accuracy_score, analysis_score, reasoning_score, expression_score, conclusion_score,
        average_score, category_label, assessed_at, teacher_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      student_id,
      class_id,
      subject_id,
      semester_id,
      academic_year_id,
      String(activity_title || 'Aktivitas Penalaran Kritis').trim(),
      String(teacher_question || '').trim(),
      String(student_answer || '').trim(),
      scores[0],
      scores[1],
      scores[2],
      scores[3],
      scores[4],
      avg,
      category,
      assessed_at || new Date().toISOString().slice(0, 10),
      req.user?.teacher_id ?? null
    );

  recalculateStudentFinalGrade(student_id, class_id, subject_id, semester_id, academic_year_id);
  logAudit(req.user, 'ADD_CRITICAL_THINKING', 'critical_thinking', Number(info.lastInsertRowid), null, { avg, category }, `Tambah aktivitas penalaran kritis siswa #${student_id}`);
  res.json({ id: Number(info.lastInsertRowid), average_score: avg, category_label: category });
});

app.delete('/api/critical-thinking/:id', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM critical_thinking WHERE id = ?`).get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Data tidak ditemukan.' });
    return;
  }
  if (!assertTeacherSubjectAccess(req, res, Number(existing.subject_id))) return;
  db.prepare(`DELETE FROM critical_thinking WHERE id = ?`).run(id);
  recalculateStudentFinalGrade(
    existing.student_id,
    existing.class_id,
    existing.subject_id,
    existing.semester_id,
    existing.academic_year_id
  );
  logAudit(req.user, 'DELETE_CRITICAL_THINKING', 'critical_thinking', id, existing, null, `Hapus aktivitas penalaran kritis #${id}`);
  res.json({ success: true });
});

app.post('/api/critical-thinking/import-bulk', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, rows } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    rows: {
      nisn: string;
      activity_title?: string;
      teacher_question?: string;
      student_answer?: string;
      accuracy_score?: number;
      analysis_score?: number;
      reasoning_score?: number;
      expression_score?: number;
      conclusion_score?: number;
      assessed_at?: string;
    }[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data penalaran kritis pada berkas kosong.' });
    return;
  }

  const studentRows = db.prepare(`SELECT id, nisn, class_id FROM students WHERE status = 'Aktif'`).all() as {
    id: number;
    nisn: string;
    class_id: number;
  }[];
  const studentMap = new Map(studentRows.map((s) => [s.nisn.trim(), s]));

  let inserted = 0;
  const unmatched: string[] = [];
  const touched = new Map<number, number>();

  const insertStmt = db.prepare(
    `INSERT INTO critical_thinking (
      student_id, class_id, subject_id, semester_id, academic_year_id,
      activity_title, teacher_question, student_answer,
      accuracy_score, analysis_score, reasoning_score, expression_score, conclusion_score,
      average_score, category_label, assessed_at, teacher_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    for (const r of rows) {
      const nisn = String(r.nisn || '').trim();
      if (!nisn) continue;
      const st = studentMap.get(nisn);
      if (!st) {
        unmatched.push(nisn);
        continue;
      }
      const scores = [
        r.accuracy_score,
        r.analysis_score,
        r.reasoning_score,
        r.expression_score,
        r.conclusion_score,
      ].map((v) => {
        const n = Number(v);
        return Number.isNaN(n) ? null : Math.max(0, Math.min(100, n));
      });
      if (scores.every((v) => v === null)) continue;
      const normalized = scores.map((v) => v ?? 0);
      const avg = Number((normalized.reduce((a, b) => a + b, 0) / 5).toFixed(2));
      const category = computeCriticalCategory(avg);

      insertStmt.run(
        st.id,
        st.class_id,
        subject_id,
        semester_id,
        academic_year_id,
        String(r.activity_title || 'Aktivitas Penalaran Kritis').trim(),
        String(r.teacher_question || 'Pertanyaan Pemantik Guru').trim(),
        String(r.student_answer || '').trim(),
        normalized[0],
        normalized[1],
        normalized[2],
        normalized[3],
        normalized[4],
        avg,
        category,
        String(r.assessed_at || '').trim() || new Date().toISOString().slice(0, 10),
        req.user?.teacher_id ?? null
      );
      inserted++;
      touched.set(st.id, st.class_id);
    }

    for (const [sid, cid] of touched.entries()) {
      recalculateStudentFinalGrade(sid, cid, subject_id, semester_id, academic_year_id);
    }
  });
  tx();

  logAudit(req.user, 'IMPORT_CRITICAL_BULK', 'critical_thinking', subject_id, null, { inserted, unmatched: unmatched.length }, `Impor ${inserted} aktivitas penalaran kritis`);
  res.json({ inserted, unmatched });
});

// 3B. Penilaian 8 Profil Lulusan & Pembelajaran Mendalam Terintegrasi
app.get('/api/deep-learning', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const classId = Number(req.query.class_id) || 0;
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;

  const params: number[] = [subjectId, semesterId, academicYearId, subjectId, semesterId, academicYearId];
  let classFilter = '';
  if (classId) {
    classFilter = 'AND s.class_id = ?';
    params.push(classId);
  }

  const rows = db
    .prepare(
      `SELECT
        s.id as student_id, s.nisn, s.full_name as student_name, s.gender,
        s.class_id, c.name as class_name,
        ? as subject_id, ? as semester_id, ? as academic_year_id,
        dl.id,
        dl.p_keimanan, dl.p_kewargaan, dl.p_penalaran_kritis, dl.p_kreativitas,
        dl.p_kolaborasi, dl.p_kemandirian, dl.p_kesehatan, dl.p_komunikasi,
        dl.pr_berkesadaran, dl.pr_bermakna, dl.pr_menggembirakan,
        COALESCE(dl.pr_berkesadaran_note, '') as pr_berkesadaran_note,
        COALESCE(dl.pr_bermakna_note, '') as pr_bermakna_note,
        COALESCE(dl.pr_menggembirakan_note, '') as pr_menggembirakan_note,
        dl.exp_memahami, dl.exp_mengaplikasi, dl.exp_merefleksikan,
        COALESCE(dl.exp_memahami_note, '') as exp_memahami_note,
        COALESCE(dl.exp_mengaplikasi_note, '') as exp_mengaplikasi_note,
        COALESCE(dl.exp_merefleksikan_note, '') as exp_merefleksikan_note,
        dl.profile_avg, dl.principles_avg, dl.experience_avg, dl.integrated_score,
        COALESCE(dl.predicate, 'Belum Dinilai') as predicate,
        COALESCE(dl.integration_note, '') as integration_note,
        dl.updated_at,
        fg.critical_avg as critical_thinking_ref
       FROM students s
       JOIN classes c ON s.class_id = c.id
       LEFT JOIN deep_learning_assessments dl
         ON dl.student_id = s.id AND dl.subject_id = ? AND dl.semester_id = ? AND dl.academic_year_id = ?
       LEFT JOIN final_grades fg
         ON fg.student_id = s.id AND fg.subject_id = dl.subject_id AND fg.semester_id = dl.semester_id AND fg.academic_year_id = dl.academic_year_id
       WHERE s.status = 'Aktif' ${classFilter}
       ORDER BY c.name ASC, s.full_name ASC`
    )
    .all(...params) as any[];

  const obsParams: number[] = [subjectId, semesterId, academicYearId];
  let obsClassFilter = '';
  if (classId) {
    obsClassFilter = 'AND o.class_id = ?';
    obsParams.push(classId);
  }
  const observations = db
    .prepare(
      `SELECT o.*, s.nisn, s.full_name as student_name, c.name as class_name
       FROM deep_learning_observations o
       JOIN students s ON o.student_id = s.id
       JOIN classes c ON o.class_id = c.id
       WHERE o.subject_id = ? AND o.semester_id = ? AND o.academic_year_id = ? ${obsClassFilter}
       ORDER BY o.assessed_at DESC, o.id DESC
       LIMIT 100`
    )
    .all(...obsParams)
    .map((o: any) => ({
      ...o,
      profile_dimensions: (() => {
        try {
          return JSON.parse(o.profile_dimensions_json || '[]');
        } catch {
          return [];
        }
      })(),
    }));

  const avgCol = (key: string) => {
    const valid = rows.filter((r) => r[key] !== null && r[key] !== undefined).map((r) => Number(r[key]));
    if (valid.length === 0) return 0;
    return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2));
  };

  const summary = {
    assessed_count: rows.filter((r) => r.integrated_score !== null).length,
    avg_integrated: avgCol('integrated_score'),
    dimensions: [
      { key: 'p_keimanan', label: 'Beriman, Bertakwa & Berakhlak Mulia', average: avgCol('p_keimanan') },
      { key: 'p_kewargaan', label: 'Kewargaan', average: avgCol('p_kewargaan') },
      { key: 'p_penalaran_kritis', label: 'Penalaran Kritis', average: avgCol('p_penalaran_kritis') },
      { key: 'p_kreativitas', label: 'Kreativitas', average: avgCol('p_kreativitas') },
      { key: 'p_kolaborasi', label: 'Kolaborasi', average: avgCol('p_kolaborasi') },
      { key: 'p_kemandirian', label: 'Kemandirian', average: avgCol('p_kemandirian') },
      { key: 'p_kesehatan', label: 'Kesehatan', average: avgCol('p_kesehatan') },
      { key: 'p_komunikasi', label: 'Komunikasi', average: avgCol('p_komunikasi') },
    ],
    principles: [
      { key: 'pr_berkesadaran', label: 'Berkesadaran', average: avgCol('pr_berkesadaran') },
      { key: 'pr_bermakna', label: 'Bermakna', average: avgCol('pr_bermakna') },
      { key: 'pr_menggembirakan', label: 'Menggembirakan', average: avgCol('pr_menggembirakan') },
    ],
    experiences: [
      { key: 'exp_memahami', label: 'Memahami', average: avgCol('exp_memahami') },
      { key: 'exp_mengaplikasi', label: 'Mengaplikasi', average: avgCol('exp_mengaplikasi') },
      { key: 'exp_merefleksikan', label: 'Merefleksikan', average: avgCol('exp_merefleksikan') },
    ],
  };

  res.json({ rows, observations, summary });
});

app.post('/api/deep-learning/upsert', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const b = req.body;
  const studentId = Number(b.student_id);
  const classId = Number(b.class_id);
  const subjectId = Number(b.subject_id) || 1;
  const semesterId = Number(b.semester_id) || 1;
  const academicYearId = Number(b.academic_year_id) || 1;
  if (!studentId || !classId) {
    res.status(400).json({ error: 'student_id dan class_id wajib diisi.' });
    return;
  }
  if (!assertTeacherSubjectAccess(req, res, subjectId)) return;

  const parseScore = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (Number.isNaN(n)) return null;
    return Math.max(0, Math.min(100, Number(n.toFixed(2))));
  };

  const scores = {
    p_keimanan: parseScore(b.p_keimanan),
    p_kewargaan: parseScore(b.p_kewargaan),
    p_penalaran_kritis: parseScore(b.p_penalaran_kritis),
    p_kreativitas: parseScore(b.p_kreativitas),
    p_kolaborasi: parseScore(b.p_kolaborasi),
    p_kemandirian: parseScore(b.p_kemandirian),
    p_kesehatan: parseScore(b.p_kesehatan),
    p_komunikasi: parseScore(b.p_komunikasi),
    pr_berkesadaran: parseScore(b.pr_berkesadaran),
    pr_bermakna: parseScore(b.pr_bermakna),
    pr_menggembirakan: parseScore(b.pr_menggembirakan),
    exp_memahami: parseScore(b.exp_memahami),
    exp_mengaplikasi: parseScore(b.exp_mengaplikasi),
    exp_merefleksikan: parseScore(b.exp_merefleksikan),
  };

  const metrics = computeDeepLearningMetrics(scores);

  db.prepare(
    `INSERT INTO deep_learning_assessments (
      student_id, class_id, subject_id, semester_id, academic_year_id,
      p_keimanan, p_kewargaan, p_penalaran_kritis, p_kreativitas,
      p_kolaborasi, p_kemandirian, p_kesehatan, p_komunikasi,
      pr_berkesadaran, pr_bermakna, pr_menggembirakan,
      pr_berkesadaran_note, pr_bermakna_note, pr_menggembirakan_note,
      exp_memahami, exp_mengaplikasi, exp_merefleksikan,
      exp_memahami_note, exp_mengaplikasi_note, exp_merefleksikan_note,
      profile_avg, principles_avg, experience_avg, integrated_score, predicate, integration_note, teacher_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET
      class_id = excluded.class_id,
      p_keimanan = excluded.p_keimanan,
      p_kewargaan = excluded.p_kewargaan,
      p_penalaran_kritis = excluded.p_penalaran_kritis,
      p_kreativitas = excluded.p_kreativitas,
      p_kolaborasi = excluded.p_kolaborasi,
      p_kemandirian = excluded.p_kemandirian,
      p_kesehatan = excluded.p_kesehatan,
      p_komunikasi = excluded.p_komunikasi,
      pr_berkesadaran = excluded.pr_berkesadaran,
      pr_bermakna = excluded.pr_bermakna,
      pr_menggembirakan = excluded.pr_menggembirakan,
      pr_berkesadaran_note = excluded.pr_berkesadaran_note,
      pr_bermakna_note = excluded.pr_bermakna_note,
      pr_menggembirakan_note = excluded.pr_menggembirakan_note,
      exp_memahami = excluded.exp_memahami,
      exp_mengaplikasi = excluded.exp_mengaplikasi,
      exp_merefleksikan = excluded.exp_merefleksikan,
      exp_memahami_note = excluded.exp_memahami_note,
      exp_mengaplikasi_note = excluded.exp_mengaplikasi_note,
      exp_merefleksikan_note = excluded.exp_merefleksikan_note,
      profile_avg = excluded.profile_avg,
      principles_avg = excluded.principles_avg,
      experience_avg = excluded.experience_avg,
      integrated_score = excluded.integrated_score,
      predicate = excluded.predicate,
      integration_note = excluded.integration_note,
      teacher_id = excluded.teacher_id,
      updated_at = datetime('now')`
  ).run(
    studentId,
    classId,
    subjectId,
    semesterId,
    academicYearId,
    scores.p_keimanan,
    scores.p_kewargaan,
    scores.p_penalaran_kritis,
    scores.p_kreativitas,
    scores.p_kolaborasi,
    scores.p_kemandirian,
    scores.p_kesehatan,
    scores.p_komunikasi,
    scores.pr_berkesadaran,
    scores.pr_bermakna,
    scores.pr_menggembirakan,
    String(b.pr_berkesadaran_note || ''),
    String(b.pr_bermakna_note || ''),
    String(b.pr_menggembirakan_note || ''),
    scores.exp_memahami,
    scores.exp_mengaplikasi,
    scores.exp_merefleksikan,
    String(b.exp_memahami_note || ''),
    String(b.exp_mengaplikasi_note || ''),
    String(b.exp_merefleksikan_note || ''),
    metrics.profile_avg,
    metrics.principles_avg,
    metrics.experience_avg,
    metrics.integrated_score,
    metrics.predicate,
    String(b.integration_note || ''),
    req.user?.teacher_id ?? null
  );

  logAudit(
    req.user,
    'UPSERT_DEEP_LEARNING',
    'deep_learning_assessments',
    `${studentId}-${subjectId}`,
    null,
    metrics,
    `Simpan penilaian 8 Profil Lulusan & Pembelajaran Mendalam siswa #${studentId}`
  );
  res.json({ success: true, ...metrics });
});

app.patch('/api/deep-learning/inline', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const allowedFields = [
    'p_keimanan',
    'p_kewargaan',
    'p_penalaran_kritis',
    'p_kreativitas',
    'p_kolaborasi',
    'p_kemandirian',
    'p_kesehatan',
    'p_komunikasi',
    'pr_berkesadaran',
    'pr_bermakna',
    'pr_menggembirakan',
    'exp_memahami',
    'exp_mengaplikasi',
    'exp_merefleksikan',
  ] as const;

  const { student_id, class_id, subject_id, semester_id, academic_year_id, field, value } = req.body;
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!allowedFields.includes(field)) {
    res.status(400).json({ error: 'Kolom penilaian tidak valid.' });
    return;
  }

  const parsedVal =
    value === null || value === undefined || value === ''
      ? null
      : Math.max(0, Math.min(100, Number(Number(value).toFixed(2))));

  const existing = db
    .prepare(
      `SELECT * FROM deep_learning_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(student_id, subject_id, semester_id, academic_year_id) as Record<string, any> | undefined;

  const merged = { ...(existing || {}), [field]: parsedVal };
  const metrics = computeDeepLearningMetrics(merged);

  if (!existing) {
    db.prepare(
      `INSERT INTO deep_learning_assessments (
        student_id, class_id, subject_id, semester_id, academic_year_id, ${field},
        profile_avg, principles_avg, experience_avg, integrated_score, predicate, teacher_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).run(
      student_id,
      class_id,
      subject_id,
      semester_id,
      academic_year_id,
      parsedVal,
      metrics.profile_avg,
      metrics.principles_avg,
      metrics.experience_avg,
      metrics.integrated_score,
      metrics.predicate,
      req.user?.teacher_id ?? null
    );
  } else {
    db.prepare(
      `UPDATE deep_learning_assessments
       SET ${field} = ?, profile_avg = ?, principles_avg = ?, experience_avg = ?,
           integrated_score = ?, predicate = ?, teacher_id = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      parsedVal,
      metrics.profile_avg,
      metrics.principles_avg,
      metrics.experience_avg,
      metrics.integrated_score,
      metrics.predicate,
      req.user?.teacher_id ?? null,
      existing.id
    );
  }

  logAudit(req.user, 'INLINE_DEEP_LEARNING', 'deep_learning_assessments', `${student_id}-${field}`, null, parsedVal, `Edit ${field} = ${parsedVal}`);
  res.json({ success: true, ...metrics });
});

app.post('/api/deep-learning/observations', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const {
    student_id,
    class_id,
    subject_id,
    semester_id,
    academic_year_id,
    principle_type,
    experience_stage,
    profile_dimensions,
    score,
    teacher_observation,
    student_reflection,
    assessed_at,
  } = req.body;
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  const validPrinciples = ['Berkesadaran', 'Bermakna', 'Menggembirakan'];
  const validStages = ['Memahami', 'Mengaplikasi', 'Merefleksikan'];
  if (!validPrinciples.includes(principle_type) || !validStages.includes(experience_stage)) {
    res.status(400).json({ error: 'Prinsip atau tahap pengalaman belajar tidak valid.' });
    return;
  }

  const parsedScore = Math.max(0, Math.min(100, Number(score) || 0));
  const dims = Array.isArray(profile_dimensions) ? profile_dimensions : [];

  const info = db
    .prepare(
      `INSERT INTO deep_learning_observations (
        student_id, class_id, subject_id, semester_id, academic_year_id,
        principle_type, experience_stage, profile_dimensions_json,
        score, teacher_observation, student_reflection, assessed_at, teacher_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(student_id),
      Number(class_id),
      Number(subject_id),
      Number(semester_id),
      Number(academic_year_id),
      principle_type,
      experience_stage,
      JSON.stringify(dims),
      parsedScore,
      String(teacher_observation || '').trim(),
      String(student_reflection || '').trim(),
      assessed_at || new Date().toISOString().slice(0, 10),
      req.user?.teacher_id ?? null
    );

  logAudit(req.user, 'ADD_DEEP_LEARNING_OBS', 'deep_learning_observations', Number(info.lastInsertRowid), null, { principle_type, experience_stage, score: parsedScore }, `Tambah observasi pembelajaran mendalam siswa #${student_id}`);
  res.json({ id: Number(info.lastInsertRowid) });
});

app.delete('/api/deep-learning/observations/:id', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM deep_learning_observations WHERE id = ?`).get(id) as { subject_id?: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Observasi tidak ditemukan.' });
    return;
  }
  if (!assertTeacherSubjectAccess(req, res, Number(existing.subject_id))) return;
  db.prepare(`DELETE FROM deep_learning_observations WHERE id = ?`).run(id);
  logAudit(req.user, 'DELETE_DEEP_LEARNING_OBS', 'deep_learning_observations', id, existing, null, `Hapus observasi pembelajaran mendalam #${id}`);
  res.json({ success: true });
});

app.post('/api/deep-learning/import-bulk', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, rows } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    rows: Record<string, unknown>[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data Profil Lulusan & PM pada berkas kosong.' });
    return;
  }
  createServerBackup('pre_bulk', `${req.user?.full_name || 'Guru'} (Impor 8 Profil & PM)`);

  const studentRows = db.prepare(`SELECT id, nisn, class_id FROM students WHERE status = 'Aktif'`).all() as {
    id: number;
    nisn: string;
    class_id: number;
  }[];
  const studentMap = new Map(studentRows.map((s) => [s.nisn.trim(), s]));

  const parseScore = (v: unknown): number | null => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    if (Number.isNaN(n)) return null;
    return Math.max(0, Math.min(100, Number(n.toFixed(2))));
  };

  let updated = 0;
  const unmatched: string[] = [];

  const upsertStmt = db.prepare(
    `INSERT INTO deep_learning_assessments (
      student_id, class_id, subject_id, semester_id, academic_year_id,
      p_keimanan, p_kewargaan, p_penalaran_kritis, p_kreativitas,
      p_kolaborasi, p_kemandirian, p_kesehatan, p_komunikasi,
      pr_berkesadaran, pr_bermakna, pr_menggembirakan,
      exp_memahami, exp_mengaplikasi, exp_merefleksikan,
      profile_avg, principles_avg, experience_avg, integrated_score, predicate, integration_note, teacher_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET
      class_id = excluded.class_id,
      p_keimanan = COALESCE(excluded.p_keimanan, p_keimanan),
      p_kewargaan = COALESCE(excluded.p_kewargaan, p_kewargaan),
      p_penalaran_kritis = COALESCE(excluded.p_penalaran_kritis, p_penalaran_kritis),
      p_kreativitas = COALESCE(excluded.p_kreativitas, p_kreativitas),
      p_kolaborasi = COALESCE(excluded.p_kolaborasi, p_kolaborasi),
      p_kemandirian = COALESCE(excluded.p_kemandirian, p_kemandirian),
      p_kesehatan = COALESCE(excluded.p_kesehatan, p_kesehatan),
      p_komunikasi = COALESCE(excluded.p_komunikasi, p_komunikasi),
      pr_berkesadaran = COALESCE(excluded.pr_berkesadaran, pr_berkesadaran),
      pr_bermakna = COALESCE(excluded.pr_bermakna, pr_bermakna),
      pr_menggembirakan = COALESCE(excluded.pr_menggembirakan, pr_menggembirakan),
      exp_memahami = COALESCE(excluded.exp_memahami, exp_memahami),
      exp_mengaplikasi = COALESCE(excluded.exp_mengaplikasi, exp_mengaplikasi),
      exp_merefleksikan = COALESCE(excluded.exp_merefleksikan, exp_merefleksikan),
      profile_avg = excluded.profile_avg,
      principles_avg = excluded.principles_avg,
      experience_avg = excluded.experience_avg,
      integrated_score = excluded.integrated_score,
      predicate = excluded.predicate,
      integration_note = CASE WHEN excluded.integration_note != '' THEN excluded.integration_note ELSE integration_note END,
      teacher_id = excluded.teacher_id,
      updated_at = datetime('now')`
  );

  const tx = db.transaction(() => {
    for (const r of rows) {
      const nisn = String(r.nisn || '').trim();
      if (!nisn) continue;
      const st = studentMap.get(nisn);
      if (!st) {
        unmatched.push(nisn);
        continue;
      }

      const scores = {
        p_keimanan: parseScore(r.p_keimanan),
        p_kewargaan: parseScore(r.p_kewargaan),
        p_penalaran_kritis: parseScore(r.p_penalaran_kritis),
        p_kreativitas: parseScore(r.p_kreativitas),
        p_kolaborasi: parseScore(r.p_kolaborasi),
        p_kemandirian: parseScore(r.p_kemandirian),
        p_kesehatan: parseScore(r.p_kesehatan),
        p_komunikasi: parseScore(r.p_komunikasi),
        pr_berkesadaran: parseScore(r.pr_berkesadaran),
        pr_bermakna: parseScore(r.pr_bermakna),
        pr_menggembirakan: parseScore(r.pr_menggembirakan),
        exp_memahami: parseScore(r.exp_memahami),
        exp_mengaplikasi: parseScore(r.exp_mengaplikasi),
        exp_merefleksikan: parseScore(r.exp_merefleksikan),
      };
      if (Object.values(scores).every((v) => v === null) && !String(r.integration_note || '').trim()) continue;

      const metrics = computeDeepLearningMetrics(scores);
      upsertStmt.run(
        st.id,
        st.class_id,
        subject_id,
        semester_id,
        academic_year_id,
        scores.p_keimanan,
        scores.p_kewargaan,
        scores.p_penalaran_kritis,
        scores.p_kreativitas,
        scores.p_kolaborasi,
        scores.p_kemandirian,
        scores.p_kesehatan,
        scores.p_komunikasi,
        scores.pr_berkesadaran,
        scores.pr_bermakna,
        scores.pr_menggembirakan,
        scores.exp_memahami,
        scores.exp_mengaplikasi,
        scores.exp_merefleksikan,
        metrics.profile_avg,
        metrics.principles_avg,
        metrics.experience_avg,
        metrics.integrated_score,
        metrics.predicate,
        String(r.integration_note || '').trim(),
        req.user?.teacher_id ?? null
      );
      updated++;
    }
  });
  tx();

  logAudit(req.user, 'IMPORT_DEEP_LEARNING_BULK', 'deep_learning_assessments', subject_id, null, { updated, unmatched: unmatched.length }, `Impor ${updated} penilaian 8 Profil & PM`);
  res.json({ updated, unmatched });
});

app.post('/api/deep-learning/batch', authMiddleware, requireRole('admin', 'guru', 'wali_kelas'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, rows } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    rows: Record<string, any>[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!Array.isArray(rows)) {
    res.status(400).json({ error: 'Data matriks 8 Profil Lulusan & PM tidak valid.' });
    return;
  }

  const parseScore = (v: unknown): number | null => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    if (Number.isNaN(n)) return null;
    return Math.max(0, Math.min(100, Number(n.toFixed(2))));
  };

  const upsertStmt = db.prepare(
    `INSERT INTO deep_learning_assessments (
      student_id, class_id, subject_id, semester_id, academic_year_id,
      p_keimanan, p_kewargaan, p_penalaran_kritis, p_kreativitas,
      p_kolaborasi, p_kemandirian, p_kesehatan, p_komunikasi,
      pr_berkesadaran, pr_bermakna, pr_menggembirakan,
      exp_memahami, exp_mengaplikasi, exp_merefleksikan,
      profile_avg, principles_avg, experience_avg, integrated_score, predicate, integration_note, teacher_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET
      class_id = excluded.class_id,
      p_keimanan = excluded.p_keimanan,
      p_kewargaan = excluded.p_kewargaan,
      p_penalaran_kritis = excluded.p_penalaran_kritis,
      p_kreativitas = excluded.p_kreativitas,
      p_kolaborasi = excluded.p_kolaborasi,
      p_kemandirian = excluded.p_kemandirian,
      p_kesehatan = excluded.p_kesehatan,
      p_komunikasi = excluded.p_komunikasi,
      pr_berkesadaran = excluded.pr_berkesadaran,
      pr_bermakna = excluded.pr_bermakna,
      pr_menggembirakan = excluded.pr_menggembirakan,
      exp_memahami = excluded.exp_memahami,
      exp_mengaplikasi = excluded.exp_mengaplikasi,
      exp_merefleksikan = excluded.exp_merefleksikan,
      profile_avg = excluded.profile_avg,
      principles_avg = excluded.principles_avg,
      experience_avg = excluded.experience_avg,
      integrated_score = excluded.integrated_score,
      predicate = excluded.predicate,
      integration_note = CASE WHEN excluded.integration_note != '' THEN excluded.integration_note ELSE integration_note END,
      teacher_id = excluded.teacher_id,
      updated_at = datetime('now')`
  );

  let updated = 0;
  const updatedRows: Array<{
    student_id: number;
    profile_avg: number | null;
    principles_avg: number | null;
    experience_avg: number | null;
    integrated_score: number | null;
    predicate: string;
  }> = [];
  const tx = db.transaction(() => {
    for (const r of rows) {
      const stId = Number(r.student_id);
      const clsId = Number(r.class_id);
      if (!stId || !clsId) continue;

      const scores = {
        p_keimanan: parseScore(r.p_keimanan),
        p_kewargaan: parseScore(r.p_kewargaan),
        p_penalaran_kritis: parseScore(r.p_penalaran_kritis),
        p_kreativitas: parseScore(r.p_kreativitas),
        p_kolaborasi: parseScore(r.p_kolaborasi),
        p_kemandirian: parseScore(r.p_kemandirian),
        p_kesehatan: parseScore(r.p_kesehatan),
        p_komunikasi: parseScore(r.p_komunikasi),
        pr_berkesadaran: parseScore(r.pr_berkesadaran),
        pr_bermakna: parseScore(r.pr_bermakna),
        pr_menggembirakan: parseScore(r.pr_menggembirakan),
        exp_memahami: parseScore(r.exp_memahami),
        exp_mengaplikasi: parseScore(r.exp_mengaplikasi),
        exp_merefleksikan: parseScore(r.exp_merefleksikan),
      };
      if (Object.values(scores).every((v) => v === null) && !String(r.integration_note || '').trim()) continue;

      const metrics = computeDeepLearningMetrics(scores);
      upsertStmt.run(
        stId,
        clsId,
        Number(subject_id),
        Number(semester_id),
        Number(academic_year_id),
        scores.p_keimanan,
        scores.p_kewargaan,
        scores.p_penalaran_kritis,
        scores.p_kreativitas,
        scores.p_kolaborasi,
        scores.p_kemandirian,
        scores.p_kesehatan,
        scores.p_komunikasi,
        scores.pr_berkesadaran,
        scores.pr_bermakna,
        scores.pr_menggembirakan,
        scores.exp_memahami,
        scores.exp_mengaplikasi,
        scores.exp_merefleksikan,
        metrics.profile_avg,
        metrics.principles_avg,
        metrics.experience_avg,
        metrics.integrated_score,
        metrics.predicate,
        String(r.integration_note || '').trim(),
        req.user?.teacher_id ?? null
      );
      updated++;
      updatedRows.push({ student_id: stId, ...metrics });
    }
  });
  tx();

  logAudit(req.user, 'BATCH_SAVE_DEEP_LEARNING', 'deep_learning_assessments', subject_id, null, { updated }, `Simpan matriks 8 Profil & PM (${updated} siswa)`);
  res.json({ success: true, updated, updatedRows });
});

// 4. Ulangan Harian (Dynamic 10+ columns)
app.get('/api/daily-tests', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const classId = Number(req.query.class_id) || 0;
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;

  const students = db
    .prepare(
      `SELECT s.id, s.nisn, s.full_name, s.class_id, c.name as class_name
       FROM students s JOIN classes c ON s.class_id = c.id
       WHERE s.status = 'Aktif' ${classId ? 'AND s.class_id = ?' : ''}
       ORDER BY c.name ASC, s.full_name ASC`
    )
    .all(...(classId ? [classId] : []));

  const entries = db
    .prepare(
      `SELECT * FROM daily_tests WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ? ${classId ? 'AND class_id = ?' : ''} ORDER BY test_index ASC`
    )
    .all(...(classId ? [subjectId, semesterId, academicYearId, classId] : [subjectId, semesterId, academicYearId])) as any[];

  const maxIdxRow = db
    .prepare(
      `SELECT COALESCE(MAX(test_index), 10) as max_idx FROM daily_tests WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(subjectId, semesterId, academicYearId) as { max_idx: number };

  res.json({
    students,
    entries,
    columnCount: Math.max(10, maxIdxRow.max_idx),
  });
});

app.post('/api/daily-tests/cell', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { student_id, class_id, subject_id, semester_id, academic_year_id, test_index, test_name, topic, test_date, score, note } = req.body;
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  const parsedScore =
    score === null || score === undefined || score === '' ? null : Math.max(0, Math.min(100, Number(score)));

  const prev = db
    .prepare(
      `SELECT score FROM daily_tests WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? AND test_index = ?`
    )
    .get(student_id, subject_id, semester_id, academic_year_id, Number(test_index)) as { score: number | null } | undefined;

  db.prepare(
    `INSERT INTO daily_tests (student_id, class_id, subject_id, semester_id, academic_year_id, test_index, test_name, topic, test_date, score, note, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id, test_index) DO UPDATE SET
       test_name = excluded.test_name,
       topic = excluded.topic,
       test_date = excluded.test_date,
       score = excluded.score,
       note = excluded.note,
       teacher_id = excluded.teacher_id`
  ).run(
    student_id,
    class_id,
    subject_id,
    semester_id,
    academic_year_id,
    Number(test_index),
    test_name || `UH ${test_index}`,
    topic || '',
    test_date || new Date().toISOString().slice(0, 10),
    parsedScore,
    note || '',
    req.user?.teacher_id ?? null
  );

  recalculateStudentFinalGrade(student_id, class_id, subject_id, semester_id, academic_year_id);
  logAudit(
    req.user,
    'UPDATE_DAILY_TEST',
    'daily_tests',
    `${student_id}-UH${test_index}`,
    { score: prev?.score ?? null },
    { score: parsedScore },
    `Perbarui UH ${test_index} siswa #${student_id} (${prev?.score ?? '—'} -> ${parsedScore ?? '—'})`
  );
  res.json({ success: true });
});

app.post('/api/daily-tests/import-bulk', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, rows } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    rows: { nisn: string; tests: Record<string, string | number | null> }[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data ulangan harian pada berkas kosong.' });
    return;
  }
  createServerBackup('pre_bulk', `${req.user?.full_name || 'Guru'} (Impor UH)`);

  const studentRows = db.prepare(`SELECT id, nisn, class_id FROM students WHERE status = 'Aktif'`).all() as {
    id: number;
    nisn: string;
    class_id: number;
  }[];
  const studentMap = new Map(studentRows.map((s) => [s.nisn.trim(), s]));

  let updatedStudents = 0;
  let updatedCells = 0;
  const unmatched: string[] = [];

  const upsertUh = db.prepare(
    `INSERT INTO daily_tests (student_id, class_id, subject_id, semester_id, academic_year_id, test_index, test_name, topic, test_date, score, note, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, date('now'), ?, '', ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id, test_index) DO UPDATE SET
       score = excluded.score,
       teacher_id = excluded.teacher_id`
  );

  const tx = db.transaction(() => {
    for (const r of rows) {
      const nisn = String(r.nisn || '').trim();
      if (!nisn) continue;
      const st = studentMap.get(nisn);
      if (!st) {
        unmatched.push(nisn);
        continue;
      }

      let touched = false;
      for (const [k, rawVal] of Object.entries(r.tests || {})) {
        const idx = Number(k);
        if (!Number.isInteger(idx) || idx < 1 || idx > 50) continue;
        const sStr = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();
        const parsedScore = sStr === '' ? null : Number(sStr);
        if (parsedScore !== null && Number.isNaN(parsedScore)) continue;
        const clamped = parsedScore === null ? null : Math.max(0, Math.min(100, parsedScore));
        upsertUh.run(
          st.id,
          st.class_id,
          subject_id,
          semester_id,
          academic_year_id,
          idx,
          `UH ${idx}`,
          `Bab ${Math.ceil(idx / 2)}`,
          clamped,
          req.user?.teacher_id ?? null
        );
        updatedCells++;
        touched = true;
      }
      if (touched) {
        recalculateStudentFinalGrade(st.id, st.class_id, subject_id, semester_id, academic_year_id);
        updatedStudents++;
      }
    }
  });
  tx();

  logAudit(req.user, 'IMPORT_DAILY_TESTS_BULK', 'daily_tests', subject_id, null, { updatedStudents, updatedCells }, `Impor ${updatedCells} nilai UH (${updatedStudents} siswa)`);
  res.json({ updatedStudents, updatedCells, unmatched });
});

app.post('/api/daily-tests/batch', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, entries } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    entries: {
      student_id: number;
      class_id: number;
      test_index: number;
      test_name?: string;
      topic?: string;
      score: number | null;
    }[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!Array.isArray(entries)) {
    res.status(400).json({ error: 'Data ulangan harian tidak valid.' });
    return;
  }

  const selectOldUh = db.prepare(
    `SELECT score FROM daily_tests WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? AND test_index = ?`
  );
  const upsertUh = db.prepare(
    `INSERT INTO daily_tests (student_id, class_id, subject_id, semester_id, academic_year_id, test_index, test_name, topic, test_date, score, note, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, date('now'), ?, '', ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id, test_index) DO UPDATE SET
       score = excluded.score,
       teacher_id = excluded.teacher_id`
  );

  const touchedStudents = new Map<number, number>();
  const diffs: { student_id: number; test_index: number; before: number | null; after: number | null }[] = [];
  let savedCells = 0;

  const tx = db.transaction(() => {
    for (const e of entries) {
      const idx = Number(e.test_index);
      const stId = Number(e.student_id);
      const clsId = Number(e.class_id);
      if (!stId || !clsId || !Number.isInteger(idx) || idx < 1 || idx > 50) continue;
      const parsedScore =
        e.score === null || e.score === undefined || String(e.score) === ''
          ? null
          : Math.max(0, Math.min(100, Number(e.score)));
      const prev = selectOldUh.get(stId, Number(subject_id), Number(semester_id), Number(academic_year_id), idx) as
        | { score: number | null }
        | undefined;
      const oldScore = prev?.score ?? null;
      if (oldScore !== parsedScore && diffs.length < 30) {
        diffs.push({ student_id: stId, test_index: idx, before: oldScore, after: parsedScore });
      }
      upsertUh.run(
        stId,
        clsId,
        Number(subject_id),
        Number(semester_id),
        Number(academic_year_id),
        idx,
        e.test_name || `UH ${idx}`,
        e.topic || `Bab ${Math.ceil(idx / 2)}`,
        parsedScore,
        req.user?.teacher_id ?? null
      );
      savedCells++;
      touchedStudents.set(stId, clsId);
    }

    for (const [stId, clsId] of touchedStudents.entries()) {
      recalculateStudentFinalGrade(stId, clsId, Number(subject_id), Number(semester_id), Number(academic_year_id));
    }
  });
  tx();

  logAudit(
    req.user,
    'BATCH_SAVE_DAILY_TESTS',
    'daily_tests',
    subject_id,
    diffs.map((d) => ({ student_id: d.student_id, uh: d.test_index, score: d.before })),
    diffs.map((d) => ({ student_id: d.student_id, uh: d.test_index, score: d.after })),
    `Simpan tabel UH (${savedCells} sel, ${touchedStudents.size} siswa, ${diffs.length} perubahan nilai)`
  );
  res.json({ success: true, savedCells, updatedStudents: touchedStudents.size });
});

// 5. UTS & AAS/UAS
function handleExamRoutes(tableName: 'midterm_scores' | 'final_assessments', basePath: string) {
  app.get(basePath, authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
    const classId = Number(req.query.class_id) || 0;
    const subjectId = Number(req.query.subject_id) || 1;
    const semesterId = Number(req.query.semester_id) || 1;
    const academicYearId = Number(req.query.academic_year_id) || 1;

    const params: number[] = [subjectId, semesterId, academicYearId];
    let classFilter = '';
    if (classId) {
      classFilter = 'AND s.class_id = ?';
      params.push(classId);
    }

    const rows = db
      .prepare(
        `SELECT s.id as student_id, s.nisn, s.full_name as student_name, s.class_id, c.name as class_name,
          e.id, e.score, e.exam_date, e.note
         FROM students s
         JOIN classes c ON s.class_id = c.id
         LEFT JOIN ${tableName} e
           ON e.student_id = s.id AND e.subject_id = ? AND e.semester_id = ? AND e.academic_year_id = ?
         WHERE s.status = 'Aktif' ${classFilter}
         ORDER BY c.name ASC, s.full_name ASC`
      )
      .all(...params);
    res.json(rows);
  });

  app.post(basePath, authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
    const { entries, subject_id, semester_id, academic_year_id } = req.body as {
      entries: { student_id: number; class_id: number; score: number | null; exam_date: string; note: string }[];
      subject_id: number;
      semester_id: number;
      academic_year_id: number;
    };
    if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

    const selectOld = db.prepare(
      `SELECT score FROM ${tableName} WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    );
    const stmt = db.prepare(
      `INSERT INTO ${tableName} (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, note, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET
         score = excluded.score,
         exam_date = excluded.exam_date,
         note = excluded.note,
         teacher_id = excluded.teacher_id`
    );

    const diffs: { student_id: number; before: number | null; after: number | null }[] = [];
    const tx = db.transaction(() => {
      for (const e of entries) {
        const val =
          e.score === null || e.score === undefined || String(e.score) === ''
            ? null
            : Math.max(0, Math.min(100, Number(e.score)));
        const prev = selectOld.get(e.student_id, subject_id, semester_id, academic_year_id) as
          | { score: number | null }
          | undefined;
        const oldVal = prev?.score ?? null;
        if (oldVal !== val && diffs.length < 30) {
          diffs.push({ student_id: e.student_id, before: oldVal, after: val });
        }
        stmt.run(
          e.student_id,
          e.class_id,
          subject_id,
          semester_id,
          academic_year_id,
          val,
          e.exam_date || new Date().toISOString().slice(0, 10),
          e.note || '',
          req.user?.teacher_id ?? null
        );
        recalculateStudentFinalGrade(e.student_id, e.class_id, subject_id, semester_id, academic_year_id);
      }
    });
    tx();
    logAudit(
      req.user,
      `SAVE_${tableName.toUpperCase()}`,
      tableName,
      subject_id,
      diffs.map((d) => ({ student_id: d.student_id, score: d.before })),
      diffs.map((d) => ({ student_id: d.student_id, score: d.after })),
      `Simpan nilai ${tableName} (${entries.length} siswa, ${diffs.length} perubahan nilai)`
    );
    res.json({ success: true });
  });
}

handleExamRoutes('midterm_scores', '/api/midterm');
handleExamRoutes('final_assessments', '/api/final-exam');

// ==================== GRADE WEIGHTS & RECAPITULATION ====================

app.get('/api/grade-weights', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;
  const weight = getOrCreateWeight(subjectId, semesterId, academicYearId);
  const history = db
    .prepare(
      `SELECT gwh.*, s.name as subject_name
       FROM grade_weight_history gwh
       LEFT JOIN subjects s ON gwh.subject_id = s.id
       WHERE gwh.subject_id = ? AND gwh.semester_id = ?
       ORDER BY gwh.changed_at DESC, gwh.id DESC`
    )
    .all(subjectId, semesterId);
  res.json({ weight, history });
});

app.put('/api/grade-weights', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const {
    subject_id,
    semester_id,
    academic_year_id,
    w_initial,
    w_assignments,
    w_critical,
    w_daily,
    w_midterm,
    w_final,
    reason,
  } = req.body;
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  const weights = [w_initial, w_assignments, w_critical, w_daily, w_midterm, w_final].map(Number);
  if (weights.some((w) => Number.isNaN(w) || w < 0 || w > 100)) {
    res.status(400).json({ error: 'Setiap bobot harus bernilai antara 0% dan 100%.' });
    return;
  }
  const total = Number(weights.reduce((a, b) => a + b, 0).toFixed(2));
  if (Math.abs(total - 100) > 0.01) {
    res.status(400).json({ error: `Total bobot harus tepat 100% (saat ini ${total}%).` });
    return;
  }

  const old = getOrCreateWeight(subject_id, semester_id, academic_year_id);

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE grade_weights
       SET w_initial = ?, w_assignments = ?, w_critical = ?, w_daily = ?, w_midterm = ?, w_final = ?, updated_by = ?, updated_at = datetime('now')
       WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    ).run(
      weights[0],
      weights[1],
      weights[2],
      weights[3],
      weights[4],
      weights[5],
      req.user?.full_name || 'Guru',
      subject_id,
      semester_id,
      academic_year_id
    );

    db.prepare(
      `INSERT INTO grade_weight_history (subject_id, semester_id, w_initial, w_assignments, w_critical, w_daily, w_midterm, w_final, changed_by, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      subject_id,
      semester_id,
      weights[0],
      weights[1],
      weights[2],
      weights[3],
      weights[4],
      weights[5],
      req.user?.full_name || 'Guru',
      reason || 'Penyesuaian bobot penilaian'
    );
  });
  tx();

  recalculateAllForSubject(subject_id, semester_id, academic_year_id);
  logAudit(req.user, 'UPDATE_WEIGHTS', 'grade_weights', subject_id, old, weights, reason || 'Perubahan bobot nilai');
  res.json({ success: true });
});

app.put('/api/grade-weights/import-bulk', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { semester_id, academic_year_id, rows } = req.body as {
    semester_id: number;
    academic_year_id: number;
    rows: {
      code: string;
      w_initial: number;
      w_assignments: number;
      w_critical: number;
      w_daily: number;
      w_midterm: number;
      w_final: number;
      reason?: string;
    }[];
  };
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data bobot pada berkas kosong.' });
    return;
  }

  const subjects = db.prepare(`SELECT id, code, name FROM subjects`).all() as { id: number; code: string; name: string }[];
  const subjByCode = new Map(subjects.map((s) => [s.code.trim().toUpperCase(), s]));
  const subjByName = new Map(subjects.map((s) => [s.name.trim().toLowerCase(), s]));

  let updated = 0;
  const errors: string[] = [];
  const recalcIds: number[] = [];

  const isGuru = req.user?.role === 'guru';
  const allowedSubjectIds = new Set(req.user?.subject_ids || []);

  const tx = db.transaction(() => {
    for (const r of rows) {
      const code = String(r.code || '').trim();
      const subj = subjByCode.get(code.toUpperCase()) || subjByName.get(code.toLowerCase());
      if (!subj) {
        errors.push(`Mapel tidak dikenal: ${code || '(kosong)'}`);
        continue;
      }
      if (isGuru && !allowedSubjectIds.has(subj.id)) {
        errors.push(`${subj.code}: dilewati (bukan mata pelajaran yang Anda ampu).`);
        continue;
      }
      const w = [r.w_initial, r.w_assignments, r.w_critical, r.w_daily, r.w_midterm, r.w_final].map(Number);
      if (w.some((v) => Number.isNaN(v) || v < 0 || v > 100)) {
        errors.push(`${subj.code}: nilai bobot harus 0–100.`);
        continue;
      }
      const total = Number(w.reduce((a, b) => a + b, 0).toFixed(2));
      if (Math.abs(total - 100) > 0.01) {
        errors.push(`${subj.code}: total bobot ${total}% (harus 100%).`);
        continue;
      }
      getOrCreateWeight(subj.id, semester_id, academic_year_id);
      db.prepare(
        `UPDATE grade_weights
         SET w_initial = ?, w_assignments = ?, w_critical = ?, w_daily = ?, w_midterm = ?, w_final = ?, updated_by = ?, updated_at = datetime('now')
         WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ?`
      ).run(w[0], w[1], w[2], w[3], w[4], w[5], req.user?.full_name || 'Guru', subj.id, semester_id, academic_year_id);

      db.prepare(
        `INSERT INTO grade_weight_history (subject_id, semester_id, w_initial, w_assignments, w_critical, w_daily, w_midterm, w_final, changed_by, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        subj.id,
        semester_id,
        w[0],
        w[1],
        w[2],
        w[3],
        w[4],
        w[5],
        req.user?.full_name || 'Guru',
        r.reason || 'Impor konfigurasi bobot Excel'
      );

      recalcIds.push(subj.id);
      updated++;
    }
  });
  tx();

  for (const sid of recalcIds) {
    recalculateAllForSubject(sid, semester_id, academic_year_id);
  }

  if (isGuru && updated === 0 && errors.length > 0) {
    res.status(403).json({ error: 'Akses ditolak: Guru hanya dapat mengubah bobot pada mata pelajaran yang diampu.' });
    return;
  }

  logAudit(req.user, 'IMPORT_WEIGHTS_BULK', 'grade_weights', 'bulk', null, { updated, errors: errors.length }, `Impor konfigurasi bobot (${updated} mapel)`);
  res.json({ updated, errors });
});

app.get('/api/recapitulation', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;
  const classId = req.query.class_id ? Number(req.query.class_id) : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const sort = req.query.sort === 'asc' ? 'ASC' : req.query.sort === 'desc' ? 'DESC' : 'NAME';

  // Ensure all active students have a calculated row using batched NOT EXISTS inside a transaction
  const missingRecapStudents = db
    .prepare(
      `SELECT s.id, s.class_id FROM students s
       WHERE s.status = 'Aktif'
         ${classId ? 'AND s.class_id = ?' : ''}
         AND NOT EXISTS (
           SELECT 1 FROM final_grades fg
           WHERE fg.student_id = s.id AND fg.subject_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ?
         )`
    )
    .all(...(classId ? [classId, subjectId, semesterId, academicYearId] : [subjectId, semesterId, academicYearId])) as {
    id: number;
    class_id: number;
  }[];
  if (missingRecapStudents.length > 0) {
    const initRecapTx = db.transaction(() => {
      for (const st of missingRecapStudents) {
        recalculateStudentFinalGrade(st.id, st.class_id, subjectId, semesterId, academicYearId);
      }
    });
    initRecapTx();
  }

  let sql = `SELECT fg.*, s.nisn, s.full_name as student_name, s.gender, s.parent_name, s.parent_whatsapp,
      c.name as class_name, sub.name as subject_name, sub.kktp,
      (SELECT COUNT(*) FROM assignments a WHERE a.student_id = s.id AND a.subject_id = fg.subject_id AND a.semester_id = fg.semester_id AND a.score IS NOT NULL) as assignment_count,
      (SELECT COUNT(*) FROM critical_thinking ct WHERE ct.student_id = s.id AND ct.subject_id = fg.subject_id AND ct.semester_id = fg.semester_id) as critical_count,
      (SELECT COUNT(*) FROM daily_tests dt WHERE dt.student_id = s.id AND dt.subject_id = fg.subject_id AND dt.semester_id = fg.semester_id AND dt.score IS NOT NULL) as daily_count,
      (SELECT COUNT(*) FROM assignments a WHERE a.student_id = s.id AND a.subject_id = fg.subject_id AND a.semester_id = fg.semester_id AND a.attendance_status = 'H') as attendance_h,
      (SELECT COUNT(*) FROM assignments a WHERE a.student_id = s.id AND a.subject_id = fg.subject_id AND a.semester_id = fg.semester_id AND a.attendance_status = 'S') as attendance_s,
      (SELECT COUNT(*) FROM assignments a WHERE a.student_id = s.id AND a.subject_id = fg.subject_id AND a.semester_id = fg.semester_id AND a.attendance_status = 'I') as attendance_i,
      (SELECT COUNT(*) FROM assignments a WHERE a.student_id = s.id AND a.subject_id = fg.subject_id AND a.semester_id = fg.semester_id AND a.attendance_status = 'A') as attendance_a
    FROM final_grades fg
    JOIN students s ON fg.student_id = s.id
    JOIN classes c ON fg.class_id = c.id
    JOIN subjects sub ON fg.subject_id = sub.id
    WHERE fg.subject_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ? AND s.status = 'Aktif'`;

  const params: (string | number)[] = [subjectId, semesterId, academicYearId];
  if (classId) {
    sql += ` AND fg.class_id = ?`;
    params.push(classId);
  }
  if (search) {
    sql += ` AND (s.full_name LIKE ? OR s.nisn LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`);
  }

  if (sort === 'DESC') {
    sql += ` ORDER BY COALESCE(fg.final_score, -1) DESC, s.full_name ASC`;
  } else if (sort === 'ASC') {
    sql += ` ORDER BY COALESCE(fg.final_score, 999) ASC, s.full_name ASC`;
  } else {
    sql += ` ORDER BY c.name ASC, s.full_name ASC`;
  }

  const rows = db.prepare(sql).all(...params) as any[];
  res.json(
    rows.map((r) => ({
      ...r,
      missing_components: (() => {
        try {
          return JSON.parse(r.missing_components_json || '[]');
        } catch {
          return [];
        }
      })(),
    }))
  );
});

// Direct inline edit from Recapitulation Table (auto-save)
app.patch('/api/recapitulation/inline', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { student_id, class_id, subject_id, semester_id, academic_year_id, field, value } = req.body as {
    student_id: number;
    class_id: number;
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    field: 'initial_score' | 'midterm_score' | 'final_exam_score' | 'teacher_note';
    value: number | string | null;
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  if (field === 'teacher_note') {
    const oldGrade = db
      .prepare(`SELECT teacher_note FROM final_grades WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`)
      .get(student_id, subject_id, semester_id, academic_year_id) as { teacher_note?: string } | undefined;
    db.prepare(
      `UPDATE final_grades SET teacher_note = ?, updated_at = datetime('now')
       WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    ).run(String(value || ''), student_id, subject_id, semester_id, academic_year_id);
    logAudit(req.user, 'UPDATE_TEACHER_NOTE', 'final_grades', student_id, oldGrade?.teacher_note ?? '', String(value || ''), `Perbarui catatan guru siswa #${student_id}`);
    res.json({ success: true });
    return;
  }

  const parsed =
    value === null || value === undefined || value === '' ? null : Math.max(0, Math.min(100, Number(value)));

  let oldFieldVal: number | null = null;
  if (field === 'initial_score') {
    const prev = db
      .prepare(`SELECT score FROM initial_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`)
      .get(student_id, subject_id, semester_id, academic_year_id) as { score: number | null } | undefined;
    oldFieldVal = prev?.score ?? null;
    db.prepare(
      `INSERT INTO initial_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, assessed_at, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
       ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score`
    ).run(student_id, class_id, subject_id, semester_id, academic_year_id, parsed, req.user?.teacher_id ?? null);
  } else if (field === 'midterm_score') {
    const prev = db
      .prepare(`SELECT score FROM midterm_scores WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`)
      .get(student_id, subject_id, semester_id, academic_year_id) as { score: number | null } | undefined;
    oldFieldVal = prev?.score ?? null;
    db.prepare(
      `INSERT INTO midterm_scores (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
       ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score`
    ).run(student_id, class_id, subject_id, semester_id, academic_year_id, parsed, req.user?.teacher_id ?? null);
  } else if (field === 'final_exam_score') {
    const prev = db
      .prepare(`SELECT score FROM final_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`)
      .get(student_id, subject_id, semester_id, academic_year_id) as { score: number | null } | undefined;
    oldFieldVal = prev?.score ?? null;
    db.prepare(
      `INSERT INTO final_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
       ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score`
    ).run(student_id, class_id, subject_id, semester_id, academic_year_id, parsed, req.user?.teacher_id ?? null);
  } else {
    res.status(400).json({ error: 'Kolom tidak mendukung pengeditan langsung.' });
    return;
  }

  recalculateStudentFinalGrade(student_id, class_id, subject_id, semester_id, academic_year_id);
  const updated = db
    .prepare(
      `SELECT * FROM final_grades WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(student_id, subject_id, semester_id, academic_year_id);

  logAudit(
    req.user,
    'INLINE_GRADE_EDIT',
    'final_grades',
    `${student_id}-${field}`,
    { field, score: oldFieldVal },
    { field, score: parsed },
    `Edit langsung ${field}: ${oldFieldVal ?? '—'} -> ${parsed ?? '—'}`
  );
  res.json({ success: true, updated });
});

app.post('/api/recapitulation/batch', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, rows } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    rows: {
      student_id: number;
      class_id: number;
      initial_score: number | null;
      midterm_score: number | null;
      final_exam_score: number | null;
    }[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;
  if (!Array.isArray(rows)) {
    res.status(400).json({ error: 'Data rekapitulasi nilai tidak valid.' });
    return;
  }

  const parseNum = (v: unknown) =>
    v === null || v === undefined || String(v).trim() === '' ? null : Math.max(0, Math.min(100, Number(v)));

  const selectPrevGrade = db.prepare(
    `SELECT initial_score, midterm_score, final_exam_score, final_score FROM final_grades WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
  );
  const upsertInit = db.prepare(
    `INSERT INTO initial_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, assessed_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score, teacher_id = excluded.teacher_id`
  );
  const upsertMid = db.prepare(
    `INSERT INTO midterm_scores (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score, teacher_id = excluded.teacher_id`
  );
  const upsertFinal = db.prepare(
    `INSERT INTO final_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
     ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score, teacher_id = excluded.teacher_id`
  );

  const clearInit = db.prepare(
    `UPDATE initial_assessments SET score = NULL WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
  );
  const clearMid = db.prepare(
    `UPDATE midterm_scores SET score = NULL WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
  );
  const clearFinal = db.prepare(
    `UPDATE final_assessments SET score = NULL WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
  );

  const selectUpdatedGrade = db.prepare(
    `SELECT * FROM final_grades WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
  );
  let updated = 0;
  const updatedRows: any[] = [];
  const beforeDiffs: Record<string, unknown>[] = [];
  const afterDiffs: Record<string, unknown>[] = [];

  const tx = db.transaction(() => {
    for (const r of rows) {
      const stId = Number(r.student_id);
      const clsId = Number(r.class_id);
      if (!stId || !clsId) continue;

      const prev = selectPrevGrade.get(stId, Number(subject_id), Number(semester_id), Number(academic_year_id)) as
        | { initial_score: number | null; midterm_score: number | null; final_exam_score: number | null; final_score: number | null }
        | undefined;

      const initVal = parseNum(r.initial_score);
      const midVal = parseNum(r.midterm_score);
      const finVal = parseNum(r.final_exam_score);

      if (initVal !== null) upsertInit.run(stId, clsId, subject_id, semester_id, academic_year_id, initVal, req.user?.teacher_id ?? null);
      else clearInit.run(stId, subject_id, semester_id, academic_year_id);

      if (midVal !== null) upsertMid.run(stId, clsId, subject_id, semester_id, academic_year_id, midVal, req.user?.teacher_id ?? null);
      else clearMid.run(stId, subject_id, semester_id, academic_year_id);

      if (finVal !== null) upsertFinal.run(stId, clsId, subject_id, semester_id, academic_year_id, finVal, req.user?.teacher_id ?? null);
      else clearFinal.run(stId, subject_id, semester_id, academic_year_id);

      recalculateStudentFinalGrade(stId, clsId, Number(subject_id), Number(semester_id), Number(academic_year_id));
      const g = selectUpdatedGrade.get(stId, Number(subject_id), Number(semester_id), Number(academic_year_id)) as any;
      if (g) {
        updatedRows.push(g);
        if (
          prev &&
          (prev.initial_score !== initVal || prev.midterm_score !== midVal || prev.final_exam_score !== finVal) &&
          beforeDiffs.length < 25
        ) {
          beforeDiffs.push({
            student_id: stId,
            awal: prev.initial_score,
            uts: prev.midterm_score,
            aas: prev.final_exam_score,
            akhir: prev.final_score,
          });
          afterDiffs.push({
            student_id: stId,
            awal: initVal,
            uts: midVal,
            aas: finVal,
            akhir: g.final_score,
          });
        }
      }
      updated++;
    }
  });
  tx();

  logAudit(
    req.user,
    'BATCH_SAVE_RECAP',
    'final_grades',
    subject_id,
    beforeDiffs,
    afterDiffs,
    `Simpan rekapitulasi nilai (${updated} siswa, ${beforeDiffs.length} perubahan)`
  );
  res.json({ success: true, updated, updatedRows });
});

// ==================== GRADE PUBLICATION CONTROLS ====================

app.get('/api/publications', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;
  const classId = req.query.class_id ? Number(req.query.class_id) : null;

  if (classId) {
    const row = db
      .prepare(
        `SELECT * FROM grade_publications
         WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
      )
      .get(subjectId, classId, semesterId, academicYearId) as any;

    res.json({
      subject_id: subjectId,
      class_id: classId,
      semester_id: semesterId,
      academic_year_id: academicYearId,
      is_published: Boolean(row && row.is_published === 1),
      published_by: row?.published_by || '',
      published_at: row?.published_at || '',
      unpublished_by: row?.unpublished_by || '',
      unpublished_at: row?.unpublished_at || '',
    });
    return;
  }

  const totalClasses = (db.prepare(`SELECT COUNT(*) as cnt FROM classes`).get() as { cnt: number }).cnt;
  const pubRows = db
    .prepare(
      `SELECT * FROM grade_publications
       WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ? AND is_published = 1
       ORDER BY published_at DESC`
    )
    .all(subjectId, semesterId, academicYearId) as any[];

  res.json({
    subject_id: subjectId,
    class_id: null,
    semester_id: semesterId,
    academic_year_id: academicYearId,
    is_published: pubRows.length > 0 && pubRows.length >= totalClasses,
    published_classes_count: pubRows.length,
    total_classes_count: totalClasses,
    published_by: pubRows[0]?.published_by || '',
    published_at: pubRows[0]?.published_at || '',
  });
});

app.post('/api/publications/publish', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { subject_id, class_id, semester_id, academic_year_id, note } = req.body as {
    subject_id: number;
    class_id?: number | null;
    semester_id: number;
    academic_year_id: number;
    note?: string;
  };
  const subjId = Number(subject_id) || 1;
  const semId = Number(semester_id) || 1;
  const yearId = Number(academic_year_id) || 1;
  if (!assertTeacherSubjectAccess(req, res, subjId)) return;

  const targetClassIds = class_id
    ? [Number(class_id)]
    : (db.prepare(`SELECT id FROM classes ORDER BY id ASC`).all() as { id: number }[]).map((c) => c.id);

  const upsertPub = db.prepare(
    `INSERT INTO grade_publications (subject_id, class_id, semester_id, academic_year_id, is_published, published_by, published_at, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, datetime('now'), datetime('now'))
     ON CONFLICT(subject_id, class_id, semester_id, academic_year_id) DO UPDATE SET
       is_published = 1,
       published_by = excluded.published_by,
       published_at = datetime('now'),
       updated_at = datetime('now')`
  );

  const selectClassGrades = db.prepare(
    `SELECT fg.student_id, fg.final_score, fg.predicate, fg.completeness_status
     FROM final_grades fg
     JOIN students s ON fg.student_id = s.id
     WHERE fg.subject_id = ? AND fg.class_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ? AND s.status = 'Aktif'`
  );

  const insertHistory = db.prepare(
    `INSERT INTO grade_publication_history (subject_id, class_id, semester_id, academic_year_id, action, actor_name, actor_role, student_snapshots_json, note)
     VALUES (?, ?, ?, ?, 'PUBLISHED', ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    for (const cid of targetClassIds) {
      upsertPub.run(subjId, cid, semId, yearId, req.user?.full_name || 'Guru');
      const snaps = selectClassGrades.all(subjId, cid, semId, yearId);
      insertHistory.run(
        subjId,
        cid,
        semId,
        yearId,
        req.user?.full_name || 'Guru',
        req.user?.role || 'guru',
        JSON.stringify(snaps),
        String(note || 'Publikasi nilai resmi ke Portal Hasil Belajar Siswa')
      );
    }
  });
  tx();

  logAudit(
    req.user,
    'PUBLISH_GRADES',
    'grade_publications',
    `${subjId}-${class_id || 'all'}`,
    { is_published: false },
    { is_published: true, classes: targetClassIds.length },
    `Publikasikan nilai mapel #${subjId} (${targetClassIds.length} kelas) ke Portal Siswa`
  );
  res.json({ success: true, is_published: true, published_classes: targetClassIds.length });
});

app.post('/api/publications/unpublish', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { subject_id, class_id, semester_id, academic_year_id, note } = req.body as {
    subject_id: number;
    class_id?: number | null;
    semester_id: number;
    academic_year_id: number;
    note?: string;
  };
  const subjId = Number(subject_id) || 1;
  const semId = Number(semester_id) || 1;
  const yearId = Number(academic_year_id) || 1;
  if (!assertTeacherSubjectAccess(req, res, subjId)) return;

  const targetClassIds = class_id
    ? [Number(class_id)]
    : (db.prepare(`SELECT id FROM classes ORDER BY id ASC`).all() as { id: number }[]).map((c) => c.id);

  const upsertUnpub = db.prepare(
    `INSERT INTO grade_publications (subject_id, class_id, semester_id, academic_year_id, is_published, unpublished_by, unpublished_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, datetime('now'), datetime('now'))
     ON CONFLICT(subject_id, class_id, semester_id, academic_year_id) DO UPDATE SET
       is_published = 0,
       unpublished_by = excluded.unpublished_by,
       unpublished_at = datetime('now'),
       updated_at = datetime('now')`
  );

  const insertHistory = db.prepare(
    `INSERT INTO grade_publication_history (subject_id, class_id, semester_id, academic_year_id, action, actor_name, actor_role, student_snapshots_json, note)
     VALUES (?, ?, ?, ?, 'UNPUBLISHED', ?, ?, '[]', ?)`
  );

  const tx = db.transaction(() => {
    for (const cid of targetClassIds) {
      upsertUnpub.run(subjId, cid, semId, yearId, req.user?.full_name || 'Guru');
      insertHistory.run(
        subjId,
        cid,
        semId,
        yearId,
        req.user?.full_name || 'Guru',
        req.user?.role || 'guru',
        String(note || 'Penarikan publikasi sementara (nilai tetap tersimpan di database)')
      );
    }
  });
  tx();

  logAudit(
    req.user,
    'UNPUBLISH_GRADES',
    'grade_publications',
    `${subjId}-${class_id || 'all'}`,
    { is_published: true },
    { is_published: false, classes: targetClassIds.length },
    `Tarik publikasi nilai mapel #${subjId} (${targetClassIds.length} kelas) tanpa menghapus data`
  );
  res.json({ success: true, is_published: false, unpublished_classes: targetClassIds.length });
});

// Full Student Academic Profile (for Staff viewing any student OR Student viewing own profile)
app.get('/api/students/:id/profile', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req, res) => {
  const studentId = Number(req.params.id);
  const subjectId = Number(req.query.subject_id) || 1;
  const semesterId = Number(req.query.semester_id) || 1;
  const academicYearId = Number(req.query.academic_year_id) || 1;

  const student = db
    .prepare(
      `SELECT s.*, c.name as class_name, t.full_name as homeroom_teacher_name
       FROM students s
       JOIN classes c ON s.class_id = c.id
       LEFT JOIN teachers t ON c.homeroom_teacher_id = t.id
       WHERE s.id = ?`
    )
    .get(studentId) as any;
  if (!student) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }

  recalculateStudentFinalGrade(studentId, student.class_id, subjectId, semesterId, academicYearId);

  const finalGrade = db
    .prepare(
      `SELECT fg.*, sub.name as subject_name, sub.kktp, t.full_name as subject_teacher_name
       FROM final_grades fg
       JOIN subjects sub ON fg.subject_id = sub.id
       LEFT JOIN teachers t ON sub.teacher_id = t.id
       WHERE fg.student_id = ? AND fg.subject_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ?`
    )
    .get(studentId, subjectId, semesterId, academicYearId) as any;

  const assignments = db
    .prepare(
      `SELECT * FROM assignments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY meeting_number ASC`
    )
    .all(studentId, subjectId, semesterId, academicYearId);

  const criticalThinking = db
    .prepare(
      `SELECT * FROM critical_thinking WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY assessed_at DESC`
    )
    .all(studentId, subjectId, semesterId, academicYearId);

  const dailyTests = db
    .prepare(
      `SELECT * FROM daily_tests WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY test_index ASC`
    )
    .all(studentId, subjectId, semesterId, academicYearId);

  const allSubjectGrades = db
    .prepare(
      `SELECT fg.*, sub.name as subject_name, sub.kktp
       FROM final_grades fg
       JOIN subjects sub ON fg.subject_id = sub.id
       WHERE fg.student_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ?
       ORDER BY sub.name ASC`
    )
    .all(studentId, semesterId, academicYearId);

  const deepLearning = db
    .prepare(
      `SELECT * FROM deep_learning_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(studentId, subjectId, semesterId, academicYearId);

  const deepLearningObservations = db
    .prepare(
      `SELECT * FROM deep_learning_observations WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY assessed_at DESC, id DESC LIMIT 20`
    )
    .all(studentId, subjectId, semesterId, academicYearId)
    .map((o: any) => ({
      ...o,
      profile_dimensions: (() => {
        try {
          return JSON.parse(o.profile_dimensions_json || '[]');
        } catch {
          return [];
        }
      })(),
    }));

  res.json({
    student,
    finalGrade: finalGrade
      ? {
          ...finalGrade,
          missing_components: JSON.parse(finalGrade.missing_components_json || '[]'),
        }
      : null,
    assignments,
    criticalThinking,
    dailyTests,
    allSubjectGrades,
    deepLearning: deepLearning || null,
    deepLearningObservations,
  });
});

// Dedicated Student Self-Service Portal (strictly isolated to req.user.student_id & published grades only)
app.get('/api/student-portal/me', authMiddleware, requireRole('siswa'), (req: AuthedRequest, res) => {
  const studentId = req.user?.student_id;
  if (!studentId) {
    res.status(404).json({ error: 'Profil siswa belum terhubung.' });
    return;
  }

  const subjectId = Number(req.query.subject_id) || 1;
  const semesters = db.prepare(`SELECT * FROM semesters ORDER BY id ASC`).all() as any[];
  const activeSem = semesters.find((s) => s.is_active === 1) || semesters[0];
  const semesterId = Number(req.query.semester_id) || activeSem?.id || 1;
  const academicYearId = activeSem?.academic_year_id || 1;

  const student = db
    .prepare(
      `SELECT s.id, s.nisn, s.nipd, s.full_name, s.gender, s.class_id, s.status, c.name as class_name, t.full_name as homeroom_teacher_name
       FROM students s
       JOIN classes c ON s.class_id = c.id
       LEFT JOIN teachers t ON c.homeroom_teacher_id = t.id
       WHERE s.id = ?`
    )
    .get(studentId) as any;

  if (!student) {
    res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
    return;
  }

  const subjects = db
    .prepare(
      `SELECT s.*, t.full_name as teacher_name
       FROM subjects s LEFT JOIN teachers t ON s.teacher_id = t.id ORDER BY s.name ASC`
    )
    .all() as any[];

  const pubRows = db
    .prepare(
      `SELECT * FROM grade_publications
       WHERE class_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .all(student.class_id, semesterId, academicYearId) as any[];
  const pubBySubject = new Map<number, any>(pubRows.map((p) => [Number(p.subject_id), p]));

  const activePub = pubBySubject.get(subjectId);
  const isPublished = Boolean(activePub && activePub.is_published === 1);

  recalculateStudentFinalGrade(studentId, student.class_id, subjectId, semesterId, academicYearId);

  const activeSubMeta = subjects.find((s) => s.id === subjectId);

  let finalGrade: any = null;
  let assignments: any[] = [];
  let criticalThinking: any[] = [];
  let dailyTests: any[] = [];
  let deepLearning: any = null;
  let deepLearningObservations: any[] = [];

  if (isPublished) {
    const rawFg = db
      .prepare(
        `SELECT fg.*, sub.name as subject_name, sub.kktp, t.full_name as subject_teacher_name
         FROM final_grades fg
         JOIN subjects sub ON fg.subject_id = sub.id
         LEFT JOIN teachers t ON sub.teacher_id = t.id
         WHERE fg.student_id = ? AND fg.subject_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ?`
      )
      .get(studentId, subjectId, semesterId, academicYearId) as any;

    finalGrade = rawFg
      ? {
          ...rawFg,
          is_published: true,
          publication_status: 'SUDAH DIPUBLIKASIKAN',
          published_at: activePub?.published_at || '',
          published_by: activePub?.published_by || '',
          missing_components: JSON.parse(rawFg.missing_components_json || '[]'),
        }
      : {
          student_id: studentId,
          subject_id: subjectId,
          subject_name: activeSubMeta?.name || 'Mata Pelajaran',
          subject_teacher_name: activeSubMeta?.teacher_name || '—',
          kktp: activeSubMeta?.kktp ?? 75,
          is_published: true,
          publication_status: 'SUDAH DIPUBLIKASIKAN',
          published_at: activePub?.published_at || '',
          published_by: activePub?.published_by || '',
          final_score: null,
          predicate: 'Belum Dinilai',
          is_passed: 0,
          completeness_status: 'BELUM LENGKAP',
          missing_components: [],
          teacher_note: '',
        };

    assignments = db
      .prepare(
        `SELECT * FROM assignments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY meeting_number ASC`
      )
      .all(studentId, subjectId, semesterId, academicYearId);

    criticalThinking = db
      .prepare(
        `SELECT * FROM critical_thinking WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY assessed_at DESC`
      )
      .all(studentId, subjectId, semesterId, academicYearId);

    dailyTests = db
      .prepare(
        `SELECT * FROM daily_tests WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY test_index ASC`
      )
      .all(studentId, subjectId, semesterId, academicYearId);

    deepLearning =
      db
        .prepare(
          `SELECT * FROM deep_learning_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
        )
        .get(studentId, subjectId, semesterId, academicYearId) || null;

    deepLearningObservations = db
      .prepare(
        `SELECT * FROM deep_learning_observations WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? ORDER BY assessed_at DESC, id DESC LIMIT 20`
      )
      .all(studentId, subjectId, semesterId, academicYearId)
      .map((o: any) => ({
        ...o,
        profile_dimensions: (() => {
          try {
            return JSON.parse(o.profile_dimensions_json || '[]');
          } catch {
            return [];
          }
        })(),
      }));
  } else {
    // Unpublished grades are strictly masked and never returned to the student client
    finalGrade = {
      student_id: studentId,
      class_id: student.class_id,
      subject_id: subjectId,
      subject_name: activeSubMeta?.name || 'Mata Pelajaran',
      subject_teacher_name: activeSubMeta?.teacher_name || '—',
      kktp: activeSubMeta?.kktp ?? 75,
      semester_id: semesterId,
      academic_year_id: academicYearId,
      initial_score: null,
      assignment_avg: null,
      assignment_count: 0,
      critical_avg: null,
      critical_count: 0,
      daily_avg: null,
      daily_count: 0,
      midterm_score: null,
      final_exam_score: null,
      final_score: null,
      predicate: 'BELUM DIPUBLIKASIKAN',
      is_passed: 0,
      completeness_status: 'BELUM DIPUBLIKASIKAN',
      missing_components: [],
      teacher_note: '',
      is_published: false,
      publication_status: 'BELUM DIPUBLIKASIKAN',
    };
  }

  const fgRows = db
    .prepare(
      `SELECT fg.*
       FROM final_grades fg
       WHERE fg.student_id = ? AND fg.semester_id = ? AND fg.academic_year_id = ?`
    )
    .all(studentId, semesterId, academicYearId) as any[];
  const fgBySubject = new Map<number, any>(fgRows.map((r) => [Number(r.subject_id), r]));

  const allSubjectGrades = subjects.map((sub) => {
    const pub = pubBySubject.get(sub.id);
    const subPublished = Boolean(pub && pub.is_published === 1);
    const fg = fgBySubject.get(sub.id);
    if (!subPublished) {
      return {
        student_id: studentId,
        class_id: student.class_id,
        class_name: student.class_name,
        subject_id: sub.id,
        subject_name: sub.name,
        kktp: sub.kktp,
        semester_id: semesterId,
        academic_year_id: academicYearId,
        initial_score: null,
        assignment_avg: null,
        assignment_count: 0,
        critical_avg: null,
        critical_count: 0,
        daily_avg: null,
        daily_count: 0,
        midterm_score: null,
        final_exam_score: null,
        final_score: null,
        predicate: 'BELUM DIPUBLIKASIKAN',
        is_passed: 0,
        completeness_status: 'BELUM DIPUBLIKASIKAN',
        missing_components: [],
        teacher_note: '',
        is_published: false,
        publication_status: 'BELUM DIPUBLIKASIKAN',
      };
    }
    return {
      student_id: studentId,
      class_id: student.class_id,
      class_name: student.class_name,
      subject_id: sub.id,
      subject_name: sub.name,
      kktp: sub.kktp,
      semester_id: semesterId,
      academic_year_id: academicYearId,
      initial_score: fg?.initial_score ?? null,
      assignment_avg: fg?.assignment_avg ?? null,
      assignment_count: fg?.assignment_count ?? 0,
      critical_avg: fg?.critical_avg ?? null,
      critical_count: fg?.critical_count ?? 0,
      daily_avg: fg?.daily_avg ?? null,
      daily_count: fg?.daily_count ?? 0,
      midterm_score: fg?.midterm_score ?? null,
      final_exam_score: fg?.final_exam_score ?? null,
      final_score: fg?.final_score ?? null,
      predicate: fg?.predicate || 'Belum Dinilai',
      is_passed: fg?.is_passed ?? 0,
      completeness_status: fg?.completeness_status || 'BELUM LENGKAP',
      missing_components: [],
      teacher_note: fg?.teacher_note || '',
      is_published: true,
      publication_status: 'SUDAH DIPUBLIKASIKAN',
      published_at: pub?.published_at || '',
    };
  });

  // Published grade history (strictly filtered to currently-published subjects and this student only)
  const rawPubHistory = db
    .prepare(
      `SELECT h.id, h.subject_id, sub.name as subject_name, h.actor_name, h.created_at, h.student_snapshots_json
       FROM grade_publication_history h
       JOIN subjects sub ON h.subject_id = sub.id
       WHERE h.class_id = ? AND h.semester_id = ? AND h.academic_year_id = ? AND h.action = 'PUBLISHED'
       ORDER BY h.id DESC
       LIMIT 40`
    )
    .all(student.class_id, semesterId, academicYearId) as any[];

  const publishedHistory: any[] = [];
  for (const h of rawPubHistory) {
    const pub = pubBySubject.get(Number(h.subject_id));
    if (!pub || pub.is_published !== 1) continue;
    try {
      const snaps = JSON.parse(h.student_snapshots_json || '[]') as {
        student_id: number;
        final_score: number | null;
        predicate: string;
        completeness_status: string;
      }[];
      const mine = snaps.find((s) => Number(s.student_id) === Number(studentId));
      if (mine) {
        publishedHistory.push({
          id: h.id,
          subject_id: h.subject_id,
          subject_name: h.subject_name,
          published_at: h.created_at,
          published_by: h.actor_name,
          final_score: mine.final_score,
          predicate: mine.predicate,
          completeness_status: mine.completeness_status,
        });
      }
    } catch {
      // ignore malformed snapshot
    }
  }

  res.json({
    student,
    subjects,
    semesters,
    activeSemesterId: semesterId,
    isPublished,
    publicationStatus: isPublished ? 'SUDAH DIPUBLIKASIKAN' : 'BELUM DIPUBLIKASIKAN',
    finalGrade,
    assignments,
    criticalThinking,
    dailyTests,
    allSubjectGrades,
    deepLearning,
    deepLearningObservations,
    publishedHistory,
  });
});

// ==================== WHATSAPP NOTIFICATIONS & MONTHLY AUTO REPORTS ====================

function formatWaPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return `62${digits}`;
}

async function dispatchWhatsappWebhook(phone: string, message: string): Promise<'Terkirim' | 'Simulasi Web'> {
  const webhookUrl = process.env.WHATSAPP_WEBHOOK_URL?.trim();
  if (!webhookUrl) return 'Simulasi Web';
  try {
    const parsed = new URL(webhookUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return 'Simulasi Web';
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.WHATSAPP_API_TOKEN ? { Authorization: `Bearer ${process.env.WHATSAPP_API_TOKEN}` } : {}),
      },
      body: JSON.stringify({ target: phone, phone, message }),
    });
    return resp.ok ? 'Terkirim' : 'Simulasi Web';
  } catch {
    return 'Simulasi Web';
  }
}

app.get('/api/whatsapp/notifications', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (_req, res) => {
  const rows = db.prepare(`SELECT * FROM whatsapp_notifications ORDER BY id DESC LIMIT 100`).all();
  res.json(rows);
});

app.post('/api/whatsapp/send', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), async (req: AuthedRequest, res) => {
  const { student_id, student_name, class_name, recipient_name, recipient_phone, notification_type, message_body } =
    req.body;
  const phone = formatWaPhone(recipient_phone);
  if (!phone || !message_body) {
    res.status(400).json({ error: 'Nomor WhatsApp dan isi pesan wajib diisi.' });
    return;
  }
  const waLink = `https://wa.me/${phone}?text=${encodeURIComponent(String(message_body))}`;
  const status = await dispatchWhatsappWebhook(phone, String(message_body));

  const info = db
    .prepare(
      `INSERT INTO whatsapp_notifications (student_id, student_name, class_name, recipient_name, recipient_phone, notification_type, message_body, delivery_status, wa_link, sent_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      student_id || null,
      String(student_name || 'Siswa'),
      String(class_name || ''),
      String(recipient_name || 'Wali Murid'),
      phone,
      String(notification_type || 'nilai_baru'),
      String(message_body),
      status,
      waLink,
      req.user?.full_name || 'Guru'
    );

  logAudit(req.user, 'SEND_WHATSAPP', 'whatsapp_notifications', Number(info.lastInsertRowid), null, { phone, notification_type }, `Kirim notifikasi WhatsApp ke ${recipient_name}`);
  res.json({ id: Number(info.lastInsertRowid), wa_link: waLink, delivery_status: status });
});

app.get('/api/monthly-reports', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, c.name as class_name, sub.name as subject_name
       FROM monthly_report_schedules m
       LEFT JOIN classes c ON m.class_id = c.id
       LEFT JOIN subjects sub ON m.subject_id = sub.id
       ORDER BY m.id DESC`
    )
    .all();
  res.json(rows);
});

app.post('/api/monthly-reports', authMiddleware, requireRole('admin', 'wali_kelas', 'guru'), (req: AuthedRequest, res) => {
  const { month_label, class_id, subject_id, auto_send_day, include_attendance, include_scores, include_teacher_note } =
    req.body;
  const info = db
    .prepare(
      `INSERT INTO monthly_report_schedules (month_label, class_id, subject_id, auto_send_day, include_attendance, include_scores, include_teacher_note, is_enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      String(month_label || 'November 2026'),
      class_id ? Number(class_id) : null,
      subject_id ? Number(subject_id) : null,
      Number(auto_send_day || 28),
      include_attendance ? 1 : 0,
      include_scores ? 1 : 0,
      include_teacher_note ? 1 : 0
    );
  logAudit(req.user, 'CREATE_MONTHLY_SCHEDULE', 'monthly_report_schedules', Number(info.lastInsertRowid), null, req.body, `Buat jadwal laporan bulanan ${month_label}`);
  res.json({ id: Number(info.lastInsertRowid), success: true });
});

app.post('/api/monthly-reports/:id/dispatch', authMiddleware, requireRole('admin', 'wali_kelas', 'guru'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const sched = db.prepare(`SELECT * FROM monthly_report_schedules WHERE id = ?`).get(id) as any;
  if (!sched) {
    res.status(404).json({ error: 'Jadwal laporan bulanan tidak ditemukan.' });
    return;
  }

  const subjectId = sched.subject_id || 1;
  const students = db
    .prepare(
      `SELECT s.*, c.name as class_name, fg.final_score, fg.predicate, fg.completeness_status, fg.teacher_note,
        (SELECT COUNT(*) FROM assignments a WHERE a.student_id = s.id AND a.subject_id = ? AND a.attendance_status = 'H') as had,
        (SELECT COUNT(*) FROM assignments a WHERE a.student_id = s.id AND a.subject_id = ? AND a.attendance_status IN ('S','I','A')) as abs
       FROM students s
       JOIN classes c ON s.class_id = c.id
       LEFT JOIN final_grades fg ON fg.student_id = s.id AND fg.subject_id = ?
       WHERE s.status = 'Aktif' ${sched.class_id ? 'AND s.class_id = ?' : ''}`
    )
    .all(...(sched.class_id ? [subjectId, subjectId, subjectId, sched.class_id] : [subjectId, subjectId, subjectId])) as any[];

  const subj = db.prepare(`SELECT name FROM subjects WHERE id = ?`).get(subjectId) as { name: string } | undefined;
  const subjName = subj?.name || 'Mata Pelajaran';

  let dispatched = 0;
  const insertWa = db.prepare(
    `INSERT INTO whatsapp_notifications (student_id, student_name, class_name, recipient_name, recipient_phone, notification_type, message_body, delivery_status, wa_link, sent_by)
     VALUES (?, ?, ?, ?, ?, 'laporan_bulanan', ?, ?, ?, ?)`
  );

  for (const st of students) {
    const phone = formatWaPhone(st.parent_whatsapp);
    if (!phone) continue;
    const parts: string[] = [
      `Yth. ${st.parent_name || 'Bapak/Ibu Wali Murid'},`,
      `Laporan Perkembangan Bulanan (${sched.month_label}) — SMP NEGERI 1 KOTA SORONG`,
      `Nama Siswa: ${st.full_name} (${st.class_name})`,
    ];
    if (sched.include_attendance) {
      parts.push(`Kehadiran: ${st.had} Hadir, ${st.abs} Tidak Hadir.`);
    }
    if (sched.include_scores) {
      parts.push(
        `Capaian ${subjName}: ${st.final_score !== null ? Number(st.final_score).toFixed(2) : '-'} (${st.predicate || 'Proses'} / ${st.completeness_status || 'Proses'}).`
      );
    }
    if (sched.include_teacher_note && st.teacher_note) {
      parts.push(`Catatan Guru: ${st.teacher_note}`);
    }
    parts.push(`Salam hormat, PENILAIAN MELVERSE V.01.`);
    const msg = parts.join('\n');
    const waLink = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
    const status = await dispatchWhatsappWebhook(phone, msg);

    insertWa.run(
      st.id,
      st.full_name,
      st.class_name,
      st.parent_name || 'Wali Murid',
      phone,
      msg,
      status,
      waLink,
      req.user?.full_name || 'Sistem Otomatis'
    );
    dispatched++;
  }

  db.prepare(
    `UPDATE monthly_report_schedules SET last_dispatched_at = datetime('now'), dispatched_count = dispatched_count + ? WHERE id = ?`
  ).run(dispatched, id);

  logAudit(req.user, 'DISPATCH_MONTHLY_REPORTS', 'monthly_report_schedules', id, null, { dispatched }, `Kirim ${dispatched} laporan bulanan ke wali murid`);
  res.json({ success: true, dispatched });
});

// ==================== BULK GRADE IMPORT, AUDIT LOGS, USERS, SETTINGS, BACKUP/RESTORE ====================

app.post('/api/grades/import-bulk', authMiddleware, requireRole('admin', 'guru'), (req: AuthedRequest, res) => {
  const { subject_id, semester_id, academic_year_id, rows } = req.body as {
    subject_id: number;
    semester_id: number;
    academic_year_id: number;
    rows: {
      nisn: string;
      full_name?: string;
      initial_score?: number | null;
      midterm_score?: number | null;
      final_exam_score?: number | null;
      teacher_note?: string;
    }[];
  };
  if (!assertTeacherSubjectAccess(req, res, Number(subject_id))) return;

  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Data nilai Excel kosong.' });
    return;
  }
  createServerBackup('pre_bulk', `${req.user?.full_name || 'Guru'} (Impor Nilai Excel)`);

  let updated = 0;
  const unmatched: string[] = [];
  const seenNisn = new Set<string>();
  const duplicates: string[] = [];
  const clampScore = (v: unknown) => Math.max(0, Math.min(100, Number(v)));

  const tx = db.transaction(() => {
    for (const r of rows) {
      const nisn = String(r.nisn || '').trim();
      if (!nisn) continue;
      if (seenNisn.has(nisn)) {
        duplicates.push(`${nisn} (${r.full_name || ''})`);
        continue;
      }
      seenNisn.add(nisn);

      const st = db.prepare(`SELECT id, class_id, full_name FROM students WHERE nisn = ?`).get(nisn) as
        | { id: number; class_id: number; full_name: string }
        | undefined;
      if (!st) {
        unmatched.push(`${nisn} - ${r.full_name || 'Tidak dikenal'}`);
        continue;
      }

      if (r.initial_score !== undefined && r.initial_score !== null && String(r.initial_score).trim() !== '' && !Number.isNaN(Number(r.initial_score))) {
        db.prepare(
          `INSERT INTO initial_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, assessed_at, teacher_id)
           VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
           ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score`
        ).run(st.id, st.class_id, subject_id, semester_id, academic_year_id, clampScore(r.initial_score), req.user?.teacher_id ?? null);
      }
      if (r.midterm_score !== undefined && r.midterm_score !== null && String(r.midterm_score).trim() !== '' && !Number.isNaN(Number(r.midterm_score))) {
        db.prepare(
          `INSERT INTO midterm_scores (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, teacher_id)
           VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
           ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score`
        ).run(st.id, st.class_id, subject_id, semester_id, academic_year_id, clampScore(r.midterm_score), req.user?.teacher_id ?? null);
      }
      if (r.final_exam_score !== undefined && r.final_exam_score !== null && String(r.final_exam_score).trim() !== '' && !Number.isNaN(Number(r.final_exam_score))) {
        db.prepare(
          `INSERT INTO final_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, teacher_id)
           VALUES (?, ?, ?, ?, ?, ?, date('now'), ?)
           ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET score = excluded.score`
        ).run(st.id, st.class_id, subject_id, semester_id, academic_year_id, clampScore(r.final_exam_score), req.user?.teacher_id ?? null);
      }

      recalculateStudentFinalGrade(st.id, st.class_id, subject_id, semester_id, academic_year_id);

      if (r.teacher_note !== undefined && String(r.teacher_note).trim() !== '') {
        db.prepare(
          `UPDATE final_grades SET teacher_note = ?, updated_at = datetime('now')
           WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
        ).run(String(r.teacher_note).trim(), st.id, subject_id, semester_id, academic_year_id);
      }
      updated++;
    }
  });
  tx();

  logAudit(req.user, 'IMPORT_GRADES_EXCEL', 'final_grades', subject_id, null, { updated, duplicates, unmatched }, `Impor nilai Excel (${updated} siswa)`);
  res.json({ updated, duplicates, unmatched });
});

app.get('/api/audit-logs', authMiddleware, requireRole('admin', 'guru', 'wali_kelas', 'kepala_sekolah'), (req: AuthedRequest, res) => {
  if (req.user?.role === 'admin' || req.user?.role === 'kepala_sekolah') {
    const rows = db.prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150`).all();
    res.json(rows);
    return;
  }
  const rows = db
    .prepare(
      `SELECT * FROM audit_logs
       WHERE entity_type IN (
         'assignments', 'initial_assessments', 'critical_thinking', 'daily_tests',
         'midterm_scores', 'final_assessments', 'final_grades', 'grade_weights',
         'grade_publications', 'deep_learning_assessments', 'deep_learning_observations', 'meetings'
       )
       ORDER BY id DESC LIMIT 120`
    )
    .all();
  res.json(rows);
});

app.get('/api/users', authMiddleware, requireRole('admin'), (_req, res) => {
  const rows = db
    .prepare(`SELECT id, username, full_name, role, email, phone, is_active, created_at FROM users ORDER BY id ASC`)
    .all();
  res.json(rows);
});

app.post('/api/users', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const { username, password, full_name, role, email, phone } = req.body;
  if (!username || !password || !full_name || !role) {
    res.status(400).json({ error: 'Username, kata sandi, nama lengkap, dan peran wajib diisi.' });
    return;
  }
  const dup = db.prepare(`SELECT id FROM users WHERE username = ?`).get(String(username).trim());
  if (dup) {
    res.status(409).json({ error: 'Username sudah digunakan.' });
    return;
  }
  const hashed = hashPassword(String(password));
  const info = db
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, email, phone, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)`
    )
    .run(String(username).trim(), hashed, String(full_name).trim(), role, String(email || ''), String(phone || ''));
  logAudit(req.user, 'CREATE_USER', 'users', Number(info.lastInsertRowid), null, { username, role }, `Tambah akun ${username}`);
  res.json({ id: Number(info.lastInsertRowid), success: true });
});

app.put('/api/users/:id/toggle', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT id, username, is_active FROM users WHERE id = ?`).get(id) as
    | { id: number; username: string; is_active: number }
    | undefined;
  if (!row || row.username === 'admin') {
    res.status(400).json({ error: 'Akun utama admin tidak dapat dinonaktifkan.' });
    return;
  }
  db.prepare(`UPDATE users SET is_active = ? WHERE id = ?`).run(row.is_active ? 0 : 1, id);
  res.json({ success: true });
});

app.put('/api/settings', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const allowedKeys = [
    'school_name',
    'npsn',
    'address',
    'city',
    'principal_name',
    'principal_nip',
    'motto',
    'whatsapp_auto_enabled',
    'monthly_report_day',
  ];
  const stmt = db.prepare(`INSERT OR REPLACE INTO school_settings (key, value) VALUES (?, ?)`);
  const tx = db.transaction(() => {
    for (const k of allowedKeys) {
      if (req.body[k] !== undefined) {
        stmt.run(k, String(req.body[k]));
      }
    }
    if (req.body.active_semester_id) {
      db.prepare(`UPDATE semesters SET is_active = 0`).run();
      db.prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(Number(req.body.active_semester_id));
    }
  });
  tx();
  logAudit(req.user, 'UPDATE_SETTINGS', 'school_settings', 'global', null, req.body, 'Perbarui pengaturan sekolah & semester');
  res.json({ success: true });
});

app.get('/api/backup/history', authMiddleware, requireRole('admin', 'kepala_sekolah'), (_req, res) => {
  const history = db.prepare(`SELECT * FROM backup_history ORDER BY id DESC LIMIT 100`).all();
  res.json({
    backup_location: 'backups/ (Direktori cadangan terpisah dari basis data utama)',
    history,
  });
});

app.post('/api/backup/create', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  const created = createServerBackup('manual', req.user?.full_name || 'Admin');
  if (created.status !== 'Berhasil') {
    res.status(500).json({ error: 'Gagal membuat cadangan database pada server.' });
    return;
  }
  logAudit(req.user, 'CREATE_BACKUP', 'system', created.id, null, { file_name: created.file_name, size_bytes: created.size_bytes }, `Buat cadangan manual ${created.file_name}`);
  res.json(created);
});

app.post('/api/backup/test-restore', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  try {
    const backupId = req.body?.backup_id ? Number(req.body.backup_id) : undefined;
    const result = testBackupRestoreIntegrity(backupId);
    logAudit(req.user, 'TEST_RESTORE_BACKUP', 'system', result.backupId, null, result, `Uji pemulihan backup ${result.fileName}: ${result.statusMessage}`);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get('/api/backup/download/:id', authMiddleware, requireRole('admin', 'kepala_sekolah'), (req, res) => {
  try {
    const id = Number(req.params.id);
    const { record, payload } = readBackupPayloadById(id);
    res.setHeader('Content-Disposition', `attachment; filename="${record.file_name}"`);
    res.json(payload);
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});

app.get('/api/backup/export', authMiddleware, requireRole('admin', 'kepala_sekolah'), (_req, res) => {
  res.json(buildDatabaseSnapshot('export'));
});

app.post('/api/backup/restore-by-id/:id', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { record, payload } = readBackupPayloadById(id);
    const result = restoreDatabaseFromSnapshot(payload.data, req.user);
    syncTeacherAndStudentAccounts();
    logAudit(req.user, 'RESTORE_BACKUP_BY_ID', 'system', id, null, result, `Pulihkan database dari cadangan server ${record.file_name}`);
    res.json({ success: true, ...result, restored_file: record.file_name });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/backup/restore', authMiddleware, requireRole('admin'), (req: AuthedRequest, res) => {
  try {
    const { data } = req.body as { data?: Record<string, Record<string, unknown>[]> };
    const result = restoreDatabaseFromSnapshot(data || {}, req.user);
    syncTeacherAndStudentAccounts();
    logAudit(req.user, 'RESTORE_BACKUP', 'system', 'backup', null, result, 'Pulihkan database dari cadangan JSON');
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ==================== VITE / STATIC SERVING ====================

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist'));

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`PENILAIAN MELVERSE V.01 server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
