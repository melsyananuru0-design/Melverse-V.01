import { db } from './db.ts';

export function computePredicate(score: number | null): string {
  if (score === null || Number.isNaN(score)) return 'Belum Dinilai';
  if (score >= 90) return 'Sangat Baik';
  if (score >= 80) return 'Baik';
  if (score >= 70) return 'Cukup';
  return 'Perlu Bimbingan';
}

export function computeCriticalCategory(score: number): string {
  if (score >= 90) return 'Sangat Berkembang';
  if (score >= 80) return 'Berkembang Sesuai Harapan';
  if (score >= 70) return 'Mulai Berkembang';
  return 'Memerlukan Bimbingan';
}

export function getOrCreateWeight(subjectId: number, semesterId: number, academicYearId: number) {
  let row = db
    .prepare(
      `SELECT * FROM grade_weights WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(subjectId, semesterId, academicYearId) as
    | {
        id: number;
        subject_id: number;
        academic_year_id: number;
        semester_id: number;
        w_initial: number;
        w_assignments: number;
        w_critical: number;
        w_daily: number;
        w_midterm: number;
        w_final: number;
        updated_by: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    db.prepare(
      `INSERT INTO grade_weights (subject_id, academic_year_id, semester_id, w_initial, w_assignments, w_critical, w_daily, w_midterm, w_final, updated_by)
       VALUES (?, ?, ?, 5, 25, 15, 15, 15, 25, 'Default Kurikulum')`
    ).run(subjectId, academicYearId, semesterId);
    row = db
      .prepare(
        `SELECT * FROM grade_weights WHERE subject_id = ? AND semester_id = ? AND academic_year_id = ?`
      )
      .get(subjectId, semesterId, academicYearId) as typeof row;
  }
  return row!;
}

export function recalculateStudentFinalGrade(
  studentId: number,
  classId: number,
  subjectId: number,
  semesterId: number,
  academicYearId: number
): void {
  const subject = db.prepare('SELECT kktp FROM subjects WHERE id = ?').get(subjectId) as
    | { kktp: number }
    | undefined;
  const kktp = subject?.kktp ?? 75;
  const weight = getOrCreateWeight(subjectId, semesterId, academicYearId);

  const initialRow = db
    .prepare(
      `SELECT score FROM initial_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(studentId, subjectId, semesterId, academicYearId) as { score: number | null } | undefined;
  const initialScore =
    initialRow && initialRow.score !== null && initialRow.score !== undefined ? Number(initialRow.score) : null;

  const assignRow = db
    .prepare(
      `SELECT AVG(score) as avg_score, COUNT(score) as graded_count
       FROM assignments
       WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? AND score IS NOT NULL`
    )
    .get(studentId, subjectId, semesterId, academicYearId) as { avg_score: number | null; graded_count: number };
  const assignmentAvg =
    assignRow && assignRow.graded_count > 0 && assignRow.avg_score !== null
      ? Number(assignRow.avg_score.toFixed(2))
      : null;

  const critRow = db
    .prepare(
      `SELECT AVG(average_score) as avg_score, COUNT(*) as cnt
       FROM critical_thinking
       WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(studentId, subjectId, semesterId, academicYearId) as { avg_score: number | null; cnt: number };
  const criticalAvg =
    critRow && critRow.cnt > 0 && critRow.avg_score !== null ? Number(critRow.avg_score.toFixed(2)) : null;

  const dailyRow = db
    .prepare(
      `SELECT AVG(score) as avg_score, COUNT(score) as cnt
       FROM daily_tests
       WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ? AND score IS NOT NULL`
    )
    .get(studentId, subjectId, semesterId, academicYearId) as { avg_score: number | null; cnt: number };
  const dailyAvg =
    dailyRow && dailyRow.cnt > 0 && dailyRow.avg_score !== null ? Number(dailyRow.avg_score.toFixed(2)) : null;

  const midRow = db
    .prepare(
      `SELECT score FROM midterm_scores WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(studentId, subjectId, semesterId, academicYearId) as { score: number | null } | undefined;
  const midtermScore = midRow && midRow.score !== null && midRow.score !== undefined ? Number(midRow.score) : null;

  const finalExamRow = db
    .prepare(
      `SELECT score FROM final_assessments WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(studentId, subjectId, semesterId, academicYearId) as { score: number | null } | undefined;
  const finalExamScore =
    finalExamRow && finalExamRow.score !== null && finalExamRow.score !== undefined
      ? Number(finalExamRow.score)
      : null;

  const missing: string[] = [];
  if (initialScore === null) missing.push('Asesmen Awal');
  if (assignmentAvg === null) missing.push('Tugas Pertemuan');
  if (criticalAvg === null) missing.push('Penalaran Kritis');
  if (dailyAvg === null) missing.push('Ulangan Harian');
  if (midtermScore === null) missing.push('UTS');
  if (finalExamScore === null) missing.push('AAS/UAS');

  const components: { val: number | null; w: number }[] = [
    { val: initialScore, w: weight.w_initial },
    { val: assignmentAvg, w: weight.w_assignments },
    { val: criticalAvg, w: weight.w_critical },
    { val: dailyAvg, w: weight.w_daily },
    { val: midtermScore, w: weight.w_midterm },
    { val: finalExamScore, w: weight.w_final },
  ];

  // Calculate ONLY graded components without treating empty components as zero
  let weightedSum = 0;
  let activeWeight = 0;
  for (const c of components) {
    if (c.val !== null && c.w > 0) {
      weightedSum += c.val * c.w;
      activeWeight += c.w;
    }
  }

  const finalScore = activeWeight > 0 ? Number((weightedSum / activeWeight).toFixed(2)) : null;
  const completenessStatus = missing.length === 0 ? 'LENGKAP' : 'BELUM LENGKAP';
  const predicate = computePredicate(finalScore);
  const isPassed = finalScore !== null && finalScore >= kktp ? 1 : 0;

  db.prepare(
    `INSERT INTO final_grades (
      student_id, class_id, subject_id, semester_id, academic_year_id,
      initial_score, assignment_avg, critical_avg, daily_avg, midterm_score, final_exam_score,
      final_score, predicate, is_passed, completeness_status, missing_components_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(student_id, subject_id, semester_id, academic_year_id) DO UPDATE SET
      class_id = excluded.class_id,
      initial_score = excluded.initial_score,
      assignment_avg = excluded.assignment_avg,
      critical_avg = excluded.critical_avg,
      daily_avg = excluded.daily_avg,
      midterm_score = excluded.midterm_score,
      final_exam_score = excluded.final_exam_score,
      final_score = excluded.final_score,
      predicate = excluded.predicate,
      is_passed = excluded.is_passed,
      completeness_status = excluded.completeness_status,
      missing_components_json = excluded.missing_components_json,
      updated_at = datetime('now')`
  ).run(
    studentId,
    classId,
    subjectId,
    semesterId,
    academicYearId,
    initialScore,
    assignmentAvg,
    criticalAvg,
    dailyAvg,
    midtermScore,
    finalExamScore,
    finalScore,
    predicate,
    isPassed,
    completenessStatus,
    JSON.stringify(missing)
  );
}

export function recalculateAllForSubject(subjectId: number, semesterId: number, academicYearId: number): void {
  const students = db.prepare(`SELECT id, class_id FROM students WHERE status = 'Aktif'`).all() as {
    id: number;
    class_id: number;
  }[];
  const tx = db.transaction(() => {
    for (const st of students) {
      recalculateStudentFinalGrade(st.id, st.class_id, subjectId, semesterId, academicYearId);
    }
  });
  tx();
}

export function computeDeepLearningMetrics(input: {
  p_keimanan?: number | null;
  p_kewargaan?: number | null;
  p_penalaran_kritis?: number | null;
  p_kreativitas?: number | null;
  p_kolaborasi?: number | null;
  p_kemandirian?: number | null;
  p_kesehatan?: number | null;
  p_komunikasi?: number | null;
  pr_berkesadaran?: number | null;
  pr_bermakna?: number | null;
  pr_menggembirakan?: number | null;
  exp_memahami?: number | null;
  exp_mengaplikasi?: number | null;
  exp_merefleksikan?: number | null;
}) {
  const avgOf = (vals: (number | null | undefined)[]): number | null => {
    const valid = vals.filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(Number(v))).map(Number);
    if (valid.length === 0) return null;
    return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2));
  };

  const profile_avg = avgOf([
    input.p_keimanan,
    input.p_kewargaan,
    input.p_penalaran_kritis,
    input.p_kreativitas,
    input.p_kolaborasi,
    input.p_kemandirian,
    input.p_kesehatan,
    input.p_komunikasi,
  ]);
  const principles_avg = avgOf([input.pr_berkesadaran, input.pr_bermakna, input.pr_menggembirakan]);
  const experience_avg = avgOf([input.exp_memahami, input.exp_mengaplikasi, input.exp_merefleksikan]);

  const blocks = [
    { val: profile_avg, w: 50 },
    { val: principles_avg, w: 25 },
    { val: experience_avg, w: 25 },
  ];
  let wSum = 0;
  let wTotal = 0;
  for (const b of blocks) {
    if (b.val !== null) {
      wSum += b.val * b.w;
      wTotal += b.w;
    }
  }
  const integrated_score = wTotal > 0 ? Number((wSum / wTotal).toFixed(2)) : null;
  const predicate = integrated_score !== null ? computeCriticalCategory(integrated_score) : 'Belum Dinilai';

  return { profile_avg, principles_avg, experience_avg, integrated_score, predicate };
}

