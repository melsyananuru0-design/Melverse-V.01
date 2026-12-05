import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { db } from './db.ts';
import type { AuthUser } from '../src/types/melverse.ts';

export const APP_VERSION = 'MelVerse-V01-2026.12';
export const BACKUP_ROOT_DIR = path.resolve(process.cwd(), 'backups');

export type BackupType = 'daily_auto' | 'pre_update' | 'pre_bulk' | 'manual';

export const BACKUP_TABLES = [
  'academic_years',
  'semesters',
  'classes',
  'teachers',
  'subjects',
  'students',
  'meetings',
  'assignments',
  'initial_assessments',
  'critical_thinking',
  'daily_tests',
  'midterm_scores',
  'final_assessments',
  'grade_weights',
  'grade_weight_history',
  'grade_publications',
  'grade_publication_history',
  'final_grades',
  'deep_learning_assessments',
  'deep_learning_observations',
  'whatsapp_notifications',
  'monthly_report_schedules',
  'school_settings',
] as const;

export function ensureBackupDirs(): void {
  const dirs: BackupType[] = ['daily_auto', 'pre_update', 'pre_bulk', 'manual'];
  if (!fs.existsSync(BACKUP_ROOT_DIR)) {
    fs.mkdirSync(BACKUP_ROOT_DIR, { recursive: true });
  }
  for (const sub of dirs) {
    const p = path.join(BACKUP_ROOT_DIR, sub);
    if (!fs.existsSync(p)) {
      fs.mkdirSync(p, { recursive: true });
    }
  }
}

export function resolveSafeBackupFile(relOrAbsPath: string): string {
  const resolved = path.resolve(BACKUP_ROOT_DIR, relOrAbsPath);
  if (!resolved.startsWith(BACKUP_ROOT_DIR + path.sep)) {
    throw new Error('Jalur file cadangan berada di luar direktori backup yang diizinkan.');
  }
  return resolved;
}

export function buildDatabaseSnapshot(backupType: BackupType | 'export' = 'manual') {
  const snapshot: Record<string, Record<string, unknown>[]> = {};
  const rowCounts: Record<string, number> = {};

  for (const t of BACKUP_TABLES) {
    const rows = db.prepare(`SELECT * FROM ${t}`).all() as Record<string, unknown>[];
    snapshot[t] = rows;
    rowCounts[t] = rows.length;
  }

  return {
    exported_at: new Date().toISOString(),
    app: 'PENILAIAN MELVERSE V.01',
    version: APP_VERSION,
    school: 'SMP NEGERI 1 KOTA SORONG',
    backup_type: backupType,
    row_counts: rowCounts,
    data: snapshot,
  };
}

export function createServerBackup(
  backupType: BackupType,
  triggeredBy = 'Sistem'
): {
  id: number;
  file_name: string;
  file_path: string;
  size_bytes: number;
  status: 'Berhasil' | 'Gagal';
} {
  ensureBackupDirs();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `melverse_${backupType}_${stamp}.json`;
  const relPath = path.join(backupType, fileName);
  const absPath = resolveSafeBackupFile(relPath);
  const tmpPath = `${absPath}.tmp`;

  try {
    const payload = buildDatabaseSnapshot(backupType);
    const jsonStr = JSON.stringify(payload, null, 2);
    fs.writeFileSync(tmpPath, jsonStr, 'utf8');
    fs.renameSync(tmpPath, absPath);
    const stat = fs.statSync(absPath);

    const info = db
      .prepare(
        `INSERT INTO backup_history (backup_type, file_name, file_path, size_bytes, row_counts_json, status, triggered_by, error_message, test_status)
         VALUES (?, ?, ?, ?, ?, 'Berhasil', ?, '', 'Belum Diuji')`
      )
      .run(backupType, fileName, relPath, stat.size, JSON.stringify(payload.row_counts), triggeredBy);

    return {
      id: Number(info.lastInsertRowid),
      file_name: fileName,
      file_path: relPath,
      size_bytes: stat.size,
      status: 'Berhasil',
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup errors
    }
    const errMsg = (err as Error).message || 'Gagal menulis file cadangan';
    const info = db
      .prepare(
        `INSERT INTO backup_history (backup_type, file_name, file_path, size_bytes, row_counts_json, status, triggered_by, error_message, test_status)
         VALUES (?, ?, ?, 0, '{}', 'Gagal', ?, ?, 'Gagal')`
      )
      .run(backupType, fileName, relPath, triggeredBy, errMsg);

    return {
      id: Number(info.lastInsertRowid),
      file_name: fileName,
      file_path: relPath,
      size_bytes: 0,
      status: 'Gagal',
    };
  }
}

export function ensureDailyAutoBackup(): void {
  const today = new Date().toISOString().slice(0, 10);
  const existing = db
    .prepare(
      `SELECT id FROM backup_history
       WHERE backup_type = 'daily_auto' AND status = 'Berhasil' AND date(created_at) = ?
       LIMIT 1`
    )
    .get(today) as { id: number } | undefined;

  if (!existing) {
    createServerBackup('daily_auto', 'Sistem Otomatis Harian');
  }
}

let dailyTimerStarted = false;

