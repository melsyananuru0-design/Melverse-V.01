import type { AuthUser, Subject } from '../types/melverse';

/**
 * Checks whether the signed-in user may edit/upload data for the given subject.
 * - admin: allowed for all subjects
 * - guru: strictly allowed ONLY for subjects in user.subject_ids
 * - other roles: false
 */
export function canEditSubject(user: AuthUser, subjectId: number): boolean {
  if (user.role === 'admin') return true;
  if (user.role === 'guru') {
    const allowed = user.subject_ids || [];
    return allowed.includes(Number(subjectId));
  }
  return false;
}

/**
 * Returns a localized Indonesian read-only notice banner string if a subject teacher
 * is viewing a subject they do not teach; otherwise returns null.
 */
export function getSubjectAccessNotice(
  user: AuthUser,
  subjects: Subject[],
  currentSubjectId: number
): string | null {
  if (user.role !== 'guru') return null;
  const allowedIds = user.subject_ids || [];
  if (allowedIds.includes(Number(currentSubjectId))) return null;

  const currentSubj = subjects.find((s) => s.id === Number(currentSubjectId));
  const ownedNames = subjects
    .filter((s) => allowedIds.includes(s.id))
    .map((s) => `${s.code} (${s.name})`)
    .join(', ');

  return `Mode Baca Saja: Anda sedang melihat mata pelajaran ${
    currentSubj ? `${currentSubj.name}` : 'lain'
  }. Guru hanya dapat mengedit dan menyimpan nilai pada mata pelajaran yang diampu (${
    ownedNames || 'belum ditetapkan oleh Admin'
  }).`;
}
