import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import type { AuthUser, UserRole } from '../src/types/melverse.ts';

const SECRET_KEY = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuffer = Buffer.from(keyHex, 'hex');
  const derivedBuffer = crypto.scryptSync(password, salt, 64);
  if (keyBuffer.length !== derivedBuffer.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derivedBuffer);
}

export const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const SESSION_MAX_MS = 12 * 60 * 60 * 1000; // 12 hours

interface TokenPayload {
  sid: string;
  uid: number;
  username: string;
  role: UserRole;
  exp: number;
}

export function signToken(user: { id: number; username: string; role: UserRole }): string {
  const now = Date.now();
  const sid = crypto.randomBytes(24).toString('hex');
  const exp = now + SESSION_MAX_MS;

  db.prepare(
    `INSERT INTO sessions (sid, user_id, role, created_at, last_activity, expires_at, revoked)
     VALUES (?, ?, ?, ?, ?, ?, 0)`
  ).run(sid, user.id, user.role, now, now, exp);

  const payload: TokenPayload = {
    sid,
    uid: user.id,
    username: user.username,
    role: user.role,
    exp,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET_KEY).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function revokeSessionByToken(token: string): void {
  const payload = verifyTokenSignature(token);
  if (payload?.sid) {
    db.prepare(`UPDATE sessions SET revoked = 1 WHERE sid = ?`).run(payload.sid);
  }
}

function verifyTokenSignature(token: string): TokenPayload | null {
  try {
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;
    const expectedSig = crypto.createHmac('sha256', SECRET_KEY).update(encoded).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.exp || payload.exp < Date.now() || !payload.sid) return null;
    return payload;
  } catch {
    return null;
  }
}

export function verifyToken(token: string): TokenPayload | null {
  const payload = verifyTokenSignature(token);
  if (!payload) return null;
  const sess = db
    .prepare(`SELECT sid, user_id, last_activity, expires_at, revoked FROM sessions WHERE sid = ?`)
    .get(payload.sid) as
    | { sid: string; user_id: number; last_activity: number; expires_at: number; revoked: number }
    | undefined;
  const now = Date.now();
  if (!sess || sess.revoked === 1 || sess.expires_at < now) return null;
  if (now - sess.last_activity > IDLE_TIMEOUT_MS) {
    db.prepare(`UPDATE sessions SET revoked = 1 WHERE sid = ?`).run(sess.sid);
    return null;
  }
  db.prepare(`UPDATE sessions SET last_activity = ? WHERE sid = ?`).run(now, sess.sid);
  return payload;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionSid?: string;
}

export function getFullAuthUser(userId: number): AuthUser | null {
  const u = db
    .prepare('SELECT id, username, full_name, role, email, phone, is_active FROM users WHERE id = ?')
    .get(userId) as
    | { id: number; username: string; full_name: string; role: UserRole; email: string; phone: string; is_active: number }
    | undefined;
  if (!u || !u.is_active) return null;

  const teacher = db
    .prepare('SELECT id, subject_ids_json, homeroom_class_id FROM teachers WHERE user_id = ? OR nip = ?')
    .get(u.id, u.username) as { id: number; subject_ids_json: string; homeroom_class_id: number | null } | undefined;

  const student = db
    .prepare('SELECT id, class_id FROM students WHERE user_id = ?')
    .get(u.id) as { id: number; class_id: number } | undefined;

  const subjectIdSet = new Set<number>();
  if (teacher?.subject_ids_json) {
    try {
      const parsed = JSON.parse(teacher.subject_ids_json);
      if (Array.isArray(parsed)) {
        for (const sid of parsed) {
          const n = Number(sid);
          if (Number.isInteger(n) && n > 0) subjectIdSet.add(n);
        }
      }
    } catch {
      // ignore malformed JSON
    }
  }
  if (teacher?.id) {
    const ownedSubjects = db
      .prepare('SELECT id FROM subjects WHERE teacher_id = ?')
      .all(teacher.id) as { id: number }[];
    for (const s of ownedSubjects) {
      subjectIdSet.add(Number(s.id));
    }
  }
  const subjectIds = Array.from(subjectIdSet).sort((a, b) => a - b);

  return {
    id: u.id,
    username: u.username,
    full_name: u.full_name,
    role: u.role,
    email: u.email,
    phone: u.phone,
    teacher_id: teacher?.id ?? null,
    student_id: student?.id ?? null,
    homeroom_class_id: teacher?.homeroom_class_id ?? student?.class_id ?? null,
    subject_ids: subjectIds,
  };
}

export function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autentikasi diperlukan. Silakan masuk terlebih dahulu.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi telah berakhir atau tidak aktif. Silakan masuk kembali.' });
    return;
  }
  const user = getFullAuthUser(payload.uid);
  if (!user) {
    res.status(401).json({ error: 'Akun pengguna tidak ditemukan atau dinonaktifkan.' });
    return;
  }
  req.user = user;
  req.sessionSid = payload.sid;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Anda tidak memiliki hak akses untuk tindakan ini.' });
      return;
    }
    next();
  };
}

export function logAudit(
  user: AuthUser | undefined,
  action: string,
  entityType: string,
  entityId: string | number,
  oldValue: unknown,
  newValue: unknown,
  details: string
): void {
  db.prepare(
    `INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, old_value, new_value, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    user?.id ?? null,
    user?.full_name ?? 'Sistem',
    user?.role ?? 'system',
    action,
    entityType,
    String(entityId),
    oldValue !== undefined && oldValue !== null ? JSON.stringify(oldValue) : '',
    newValue !== undefined && newValue !== null ? JSON.stringify(newValue) : '',
    details
  );
}