export function ensureStartupBackups(): void {
  ensureBackupDirs();

  const storedVer = db
    .prepare(`SELECT value FROM school_settings WHERE key = 'app_version'`)
    .get() as { value: string } | undefined;

  if (!storedVer || storedVer.value !== APP_VERSION) {
    createServerBackup('pre_update', `Sistem (Pre-Update ${APP_VERSION})`);
    db.prepare(`INSERT OR REPLACE INTO school_settings (key, value) VALUES ('app_version', ?)`).run(APP_VERSION);
  }

  ensureDailyAutoBackup();

  if (!dailyTimerStarted) {
    dailyTimerStarted = true;
    const timer = setInterval(() => {
      try {
        ensureDailyAutoBackup();
      } catch {
        // ignore background check error
      }
    }, 1000 * 60 * 60);
    timer.unref();
  }
}

export function restoreDatabaseFromSnapshot(
  data: Record<string, Record<string, unknown>[]>,
  actorUser?: AuthUser
): { safetyBackupId: number; restoredTables: number } {
  if (!data || !Array.isArray(data.students) || !Array.isArray(data.classes) || !Array.isArray(data.subjects)) {
    throw new Error('Format file backup JSON tidak valid atau tabel inti tidak lengkap.');
  }

  // Always create a pre-bulk safety backup before overwriting live database
  const safety = createServerBackup('pre_bulk', `${actorUser?.full_name || 'Admin'} (Sebelum Pemulihan)`);
  if (safety.status !== 'Berhasil') {
    throw new Error('Gagal membuat cadangan pengaman sebelum pemulihan.');
  }

  let restoredTables = 0;
  try {
    db.pragma('foreign_keys = OFF');
    const tx = db.transaction(() => {
      for (const table of [...BACKUP_TABLES].reverse()) {
        db.prepare(`DELETE FROM ${table}`).run();
      }
      for (const table of BACKUP_TABLES) {
        const rows = data[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const validCols = (
          db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
        ).map((c) => c.name);
        const validSet = new Set(validCols);
        const cols = Object.keys(rows[0]).filter((c) => validSet.has(c) && /^[a-zA-Z0-9_]+$/.test(c));
        if (cols.length === 0) continue;
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`);
        for (const r of rows) {
          stmt.run(...cols.map((c) => (r[c] === undefined ? null : r[c])));
        }
        restoredTables++;
      }
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  return { safetyBackupId: safety.id, restoredTables };
}

export function readBackupPayloadById(backupId: number): {
  record: {
    id: number;
    backup_type: string;
    file_name: string;
    file_path: string;
    status: string;
  };
  payload: {
    data: Record<string, Record<string, unknown>[]>;
    row_counts?: Record<string, number>;
  };
} {
  const rec = db
    .prepare(`SELECT id, backup_type, file_name, file_path, status FROM backup_history WHERE id = ?`)
    .get(backupId) as
    | { id: number; backup_type: string; file_name: string; file_path: string; status: string }
    | undefined;

  if (!rec || rec.status !== 'Berhasil') {
    throw new Error('Riwayat backup tidak ditemukan atau berstatus gagal.');
  }
  const absPath = resolveSafeBackupFile(rec.file_path);
  if (!fs.existsSync(absPath)) {
    throw new Error('File cadangan fisik pada server tidak ditemukan.');
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  const payload = JSON.parse(raw) as {
    data: Record<string, Record<string, unknown>[]>;
    row_counts?: Record<string, number>;
  };
  return { record: rec, payload };
}

export function testBackupRestoreIntegrity(backupId?: number): {
  backupId: number;
  fileName: string;
  verifiedTables: number;
  verifiedRows: number;
  statusMessage: string;
} {
  let targetId = backupId;
  if (!targetId) {
    const latest = db
      .prepare(`SELECT id FROM backup_history WHERE status = 'Berhasil' ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined;
    if (!latest) {
      throw new Error('Belum ada riwayat backup yang tersedia untuk diuji.');
    }
    targetId = latest.id;
  }

  const { record, payload } = readBackupPayloadById(targetId);
  if (!payload?.data || !Array.isArray(payload.data.students) || !Array.isArray(payload.data.classes)) {
    throw new Error('Struktur JSON backup rusak atau tidak lengkap.');
  }

  // Test restoring into an isolated :memory: SQLite sandbox using live DDL
  const sandbox = new Database(':memory:');
  let verifiedTables = 0;
  let verifiedRows = 0;

  try {
    const ddlRows = db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL`)
      .all() as { sql: string }[];

    sandbox.pragma('foreign_keys = OFF');
    for (const d of ddlRows) {
      sandbox.exec(d.sql);
    }

    const tx = sandbox.transaction(() => {
      for (const table of BACKUP_TABLES) {
        const rows = payload.data[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const validCols = (
          sandbox.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
        ).map((c) => c.name);
        const validSet = new Set(validCols);
        const cols = Object.keys(rows[0]).filter((c) => validSet.has(c) && /^[a-zA-Z0-9_]+$/.test(c));
        if (cols.length === 0) continue;
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = sandbox.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`);
        for (const r of rows) {
          stmt.run(...cols.map((c) => (r[c] === undefined ? null : r[c])));
          verifiedRows++;
        }
        verifiedTables++;
      }
    });
    tx();
  } finally {
    sandbox.close();
  }

  const statusMessage = `Lulus Uji (${verifiedRows} baris / ${verifiedTables} tabel terverifikasi)`;
  db.prepare(`UPDATE backup_history SET tested_at = datetime('now'), test_status = ? WHERE id = ?`).run(
    statusMessage,
    record.id
  );

  return {
    backupId: record.id,
    fileName: record.file_name,
    verifiedTables,
    verifiedRows,
    statusMessage,
  };
}
