import { db } from './db.ts';
import { hashPassword } from './auth.ts';
import {
  computeCriticalCategory,
  computeDeepLearningMetrics,
  recalculateStudentFinalGrade,
} from './gradeEngine.ts';

export function seedIfEmpty(): void {
  const existingYears = db.prepare('SELECT COUNT(*) as cnt FROM academic_years').get() as { cnt: number };
  if (existingYears.cnt > 0) return;

  const insertTx = db.transaction(() => {
    // 1. Academic Year & Semesters
    const yearRes = db
      .prepare(`INSERT INTO academic_years (year_label, is_active) VALUES ('2026/2027', 1)`)
      .run();
    const yearId = Number(yearRes.lastInsertRowid);

    const sem1Res = db
      .prepare(
        `INSERT INTO semesters (academic_year_id, name, period_label, is_active)
         VALUES (?, 'Ganjil', 'Asesmen Akhir Semester 2026', 1)`
      )
      .run(yearId);
    const semGanjilId = Number(sem1Res.lastInsertRowid);

    db.prepare(
      `INSERT INTO semesters (academic_year_id, name, period_label, is_active)
       VALUES (?, 'Genap', 'Asesmen Akhir Semester Genap 2027', 0)`
    ).run(yearId);

    // 2. School Settings
    const settingsEntries: [string, string][] = [
      ['school_name', 'SMP NEGERI 1 KOTA SORONG'],
      ['npsn', '60400342'],
      ['address', 'Jl. Ahmad Yani No. 12, Remu Utara, Kec. Sorong'],
      ['city', 'Kota Sorong, Papua Barat Daya'],
      ['principal_name', 'Drs. Markus Rumabar, M.Pd.'],
      ['principal_nip', '196805141994121002'],
      ['motto', 'Mengukur Proses, Menghargai Perkembangan, Mewujudkan Prestasi.'],
      ['whatsapp_auto_enabled', 'true'],
      ['monthly_report_day', '28'],
    ];
    const insertSetting = db.prepare(`INSERT OR REPLACE INTO school_settings (key, value) VALUES (?, ?)`);
    for (const [k, v] of settingsEntries) {
      insertSetting.run(k, v);
    }

    // 3. Users (password_hash intentionally NULL until first-run activation)
    const insertUser = db.prepare(
      `INSERT INTO users (username, password_hash, full_name, role, email, phone, is_active)
       VALUES (?, NULL, ?, ?, ?, ?, 1)`
    );
    const uAdmin = Number(
      insertUser.run('admin', 'Melsyana Nuru (Operator Sekolah)', 'admin', 'melsyananuru01@gmail.com', '081248001001')
        .lastInsertRowid
    );
    const uGuru = Number(
      insertUser.run(
        'guru.matematika',
        'Hendrik Wambrauw, S.Pd.',
        'guru',
        'hendrik.w@smpn1sorong.sch.id',
        '081248001002'
      ).lastInsertRowid
    );
    const uWali = Number(
      insertUser.run(
        'walikelas.9a',
        'Yuliana Kambu, S.Pd., M.Pd.',
        'wali_kelas',
        'yuliana.k@smpn1sorong.sch.id',
        '081248001003'
      ).lastInsertRowid
    );
    const uKepsek = Number(
      insertUser.run(
        'kepalasekolah',
        'Drs. Markus Rumabar, M.Pd.',
        'kepala_sekolah',
        'kepsek@smpn1sorong.sch.id',
        '081248001004'
      ).lastInsertRowid
    );

    // 4. Classes
    const insertClass = db.prepare(
      `INSERT INTO classes (name, grade_level, academic_year_id, capacity) VALUES (?, ?, ?, ?)`
    );
    const c7a = Number(insertClass.run('VII-A', 'VII', yearId, 32).lastInsertRowid);
    const c7b = Number(insertClass.run('VII-B', 'VII', yearId, 32).lastInsertRowid);
    const c8a = Number(insertClass.run('VIII-A', 'VIII', yearId, 32).lastInsertRowid);
    const c8b = Number(insertClass.run('VIII-B', 'VIII', yearId, 32).lastInsertRowid);
    const c9a = Number(insertClass.run('IX-A', 'IX', yearId, 32).lastInsertRowid);
    const c9b = Number(insertClass.run('IX-B', 'IX', yearId, 32).lastInsertRowid);

    // 5. Teachers
    const insertTeacher = db.prepare(
      `INSERT INTO teachers (user_id, nip, full_name, subject_ids_json, homeroom_class_id, phone, email, role_title)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const t1 = Number(
      insertTeacher.run(
        uGuru,
        '198407122010011014',
        'Hendrik Wambrauw, S.Pd.',
        '[1,6]',
        c9b,
        '081248001002',
        'hendrik.w@smpn1sorong.sch.id',
        'Guru Matematika & Informatika'
      ).lastInsertRowid
    );
    const t2 = Number(
      insertTeacher.run(
        uWali,
        '198703212011012008',
        'Yuliana Kambu, S.Pd., M.Pd.',
        '[2]',
        c9a,
        '081248001003',
        'yuliana.k@smpn1sorong.sch.id',
        'Guru Bahasa Indonesia & Wali Kelas IX-A'
      ).lastInsertRowid
    );
    const t3 = Number(
      insertTeacher.run(
        null,
        '198911052014021003',
        'Siti Aminah Pattikawa, S.Si.',
        '[3]',
        c8a,
        '081248001005',
        'siti.ipa@smpn1sorong.sch.id',
        'Guru IPA Terpadu'
      ).lastInsertRowid
    );
    const t4 = Number(
      insertTeacher.run(
        null,
        '199002182015032006',
        'Fransiskus Rumaropen, S.Pd.',
        '[4]',
        c8b,
        '081248001006',
        'frans.eng@smpn1sorong.sch.id',
        'Guru Bahasa Inggris'
      ).lastInsertRowid
    );
    const t5 = Number(
      insertTeacher.run(
        null,
        '198508192009042001',
        'Rahmawati Solossa, S.Pd.',
        '[5]',
        c7a,
        '081248001007',
        'rahmawati.ips@smpn1sorong.sch.id',
        'Guru IPS Terpadu'
      ).lastInsertRowid
    );
    const t6 = Number(
      insertTeacher.run(
        uKepsek,
        '196805141994121002',
        'Drs. Markus Rumabar, M.Pd.',
        '[]',
        null,
        '081248001004',
        'kepsek@smpn1sorong.sch.id',
        'Kepala Sekolah'
      ).lastInsertRowid
    );
    db.prepare(`UPDATE classes SET homeroom_teacher_id = ? WHERE id = ?`).run(t5, c7a);
    db.prepare(`UPDATE classes SET homeroom_teacher_id = ? WHERE id = ?`).run(t3, c8a);
    db.prepare(`UPDATE classes SET homeroom_teacher_id = ? WHERE id = ?`).run(t4, c8b);
    db.prepare(`UPDATE classes SET homeroom_teacher_id = ? WHERE id = ?`).run(t2, c9a);
    db.prepare(`UPDATE classes SET homeroom_teacher_id = ? WHERE id = ?`).run(t1, c9b);

    // 6. Subjects (15 Official Subjects)
    const insertSubject = db.prepare(
      `INSERT INTO subjects (code, name, kktp, teacher_id, description) VALUES (?, ?, ?, ?, ?)`
    );
    const sMtk = Number(
      insertSubject.run('MTK', 'Matematika', 75, t1, 'Bilangan, Aljabar, Geometri & Statistika').lastInsertRowid
    );
    const sBin = Number(
      insertSubject.run('BIN', 'Bahasa Indonesia', 78, t2, 'Literasi Teks, Argumentasi & Sastra').lastInsertRowid
    );
    const sIpa = Number(
      insertSubject.run('IPA', 'IPA', 75, t3, 'Ilmu Pengetahuan Alam: Fisika, Biologi & Ekosistem Terpadu')
        .lastInsertRowid
    );
    const sBig = Number(
      insertSubject.run('BIG', 'Bahasa Inggris', 75, t4, 'Reading, Listening & Functional Speaking')
        .lastInsertRowid
    );
    const sIps = Number(
      insertSubject.run('IPS', 'IPS', 76, t5, 'Ilmu Pengetahuan Sosial: Sejarah, Geografi & Ekonomi')
        .lastInsertRowid
    );
    const sTik = Number(
      insertSubject.run('TIK', 'TIK', 78, t1, 'Teknologi Informasi dan Komunikasi & Literasi Digital')
        .lastInsertRowid
    );
    const extraSubjects: [string, string, number, number | null, string][] = [
      ['AH', 'Agama Hindu', 75, t2, 'Pendidikan Agama Hindu dan Budi Pekerti'],
      ['KKA', 'Koding', 76, t1, 'Koding dan Kecerdasan Artifisial'],
      ['MULOK', 'Mulok', 75, t5, 'Muatan Lokal Budaya dan Kearifan Papua Barat Daya'],
      ['PAI', 'PAI', 78, t3, 'Pendidikan Agama Islam dan Budi Pekerti'],
      ['PAKK', 'Pendidikan Agama Katolik', 78, t4, 'Pendidikan Agama Katolik dan Budi Pekerti'],
      ['PAK', 'Pendidikan Agama Kristen', 78, t2, 'Pendidikan Agama Kristen dan Budi Pekerti'],
      ['PP', 'Pendidikan Pancasila', 77, t5, 'Pendidikan Pancasila dan Kewarganegaraan'],
      ['PJOK', 'PJOK', 76, t1, 'Pendidikan Jasmani, Olahraga dan Kesehatan'],
      ['SEN', 'Seni Budaya', 76, t4, 'Seni Musik, Rupa, Tari dan Teater'],
    ];
    const extraSubjectIds = extraSubjects.map(([code, name, kktp, tid, desc]) =>
      Number(insertSubject.run(code, name, kktp, tid, desc).lastInsertRowid)
    );
    const sMat = sMtk;
    const sBind = sBin;
    const sBing = sBig;
    const sInf = sTik;

    // Default weights for all 15 subjects
    const insertWeight = db.prepare(
      `INSERT INTO grade_weights (subject_id, academic_year_id, semester_id, w_initial, w_assignments, w_critical, w_daily, w_midterm, w_final, updated_by)
       VALUES (?, ?, ?, 5, 25, 15, 15, 15, 25, 'Kurikulum SMPN 1 Kota Sorong')`
    );
    for (const sid of [sMtk, sBin, sIpa, sBig, sIps, sTik, ...extraSubjectIds]) {
      insertWeight.run(sid, yearId, semGanjilId);
    }

    // 7. Students across IX-A, VIII-A, VII-A
    const studentSeed: {
      nisn: string;
      name: string;
      gender: 'L' | 'P';
      classId: number;
      parent: string;
      wa: string;
      profileTier: 'high' | 'mid' | 'low' | 'incomplete';
    }[] = [
      // IX-A (10 students)
      { nisn: '0114829101', name: 'Yohanes Kambu', gender: 'L', classId: c9a, parent: 'Bpk. Lukas Kambu', wa: '6281248100101', profileTier: 'high' },
      { nisn: '0114829102', name: 'Melati Wambrauw', gender: 'P', classId: c9a, parent: 'Ibu Martha Wambrauw', wa: '6281248100102', profileTier: 'high' },
      { nisn: '0114829103', name: 'Rizky Pratama Putra', gender: 'L', classId: c9a, parent: 'Bpk. Hendra Putra', wa: '6281248100103', profileTier: 'mid' },
      { nisn: '0114829104', name: 'Febriola Rumaropen', gender: 'P', classId: c9a, parent: 'Ibu Naomi Rumaropen', wa: '6281248100104', profileTier: 'high' },
      { nisn: '0114829105', name: 'Davin Rumkorem', gender: 'L', classId: c9a, parent: 'Bpk. Marten Rumkorem', wa: '6281248100105', profileTier: 'low' },
      { nisn: '0114829106', name: 'Aulia Rahmadani', gender: 'P', classId: c9a, parent: 'Ibu Nurhayati', wa: '6281248100106', profileTier: 'mid' },
      { nisn: '0114829107', name: 'Kornelis Fonataba', gender: 'L', classId: c9a, parent: 'Bpk. Silas Fonataba', wa: '6281248100107', profileTier: 'incomplete' },
      { nisn: '0114829108', name: 'Nadia Safitri', gender: 'P', classId: c9a, parent: 'Bpk. Darmawan', wa: '6281248100108', profileTier: 'mid' },
      { nisn: '0114829109', name: 'Samuel Bless', gender: 'L', classId: c9a, parent: 'Ibu Ruth Bless', wa: '6281248100109', profileTier: 'high' },
      { nisn: '0114829110', name: 'Siti Aisyah Rumagesan', gender: 'P', classId: c9a, parent: 'Bpk. Idris Rumagesan', wa: '6281248100110', profileTier: 'low' },

      // VIII-A (6 students)
      { nisn: '0125930201', name: 'Gabriel Kondjol', gender: 'L', classId: c8a, parent: 'Bpk. Matias Kondjol', wa: '6281248200201', profileTier: 'high' },
      { nisn: '0125930202', name: 'Chintya Maharani', gender: 'P', classId: c8a, parent: 'Ibu Sri Wahyuni', wa: '6281248200202', profileTier: 'mid' },
      { nisn: '0125930203', name: 'Fajar Ramadhan', gender: 'L', classId: c8a, parent: 'Bpk. Ahmad Fauzi', wa: '6281248200203', profileTier: 'mid' },
      { nisn: '0125930204', name: 'Gracia Mambrasar', gender: 'P', classId: c8a, parent: 'Ibu Ester Mambrasar', wa: '6281248200204', profileTier: 'high' },
      { nisn: '0125930205', name: 'Yeremia Snanfi', gender: 'L', classId: c8a, parent: 'Bpk. Paulus Snanfi', wa: '6281248200205', profileTier: 'low' },
      { nisn: '0125930206', name: 'Zahra Al-Fitri', gender: 'P', classId: c8a, parent: 'Ibu Fatimah', wa: '6281248200206', profileTier: 'incomplete' },

      // VII-A (6 students)
      { nisn: '0136041301', name: 'Alvaro Yarangga', gender: 'L', classId: c7a, parent: 'Bpk. Hosea Yarangga', wa: '6281248300301', profileTier: 'high' },
      { nisn: '0136041302', name: 'Putri Kailuhu', gender: 'P', classId: c7a, parent: 'Ibu Marlina Kailuhu', wa: '6281248300302', profileTier: 'mid' },
      { nisn: '0136041303', name: 'Muhammad Ilham', gender: 'L', classId: c7a, parent: 'Bpk. Yusuf', wa: '6281248300303', profileTier: 'mid' },
      { nisn: '0136041304', name: 'Debora Wayoi', gender: 'P', classId: c7a, parent: 'Bpk. Daniel Wayoi', wa: '6281248300304', profileTier: 'high' },
      { nisn: '0136041305', name: 'Rafael Kocu', gender: 'L', classId: c7a, parent: 'Ibu Maria Kocu', wa: '6281248300305', profileTier: 'low' },
      { nisn: '0136041306', name: 'Anisa Permata', gender: 'P', classId: c7a, parent: 'Bpk. Budi Santoso', wa: '6281248300306', profileTier: 'mid' },
    ];

    const insertStudent = db.prepare(
      `INSERT INTO students (nisn, full_name, gender, class_id, parent_name, parent_whatsapp, address, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Kota Sorong', 'Aktif')`
    );

    const studentsCreated: { id: number; classId: number; tier: string; name: string; parent: string; wa: string }[] = [];
    for (const s of studentSeed) {
      const res = insertStudent.run(s.nisn, s.name, s.gender, s.classId, s.parent, s.wa);
      studentsCreated.push({
        id: Number(res.lastInsertRowid),
        classId: s.classId,
        tier: s.profileTier,
        name: s.name,
        parent: s.parent,
        wa: s.wa,
      });
    }

    // 8. Seed Meetings 1-20 for Matematika & Bahasa Indonesia across classes
    const insertMeeting = db.prepare(
      `INSERT INTO meetings (class_id, subject_id, semester_id, academic_year_id, meeting_number, topic, meeting_date, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const topicsMat = [
      'Bilangan Berpangkat', 'Bentuk Akar', 'Persamaan Kuadrat', 'Fungsi Kuadrat',
      'Transformasi Refleksi', 'Transformasi Translasi', 'Rotasi & Dilatasi', 'Kesebangunan Segitiga',
      'Kekongruenan Bangun', 'Latihan Terpadu I', 'Tabung & Luas Permukaan', 'Kerucut & Volume',
      'Bola & Aplikasi', 'Statistika Deskriptif', 'Mean, Median, Modus', 'Peluang Empirik',
      'Peluang Teoretik', 'Pemecahan Masalah Kontekstual', 'Review Persiapan AAS', 'Evaluasi Akhir Pertemuan'
    ];
    for (const cid of [c9a, c8a, c7a]) {
      for (const sid of [sMat, sBind, sIpa]) {
        for (let m = 1; m <= 20; m++) {
          const month = m <= 8 ? '08' : m <= 14 ? '09' : m <= 18 ? '10' : '11';
          const day = String(((m * 3) % 26) + 2).padStart(2, '0');
          insertMeeting.run(
            cid,
            sid,
            semGanjilId,
            yearId,
            m,
            sid === sMat ? topicsMat[m - 1] : `Pertemuan ${String(m).padStart(2, '0')} Materi Pokok`,
            `2026-${month}-${day}`,
            sid === sMat ? t1 : sid === sBind ? t2 : t3
          );
        }
      }
    }

    // 9. Seed Assessment Data for Matematika, Bahasa Indonesia, IPA
    const insertInit = db.prepare(
      `INSERT INTO initial_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, diagnostic_note, assessed_at, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, '2026-07-22', ?)`
    );
    const insertAssign = db.prepare(
      `INSERT INTO assignments (student_id, class_id, subject_id, semester_id, academic_year_id, meeting_number, score, submission_status, attendance_status, teacher_note, graded_at, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertCrit = db.prepare(
      `INSERT INTO critical_thinking (student_id, class_id, subject_id, semester_id, academic_year_id, activity_title, teacher_question, student_answer, accuracy_score, analysis_score, reasoning_score, expression_score, conclusion_score, average_score, category_label, assessed_at, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertDaily = db.prepare(
      `INSERT INTO daily_tests (student_id, class_id, subject_id, semester_id, academic_year_id, test_index, test_name, topic, test_date, score, note, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertMid = db.prepare(
      `INSERT INTO midterm_scores (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, note, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, '2026-09-25', ?, ?)`
    );
    const insertFinal = db.prepare(
      `INSERT INTO final_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, note, teacher_id)
       VALUES (?, ?, ?, ?, ?, ?, '2026-11-24', ?, ?)`
    );

    const subjectList = [
      { id: sMat, tid: t1 },
      { id: sBind, tid: t2 },
      { id: sIpa, tid: t3 },
    ];

    studentsCreated.forEach((st, idx) => {
      subjectList.forEach((subj, sIdx) => {
        const base =
          st.tier === 'high' ? 88 : st.tier === 'mid' ? 78 : st.tier === 'low' ? 63 : 76;
        const jitter = ((idx * 3 + sIdx * 5) % 9) - 4;
        const clamp = (n: number) => Math.max(45, Math.min(99, Math.round(n)));

        // Asesmen Awal
        insertInit.run(
          st.id,
          st.classId,
          subj.id,
          semGanjilId,
          yearId,
          clamp(base - 8 + jitter),
          st.tier === 'low' ? 'Memerlukan penguatan konsep prasyarat' : 'Kesiapan belajar baik',
          subj.tid
        );

        // 20 Meetings Assignments & Attendance
        for (let m = 1; m <= 20; m++) {
          const isMissingForIncomplete = st.tier === 'incomplete' && m > 14;
          const att: 'H' | 'S' | 'I' | 'A' =
            st.tier === 'low' && (m === 7 || m === 15)
              ? 'A'
              : m === 11 && idx % 4 === 0
              ? 'S'
              : m === 14 && idx % 5 === 0
              ? 'I'
              : 'H';
          const score = isMissingForIncomplete
            ? null
            : clamp(base + ((m % 5) - 2) + jitter * 0.5 + (m > 12 ? 3 : 0));
          const subStatus = isMissingForIncomplete
            ? 'Belum Dinilai'
            : m % 7 === 0 && st.tier === 'low'
            ? 'Terlambat'
            : 'Tepat Waktu';

          insertAssign.run(
            st.id,
            st.classId,
            subj.id,
            semGanjilId,
            yearId,
            m,
            score,
            subStatus,
            att,
            score !== null && score >= 90 ? 'Sangat teliti' : '',
            score !== null ? `2026-10-${String((m % 28) + 1).padStart(2, '0')}` : '',
            subj.tid
          );
        }

        // Critical Thinking (2 activities)
        const ct1 = clamp(base + jitter);
        const ct2 = clamp(base + 2 + jitter);
        for (const [aIdx, ctScore] of [ct1, ct2].entries()) {
          const avg = Number(ctScore.toFixed(2));
          insertCrit.run(
            st.id,
            st.classId,
            subj.id,
            semGanjilId,
            yearId,
            aIdx === 0 ? 'Diskusi Pemecahan Masalah Kontekstual' : 'Presentasi Penalaran Terbuka',
            aIdx === 0
              ? 'Mengapa pendekatan model tersebut paling efisien untuk menyelesaikan kasus nyata?'
              : 'Bagaimana Anda menyimpulkan hubungan antarvariabel dari data pengamatan?',
            'Siswa mampu memaparkan langkah analisis secara runtut dan memberikan alasan logis.',
            clamp(ctScore + 1),
            clamp(ctScore),
            clamp(ctScore - 1),
            clamp(ctScore),
            clamp(ctScore + 1),
            avg,
            computeCriticalCategory(avg),
            aIdx === 0 ? '2026-08-29' : '2026-10-18',
            subj.tid
          );
        }

        // Daily Tests (10 UH columns, populate 1-6, leave 7-10 empty or populated)
        for (let uh = 1; uh <= 10; uh++) {
          const filled = uh <= 6;
          const uhScore = filled ? clamp(base + ((uh * 2 + idx) % 7) - 3) : null;
          insertDaily.run(
            st.id,
            st.classId,
            subj.id,
            semGanjilId,
            yearId,
            uh,
            `UH ${uh}`,
            `Bab ${Math.ceil(uh / 2)}`,
            filled ? `2026-${uh <= 3 ? '08' : uh <= 5 ? '09' : '10'}-${String(uh * 3 + 5).padStart(2, '0')}` : '',
            uhScore,
            '',
            subj.tid
          );
        }

        // UTS
        insertMid.run(
          st.id,
          st.classId,
          subj.id,
          semGanjilId,
          yearId,
          clamp(base + jitter),
          st.tier === 'low' ? 'Perlu remedial terarah' : 'Tuntas UTS',
          subj.tid
        );

        // AAS/UAS (leave NULL for incomplete tier so BELUM LENGKAP status demonstrates clearly)
        insertFinal.run(
          st.id,
          st.classId,
          subj.id,
          semGanjilId,
          yearId,
          st.tier === 'incomplete' ? null : clamp(base + 3 + jitter),
          st.tier === 'incomplete' ? 'Susulan AAS dijadwalkan' : 'Sudah mengikuti AAS 2026',
          subj.tid
        );

        recalculateStudentFinalGrade(st.id, st.classId, subj.id, semGanjilId, yearId);
      });
    });

    // 10. Seed WhatsApp Notification History & Monthly Report Schedules
    const insertWa = db.prepare(
      `INSERT INTO whatsapp_notifications (student_id, student_name, class_name, recipient_name, recipient_phone, notification_type, message_body, delivery_status, wa_link, sent_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertWa.run(
      studentsCreated[0].id,
      studentsCreated[0].name,
      'IX-A',
      studentsCreated[0].parent,
      studentsCreated[0].wa,
      'laporan_bulanan',
      'Yth. Bpk. Lukas Kambu, berikut laporan perkembangan belajar ananda Yohanes Kambu (IX-A) Bulan November 2026 di SMP Negeri 1 Kota Sorong: Kehadiran 100% (20/20), Nilai Matematika sementara 91.25 (Sangat Baik). Terima kasih.',
      'Terkirim',
      `https://wa.me/${studentsCreated[0].wa}?text=Laporan+Bulanan+SMPN1+Sorong`,
      'Yuliana Kambu, S.Pd., M.Pd.'
    );
    insertWa.run(
      studentsCreated[4].id,
      studentsCreated[4].name,
      'IX-A',
      studentsCreated[4].parent,
      studentsCreated[4].wa,
      'pendampingan',
      'Yth. Bpk. Marten Rumkorem, kami informasikan bahwa ananda Davin Rumkorem (IX-A) memerlukan pendampingan belajar tambahan menjelang Asesmen Akhir Semester 2026 pada mapel Matematika. Mohon dukungan pendampingan di rumah.',
      'Terkirim',
      `https://wa.me/${studentsCreated[4].wa}?text=Info+Pendampingan+SMPN1+Sorong`,
      'Hendrik Wambrauw, S.Pd.'
    );

    const insertSchedule = db.prepare(
      `INSERT INTO monthly_report_schedules (month_label, class_id, subject_id, auto_send_day, include_attendance, include_scores, include_teacher_note, is_enabled, last_dispatched_at, dispatched_count)
       VALUES (?, ?, ?, ?, 1, 1, 1, 1, ?, ?)`
    );
    insertSchedule.run('November 2026', c9a, sMat, 28, '2026-11-28 08:00:00', 10);
    insertSchedule.run('Oktober 2026', c9a, sMat, 28, '2026-10-28 08:00:00', 10);

    // 11. Initial Audit Log
    db.prepare(
      `INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, old_value, new_value, details)
       VALUES (?, 'Sistem Melverse', 'admin', 'SEED_DATABASE', 'system', '2026/2027', '', 'Initialized', 'Inisialisasi basis data akademik SMP Negeri 1 Kota Sorong Tahun Pelajaran 2026/2027')`
    ).run(uAdmin);
  });

  insertTx();
}

export function extractStudentFirstNameUsername(fullName: string): string {
  const first = fullName
    .trim()
    .split(/\s+/)[0]
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return first || 'siswa';
}

const LEGACY_DUMMY_TEACHER_NIPS = [
  '198407122010011014',
  '198703212011012008',
  '198911052014021003',
  '199002182015032006',
  '198508192009042001',
  '196805141994121002',
];

const LEGACY_DUMMY_STUDENT_NISNS = [
  '0114829101', '0114829102', '0114829103', '0114829104', '0114829105',
  '0114829106', '0114829107', '0114829108', '0114829109', '0114829110',
  '0125930201', '0125930202', '0125930203', '0125930204', '0125930205', '0125930206',
  '0136041301', '0136041302', '0136041303', '0136041304', '0136041305', '0136041306',
];

import { OFFICIAL_STUDENTS, OFFICIAL_TEACHERS } from './officialRosterData.ts';

function seedDemoGradesForClassIXA(classId: number, semGanjilId: number, yearId: number): void {
  const students = db
    .prepare(`SELECT id, full_name FROM students WHERE class_id = ? AND status = 'Aktif' ORDER BY id ASC`)
    .all(classId) as { id: number; full_name: string }[];
  if (students.length === 0) return;

  const targetSubjects = db
    .prepare(`SELECT id, teacher_id, code, name FROM subjects WHERE code IN ('MTK', 'BIN', 'IPA') ORDER BY id ASC`)
    .all() as { id: number; teacher_id: number | null; code: string; name: string }[];
  if (targetSubjects.length === 0) return;

  const insertMeeting = db.prepare(
    `INSERT OR IGNORE INTO meetings (class_id, subject_id, semester_id, academic_year_id, meeting_number, topic, meeting_date, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertInit = db.prepare(
    `INSERT OR IGNORE INTO initial_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, diagnostic_note, assessed_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, '2026-07-22', ?)`
  );
  const insertAssign = db.prepare(
    `INSERT OR IGNORE INTO assignments (student_id, class_id, subject_id, semester_id, academic_year_id, meeting_number, score, submission_status, attendance_status, teacher_note, graded_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertCrit = db.prepare(
    `INSERT INTO critical_thinking (student_id, class_id, subject_id, semester_id, academic_year_id, activity_title, teacher_question, student_answer, accuracy_score, analysis_score, reasoning_score, expression_score, conclusion_score, average_score, category_label, assessed_at, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertDaily = db.prepare(
    `INSERT OR IGNORE INTO daily_tests (student_id, class_id, subject_id, semester_id, academic_year_id, test_index, test_name, topic, test_date, score, note, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertMid = db.prepare(
    `INSERT OR IGNORE INTO midterm_scores (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, note, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, '2026-09-25', ?, ?)`
  );
  const insertFinal = db.prepare(
    `INSERT OR IGNORE INTO final_assessments (student_id, class_id, subject_id, semester_id, academic_year_id, score, exam_date, note, teacher_id)
     VALUES (?, ?, ?, ?, ?, ?, '2026-11-24', ?, ?)`
  );

  const topicsMat = [
    'Bilangan Berpangkat', 'Bentuk Akar', 'Persamaan Kuadrat', 'Fungsi Kuadrat',
    'Transformasi Refleksi', 'Transformasi Translasi', 'Rotasi & Dilatasi', 'Kesebangunan Segitiga',
    'Kekongruenan Bangun', 'Latihan Terpadu I', 'Tabung & Luas Permukaan', 'Kerucut & Volume',
    'Bola & Aplikasi', 'Statistika Deskriptif', 'Mean, Median, Modus', 'Peluang Empirik',
    'Peluang Teoretik', 'Pemecahan Masalah Kontekstual', 'Review Persiapan AAS', 'Evaluasi Akhir Pertemuan',
  ];

  for (const subj of targetSubjects) {
    for (let m = 1; m <= 20; m++) {
      const month = m <= 8 ? '08' : m <= 14 ? '09' : m <= 18 ? '10' : '11';
      const day = String(((m * 3) % 26) + 2).padStart(2, '0');
      insertMeeting.run(
        classId,
        subj.id,
        semGanjilId,
        yearId,
        m,
        subj.code === 'MTK' ? topicsMat[m - 1] : `Pertemuan ${String(m).padStart(2, '0')} Materi Pokok`,
        `2026-${month}-${day}`,
        subj.teacher_id
      );
    }
  }

  students.forEach((st, idx) => {
    const tier = idx % 7 === 6 ? 'incomplete' : idx % 5 === 4 ? 'low' : idx % 3 === 0 ? 'high' : 'mid';
    const base = tier === 'high' ? 89 : tier === 'mid' ? 80 : tier === 'low' ? 66 : 77;
    const clamp = (n: number) => Math.max(48, Math.min(99, Math.round(n)));

    targetSubjects.forEach((subj, sIdx) => {
      const jitter = ((idx * 3 + sIdx * 5) % 9) - 4;
      insertInit.run(
        st.id,
        classId,
        subj.id,
        semGanjilId,
        yearId,
        clamp(base - 7 + jitter),
        tier === 'low' ? 'Memerlukan penguatan konsep prasyarat' : 'Kesiapan belajar baik',
        subj.teacher_id
      );

      for (let m = 1; m <= 20; m++) {
        const isMissing = tier === 'incomplete' && m > 15;
        const att: 'H' | 'S' | 'I' | 'A' =
          tier === 'low' && (m === 7 || m === 15)
            ? 'A'
            : m === 11 && idx % 4 === 0
            ? 'S'
            : m === 14 && idx % 5 === 0
            ? 'I'
            : 'H';
        const score = isMissing ? null : clamp(base + ((m % 5) - 2) + jitter * 0.5 + (m > 12 ? 3 : 0));
        const subStatus = isMissing ? 'Belum Dinilai' : m % 7 === 0 && tier === 'low' ? 'Terlambat' : 'Tepat Waktu';
        insertAssign.run(
          st.id,
          classId,
          subj.id,
          semGanjilId,
          yearId,
          m,
          score,
          subStatus,
          att,
          score !== null && score >= 90 ? 'Sangat teliti' : '',
          score !== null ? `2026-10-${String((m % 28) + 1).padStart(2, '0')}` : '',
          subj.teacher_id
        );
      }

      const ct1 = clamp(base + jitter);
      const ct2 = clamp(base + 2 + jitter);
      [ct1, ct2].forEach((ctScore, aIdx) => {
        const avg = Number(ctScore.toFixed(2));
        insertCrit.run(
          st.id,
          classId,
          subj.id,
          semGanjilId,
          yearId,
          aIdx === 0 ? 'Diskusi Pemecahan Masalah Kontekstual' : 'Presentasi Penalaran Terbuka',
          aIdx === 0
            ? 'Mengapa pendekatan model tersebut paling efisien untuk menyelesaikan kasus nyata?'
            : 'Bagaimana Anda menyimpulkan hubungan antarvariabel dari data pengamatan?',
          'Siswa mampu memaparkan langkah analisis secara runtut dan memberikan alasan logis.',
          clamp(ctScore + 1),
          clamp(ctScore),
          clamp(ctScore - 1),
          clamp(ctScore),
          clamp(ctScore + 1),
          avg,
          computeCriticalCategory(avg),
          aIdx === 0 ? '2026-08-29' : '2026-10-18',
          subj.teacher_id
        );
      });

      for (let uh = 1; uh <= 10; uh++) {
        const filled = uh <= 6;
        const uhScore = filled ? clamp(base + ((uh * 2 + idx) % 7) - 3) : null;
        insertDaily.run(
          st.id,
          classId,
          subj.id,
          semGanjilId,
          yearId,
          uh,
          `UH ${uh}`,
          `Bab ${Math.ceil(uh / 2)}`,
          filled ? `2026-${uh <= 3 ? '08' : uh <= 5 ? '09' : '10'}-${String(uh * 3 + 5).padStart(2, '0')}` : '',
          uhScore,
          '',
          subj.teacher_id
        );
      }

      insertMid.run(
        st.id,
        classId,
        subj.id,
        semGanjilId,
        yearId,
        clamp(base + jitter),
        tier === 'low' ? 'Perlu remedial terarah' : 'Tuntas UTS',
        subj.teacher_id
      );

      insertFinal.run(
        st.id,
        classId,
        subj.id,
        semGanjilId,
        yearId,
        tier === 'incomplete' ? null : clamp(base + 3 + jitter),
        tier === 'incomplete' ? 'Susulan AAS dijadwalkan' : 'Sudah mengikuti AAS 2026',
        subj.teacher_id
      );

      recalculateStudentFinalGrade(st.id, classId, subj.id, semGanjilId, yearId);
    });
  });
}

export function syncOfficialRoster(): void {
  const yearRow = db.prepare(`SELECT id FROM academic_years WHERE is_active = 1 LIMIT 1`).get() as
    | { id: number }
    | undefined;
  const fallbackYear = yearRow || (db.prepare(`SELECT id FROM academic_years ORDER BY id ASC LIMIT 1`).get() as { id: number } | undefined);
  if (!fallbackYear) return;
  const yearId = fallbackYear.id;

  const semRow = db.prepare(`SELECT id FROM semesters WHERE is_active = 1 LIMIT 1`).get() as { id: number } | undefined;
  const semId =
    semRow?.id ||
    (db.prepare(`SELECT id FROM semesters ORDER BY id ASC LIMIT 1`).get() as { id: number } | undefined)?.id ||
    1;

  const tx = db.transaction(() => {
    // 1. Ensure all 31 official rombel classes exist
    const classOrder = new Map<string, string>();
    for (const st of OFFICIAL_STUDENTS) {
      if (!classOrder.has(st.class_name)) {
        classOrder.set(st.class_name, st.grade_level);
      }
    }
    const sortedClasses = Array.from(classOrder.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [name, grade] of sortedClasses) {
      db.prepare(
        `INSERT OR IGNORE INTO classes (name, grade_level, academic_year_id, capacity) VALUES (?, ?, ?, 36)`
      ).run(name, grade, yearId);
      db.prepare(`UPDATE classes SET capacity = MAX(capacity, 36) WHERE name = ?`).run(name);
    }

    // 2. Clean legacy placeholder teachers if still present
    const dummyPlaceholder = db
      .prepare(`SELECT id, user_id FROM teachers WHERE nip IN (${LEGACY_DUMMY_TEACHER_NIPS.map(() => '?').join(',')})`)
      .all(...LEGACY_DUMMY_TEACHER_NIPS) as { id: number; user_id: number | null }[];
    if (dummyPlaceholder.length > 0) {
      const dummyTeacherIds = dummyPlaceholder.map((d) => d.id);
      const placeholders = dummyTeacherIds.map(() => '?').join(',');
      db.prepare(`UPDATE subjects SET teacher_id = NULL WHERE teacher_id IN (${placeholders})`).run(...dummyTeacherIds);
      db.prepare(`UPDATE classes SET homeroom_teacher_id = NULL WHERE homeroom_teacher_id IN (${placeholders})`).run(
        ...dummyTeacherIds
      );
      db.prepare(`DELETE FROM teachers WHERE id IN (${placeholders})`).run(...dummyTeacherIds);
      db.prepare(`DELETE FROM users WHERE username = 'guru.matematika'`).run();
    }

    const classRows = db.prepare(`SELECT id, name, homeroom_teacher_id FROM classes`).all() as {
      id: number;
      name: string;
      homeroom_teacher_id: number | null;
    }[];
    const classMap = new Map(classRows.map((c) => [c.name, c.id]));

    // 3. Upsert all 52 Official Teachers
    const findTeacher = db.prepare(`SELECT id FROM teachers WHERE nip = ?`);
    const updateTeacher = db.prepare(
      `UPDATE teachers SET full_name = ?, gender = ?, birth_place = ?, birth_date = ?, nik = ?, employment_status = ?, role_title = ? WHERE id = ?`
    );
    const insertTeacher = db.prepare(
      `INSERT INTO teachers (nip, full_name, subject_ids_json, phone, email, role_title, gender, birth_place, birth_date, nik, employment_status)
       VALUES (?, ?, '[]', '', '', ?, ?, ?, ?, ?, ?)`
    );

    for (const t of OFFICIAL_TEACHERS) {
      const loginId = (t.nip || t.nik).trim();
      const roleTitle = t.nip ? `Guru (${t.employment_status})` : `${t.employment_status} (Login NIK)`;
      const existing = findTeacher.get(loginId) as { id: number } | undefined;
      if (existing) {
        updateTeacher.run(
          t.full_name,
          t.gender,
          t.birth_place,
          t.birth_date,
          t.nik,
          t.employment_status,
          roleTitle,
          existing.id
        );
      } else {
        insertTeacher.run(
          loginId,
          t.full_name,
          roleTitle,
          t.gender,
          t.birth_place,
          t.birth_date,
          t.nik,
          t.employment_status
        );
      }
    }

    // Link Melsya Lilian Nanuru's teacher record cleanly to admin or keep separate NIP login
    const allTeacherRows = db
      .prepare(`SELECT id, nip, full_name, homeroom_class_id FROM teachers ORDER BY id ASC`)
      .all() as { id: number; nip: string; full_name: string; homeroom_class_id: number | null }[];

    // Assign homeroom teachers for classes that don't yet have one
    const unassignedClasses = classRows.filter((c) => !c.homeroom_teacher_id);
    if (unassignedClasses.length > 0 && allTeacherRows.length > 0) {
      const melsya = allTeacherRows.find((t) => t.nip === '198712082022212016');
      const pool = allTeacherRows.filter((t) => !t.homeroom_class_id);
      let poolIdx = 0;
      for (const cls of unassignedClasses) {
        let assignedTeacher =
          cls.name === 'IX-A' && melsya && !melsya.homeroom_class_id ? melsya : pool[poolIdx++] || allTeacherRows[0];
        if (!assignedTeacher) continue;
        db.prepare(`UPDATE classes SET homeroom_teacher_id = ? WHERE id = ?`).run(assignedTeacher.id, cls.id);
        db.prepare(`UPDATE teachers SET homeroom_class_id = ? WHERE id = ?`).run(cls.id, assignedTeacher.id);
        assignedTeacher.homeroom_class_id = cls.id;
      }
    }

    // Assign subject teachers for subjects missing a teacher_id
    const subjectsMissingTeacher = db.prepare(`SELECT id, code FROM subjects WHERE teacher_id IS NULL`).all() as {
      id: number;
      code: string;
    }[];
    if (subjectsMissingTeacher.length > 0 && allTeacherRows.length > 0) {
      const findByName = (q: string) =>
        allTeacherRows.find((t) => t.full_name.toLowerCase().includes(q.toLowerCase()))?.id;
      const preferredMap: Record<string, number | undefined> = {
        AH: findByName('I Dewa Made Warbawa') || findByName('Ni Wayan Mundri'),
        KKA: findByName('Melsya Lilian Nanuru'),
        TIK: findByName('Melsya Lilian Nanuru') || findByName('Arif Mahmudi'),
        PAI: findByName('Abdul Hakim') || findByName('Nuraini'),
        PAKK: findByName('Florentina Susanty') || findByName('Kornelia Suni'),
        PAK: findByName('Beatrix') || findByName('Josina Aponno'),
      };
      subjectsMissingTeacher.forEach((subj, i) => {
        const tid = preferredMap[subj.code] || allTeacherRows[i % allTeacherRows.length].id;
        db.prepare(`UPDATE subjects SET teacher_id = ? WHERE id = ?`).run(tid, subj.id);
      });
    }

    // Ensure every teacher has subject_ids_json synchronized with subjects.teacher_id and fallback general subject
    const currentSubjects = db.prepare(`SELECT id, code, teacher_id FROM subjects ORDER BY id ASC`).all() as {
      id: number;
      code: string;
      teacher_id: number | null;
    }[];
    const generalPool = currentSubjects.filter((s) =>
      ['MTK', 'BIN', 'IPA', 'BIG', 'IPS', 'TIK', 'KKA', 'MULOK', 'PP', 'PJOK', 'SEN'].includes(s.code)
    );
    const fallbackPool = generalPool.length > 0 ? generalPool : currentSubjects;
    const teacherRowsWithSubjects = db
      .prepare(`SELECT id, role_title, subject_ids_json FROM teachers ORDER BY id ASC`)
      .all() as { id: number; role_title: string; subject_ids_json: string }[];

    const updateTeacherSubjects = db.prepare(`UPDATE teachers SET subject_ids_json = ? WHERE id = ?`);
    teacherRowsWithSubjects.forEach((tr, idx) => {
      const idSet = new Set<number>();
      try {
        const parsed = JSON.parse(tr.subject_ids_json || '[]');
        if (Array.isArray(parsed)) {
          parsed.forEach((v) => {
            const n = Number(v);
            if (Number.isInteger(n) && n > 0) idSet.add(n);
          });
        }
      } catch {
        // ignore
      }
      for (const s of currentSubjects) {
        if (s.teacher_id === tr.id) idSet.add(s.id);
      }
      if (idSet.size === 0 && !tr.role_title.toLowerCase().includes('kepala sekolah') && fallbackPool.length > 0) {
        idSet.add(fallbackPool[idx % fallbackPool.length].id);
      }
      const nextJson = JSON.stringify(Array.from(idSet).sort((a, b) => a - b));
      if (nextJson !== tr.subject_ids_json) {
        updateTeacherSubjects.run(nextJson, tr.id);
      }
    });

    // Update school principal setting if still placeholder
    db.prepare(`UPDATE school_settings SET value = 'SMP NEGERI 1 KOTA SORONG' WHERE key = 'school_name'`).run();

    // 4. Clean legacy 22 dummy placeholder students if still present
    const dummyStudents = db
      .prepare(
        `SELECT id, user_id FROM students WHERE nisn IN (${LEGACY_DUMMY_STUDENT_NISNS.map(() => '?').join(',')})`
      )
      .all(...LEGACY_DUMMY_STUDENT_NISNS) as { id: number; user_id: number | null }[];
    if (dummyStudents.length > 0) {
      const dummyUserIds = dummyStudents.map((s) => s.user_id).filter((id): id is number => Boolean(id));
      const dummyStudentIds = dummyStudents.map((s) => s.id);
      db.prepare(`DELETE FROM whatsapp_notifications WHERE student_id IN (${dummyStudentIds.map(() => '?').join(',')})`).run(
        ...dummyStudentIds
      );
      db.prepare(`DELETE FROM students WHERE id IN (${dummyStudentIds.map(() => '?').join(',')})`).run(...dummyStudentIds);
      if (dummyUserIds.length > 0) {
        db.prepare(`DELETE FROM users WHERE id IN (${dummyUserIds.map(() => '?').join(',')}) AND role = 'siswa'`).run(
          ...dummyUserIds
        );
      }
      // Also clear stale empty deep learning rows from dummy students
      db.prepare(`DELETE FROM deep_learning_assessments WHERE student_id NOT IN (SELECT id FROM students)`).run();
      db.prepare(`DELETE FROM deep_learning_observations WHERE student_id NOT IN (SELECT id FROM students)`).run();
    }

    // 5. Upsert all 977 Official Students
    const findStudent = db.prepare(`SELECT id FROM students WHERE nisn = ?`);
    const updateStudent = db.prepare(
      `UPDATE students SET full_name = ?, gender = ?, class_id = ?, nipd = ?, birth_place = ?, birth_date = ?, nik = ?, religion = ?, status = 'Aktif' WHERE id = ?`
    );
    const insertStudent = db.prepare(
      `INSERT INTO students (nisn, nipd, full_name, gender, class_id, parent_name, parent_whatsapp, address, birth_place, birth_date, nik, religion, status)
       VALUES (?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, 'Aktif')`
    );

    for (const s of OFFICIAL_STUDENTS) {
      const cid = classMap.get(s.class_name) || classRows[0]?.id;
      if (!cid) continue;
      const existing = findStudent.get(s.nisn) as { id: number } | undefined;
      if (existing) {
        updateStudent.run(
          s.full_name,
          s.gender,
          cid,
          s.nipd,
          s.birth_place,
          s.birth_date,
          s.nik,
          s.religion,
          existing.id
        );
      } else {
        insertStudent.run(
          s.nisn,
          s.nipd,
          s.full_name,
          s.gender,
          cid,
          s.birth_place || 'Kota Sorong',
          s.birth_place,
          s.birth_date,
          s.nik,
          s.religion
        );
      }
    }

    // 6. Seed demonstration grades for IX-A if final_grades is currently empty
    const fgCount = db.prepare(`SELECT COUNT(*) as cnt FROM final_grades`).get() as { cnt: number };
    if (fgCount.cnt === 0) {
      const ixAClassId = classMap.get('IX-A') || classRows[0]?.id;
      if (ixAClassId) {
        seedDemoGradesForClassIXA(ixAClassId, semId, yearId);
      }
    }
  });

  tx();
}

export function syncTeacherAndStudentAccounts(): void {
  const tx = db.transaction(() => {
    // 0. Ensure admin account uses username 'admin' and initial password 'admin123' (hashed with scrypt)
    const adminRow = db
      .prepare(`SELECT id, password_hash FROM users WHERE username = 'admin'`)
      .get() as { id: number; password_hash: string | null } | undefined;
    if (!adminRow) {
      db.prepare(
        `INSERT INTO users (username, password_hash, full_name, role, email, phone, is_active)
         VALUES ('admin', ?, 'Melsya Lilian Nanuru', 'admin', 'melsyananuru01@gmail.com', '081248001001', 1)`
      ).run(hashPassword('admin123'));
    } else if (!adminRow.password_hash) {
      db.prepare(
        `UPDATE users SET password_hash = ?, full_name = 'Melsya Lilian Nanuru' WHERE id = ?`
      ).run(hashPassword('admin123'), adminRow.id);
    }

    // Ensure other initial staff role shortcuts also have password hashes if NULL
    const uninitializedStaff = db
      .prepare(`SELECT id FROM users WHERE password_hash IS NULL AND role IN ('guru', 'wali_kelas', 'kepala_sekolah')`)
      .all() as { id: number }[];
    if (uninitializedStaff.length > 0) {
      const defaultStaffHash = hashPassword('admin123');
      for (const st of uninitializedStaff) {
        db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(defaultStaffHash, st.id);
      }
    }

    // Preload existing usernames to avoid N+1 SQLite queries across 52 teachers + 977 students
    const existingUsers = db.prepare(`SELECT id, username FROM users`).all() as { id: number; username: string }[];
    const userIdByLowerUsername = new Map<string, number>();
    const userIdsSet = new Set<number>();
    for (const u of existingUsers) {
      userIdByLowerUsername.set(u.username.toLowerCase(), u.id);
      userIdsSet.add(u.id);
    }

    const insertUserStmt = db.prepare(
      `INSERT INTO users (username, password_hash, full_name, role, email, phone, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    );

    // 1. Ensure every teacher can sign in with Username = NIP/NIK and Password = NIP/NIK
    const teachers = db
      .prepare(`SELECT id, user_id, nip, full_name, phone, email, role_title FROM teachers ORDER BY id ASC`)
      .all() as {
      id: number;
      user_id: number | null;
      nip: string;
      full_name: string;
      phone: string;
      email: string;
      role_title: string;
    }[];

    const linkTeacherUser = db.prepare(`UPDATE teachers SET user_id = ? WHERE id = ?`);
    for (const t of teachers) {
      const nip = String(t.nip || '').trim();
      if (!nip) continue;
      const existingUid = userIdByLowerUsername.get(nip.toLowerCase());
      if (existingUid) {
        if (!t.user_id || !userIdsSet.has(t.user_id)) {
          linkTeacherUser.run(existingUid, t.id);
        }
        continue;
      }
      const isPrincipal = t.role_title.toLowerCase().includes('kepala sekolah');
      const role = isPrincipal ? 'kepala_sekolah' : 'guru';
      const hashed = hashPassword(nip);
      const info = insertUserStmt.run(nip, hashed, t.full_name, role, t.email || '', t.phone || '');
      const newUid = Number(info.lastInsertRowid);
      userIdByLowerUsername.set(nip.toLowerCase(), newUid);
      userIdsSet.add(newUid);
      if (!t.user_id || !userIdsSet.has(t.user_id)) {
        linkTeacherUser.run(newUid, t.id);
      }
    }

    // 2. Ensure every student can sign in with Username = Nama Depan (deduplicated safely) and Password = siswa123
    const students = db
      .prepare(`SELECT id, user_id, nisn, full_name, parent_whatsapp FROM students WHERE status = 'Aktif' ORDER BY id ASC`)
      .all() as {
      id: number;
      user_id: number | null;
      nisn: string;
      full_name: string;
      parent_whatsapp: string;
    }[];

    const defaultStudentHash = hashPassword('siswa123');
    const linkStudentUser = db.prepare(`UPDATE students SET user_id = ? WHERE id = ?`);
    for (const s of students) {
      if (s.user_id && userIdsSet.has(s.user_id)) {
        continue;
      }

      const base = extractStudentFirstNameUsername(s.full_name);
      let candidate = base;
      if (userIdByLowerUsername.has(candidate.toLowerCase())) {
        candidate = `${base}${s.nisn.slice(-2)}`;
      }
      if (userIdByLowerUsername.has(candidate.toLowerCase())) {
        candidate = `${base}${s.nisn.slice(-4)}`;
      }
      let suffix = 2;
      while (userIdByLowerUsername.has(candidate.toLowerCase())) {
        candidate = `${base}${suffix++}`;
      }

      const info = insertUserStmt.run(candidate, defaultStudentHash, s.full_name, 'siswa', '', s.parent_whatsapp || '');
      const newUid = Number(info.lastInsertRowid);
      userIdByLowerUsername.set(candidate.toLowerCase(), newUid);
      userIdsSet.add(newUid);
      linkStudentUser.run(newUid, s.id);
    }
  });
  tx();
}

export function ensureDeepLearningSeededIfEmpty(): void {
  const existing = db.prepare(`SELECT COUNT(*) as cnt FROM deep_learning_assessments`).get() as { cnt: number };
  if (existing.cnt > 0) return;

  const activeSem = db.prepare(`SELECT id, academic_year_id FROM semesters WHERE is_active = 1 LIMIT 1`).get() as
    | { id: number; academic_year_id: number }
    | undefined;
  const fallbackSem =
    activeSem ||
    (db.prepare(`SELECT id, academic_year_id FROM semesters ORDER BY id ASC LIMIT 1`).get() as
      | { id: number; academic_year_id: number }
      | undefined);
  if (!fallbackSem) return;

  // Seed demonstration Deep Learning assessments for IX-A (first rombel) across MTK/BIN/IPA to populate Radar & Dashboard quickly
  const demoClass = db.prepare(`SELECT id FROM classes WHERE name = 'IX-A' LIMIT 1`).get() as { id: number } | undefined;
  const students = (
    demoClass
      ? db.prepare(`SELECT id, class_id, full_name FROM students WHERE status = 'Aktif' AND class_id = ? ORDER BY id ASC`).all(demoClass.id)
      : db.prepare(`SELECT id, class_id, full_name FROM students WHERE status = 'Aktif' ORDER BY id ASC LIMIT 32`).all()
  ) as { id: number; class_id: number; full_name: string }[];
  const subjects = db
    .prepare(`SELECT id, teacher_id, name FROM subjects WHERE code IN ('MTK', 'BIN', 'IPA') ORDER BY id ASC`)
    .all() as {
    id: number;
    teacher_id: number | null;
    name: string;
  }[];
  if (students.length === 0 || subjects.length === 0) return;

  const clampScore = (n: number) => Math.max(60, Math.min(98, Math.round(n)));

  const insertAssessment = db.prepare(
    `INSERT OR IGNORE INTO deep_learning_assessments (
      student_id, class_id, subject_id, semester_id, academic_year_id,
      p_keimanan, p_kewargaan, p_penalaran_kritis, p_kreativitas,
      p_kolaborasi, p_kemandirian, p_kesehatan, p_komunikasi,
      pr_berkesadaran, pr_bermakna, pr_menggembirakan,
      pr_berkesadaran_note, pr_bermakna_note, pr_menggembirakan_note,
      exp_memahami, exp_mengaplikasi, exp_merefleksikan,
      exp_memahami_note, exp_mengaplikasi_note, exp_merefleksikan_note,
      profile_avg, principles_avg, experience_avg, integrated_score, predicate, integration_note, teacher_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const insertObs = db.prepare(
    `INSERT INTO deep_learning_observations (
      student_id, class_id, subject_id, semester_id, academic_year_id,
      principle_type, experience_stage, profile_dimensions_json,
      score, teacher_observation, student_reflection, assessed_at, teacher_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    subjects.forEach((subj, sIdx) => {
      students.forEach((st, idx) => {
        const gradeRow = db
          .prepare(
            `SELECT critical_avg, final_score FROM final_grades WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND academic_year_id = ?`
          )
          .get(st.id, subj.id, fallbackSem.id, fallbackSem.academic_year_id) as
          | { critical_avg: number | null; final_score: number | null }
          | undefined;

        const base = gradeRow?.final_score ? Number(gradeRow.final_score) : 82 + ((idx + sIdx) % 9) - 4;
        const critBase = gradeRow?.critical_avg ? Number(gradeRow.critical_avg) : base;

        const scores = {
          p_keimanan: clampScore(base + 3 + ((idx + 1) % 4)),
          p_kewargaan: clampScore(base + 1 + ((idx + sIdx) % 5) - 1),
          p_penalaran_kritis: clampScore(critBase),
          p_kreativitas: clampScore(base + ((idx * 2 + sIdx) % 7) - 2),
          p_kolaborasi: clampScore(base + 2 + ((idx + 3) % 4)),
          p_kemandirian: clampScore(base + ((idx + sIdx * 2) % 6) - 2),
          p_kesehatan: clampScore(base + 4 + (idx % 3)),
          p_komunikasi: clampScore(base + 1 + ((idx + 2) % 5) - 1),
          pr_berkesadaran: clampScore(base + 2 + (idx % 4)),
          pr_bermakna: clampScore(base + 1 + ((idx + sIdx) % 5)),
          pr_menggembirakan: clampScore(base + 3 + ((idx + 2) % 4)),
          exp_memahami: clampScore(base + (idx % 5) - 1),
          exp_mengaplikasi: clampScore(base + 2 + ((idx + 1) % 4)),
          exp_merefleksikan: clampScore(base + 1 + ((idx + 3) % 4) - 1),
        };

        const metrics = computeDeepLearningMetrics(scores);

        insertAssessment.run(
          st.id,
          st.class_id,
          subj.id,
          fallbackSem.id,
          fallbackSem.academic_year_id,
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
          'Murid hadir fokus, siap secara emosional, dan menjaga etika selama pembelajaran.',
          'Murid aktif mengaitkan konsep pelajaran dengan kehidupan sehari-hari di Kota Sorong.',
          'Murid antusias, berani bertanya, dan menikmati aktivitas eksplorasi kelas.',
          scores.exp_memahami,
          scores.exp_mengaplikasi,
          scores.exp_merefleksikan,
          'Mampu membangun pemahaman konsep inti dengan bahasa sendiri.',
          'Mampu menerapkan strategi pemecahan masalah pada proyek/kasus nyata.',
          'Mampu melakukan evaluasi diri dan merumuskan perbaikan belajar berikutnya.',
          metrics.profile_avg,
          metrics.principles_avg,
          metrics.experience_avg,
          metrics.integrated_score,
          metrics.predicate,
          `Integrasi Pembelajaran Mendalam pada mapel ${subj.name} berjalan konsisten dan mendukung penguatan 8 dimensi Profil Lulusan.`,
          subj.teacher_id
        );

        if (sIdx < 2 && idx < 12) {
          insertObs.run(
            st.id,
            st.class_id,
            subj.id,
            fallbackSem.id,
            fallbackSem.academic_year_id,
            'Bermakna',
            'Mengaplikasi',
            JSON.stringify(['p_penalaran_kritis', 'p_kolaborasi', 'p_kreativitas']),
            scores.exp_mengaplikasi,
            `${st.full_name} mampu menerapkan konsep ${subj.name} dalam diskusi kelompok kontekstual secara kolaboratif.`,
            'Saya memahami manfaat materi ini untuk memecahkan masalah sehari-hari bersama teman kelompok.',
            '2026-10-14',
            subj.teacher_id
          );
          insertObs.run(
            st.id,
            st.class_id,
            subj.id,
            fallbackSem.id,
            fallbackSem.academic_year_id,
            'Berkesadaran',
            'Merefleksikan',
            JSON.stringify(['p_keimanan', 'p_kemandirian', 'p_komunikasi']),
            scores.exp_merefleksikan,
            `${st.full_name} menunjukkan kesadaran belajar yang baik, santun menyampaikan pendapat, serta merefleksikan capaian pribadinya.`,
            'Saya menyadari bagian yang perlu diperkuat sebelum Asesmen Akhir Semester.',
            '2026-11-05',
            subj.teacher_id
          );
        }
      });
    });
  });

  tx();
}

export function syncOfficialSubjects(): void {
  const legacyToOfficial: Record<string, { code: string; name: string; desc: string }> = {
    'MAT-09': { code: 'MTK', name: 'Matematika', desc: 'Bilangan, Aljabar, Geometri & Statistika' },
    'BIN-09': { code: 'BIN', name: 'Bahasa Indonesia', desc: 'Literasi Teks, Argumentasi & Sastra' },
    'IPA-09': { code: 'IPA', name: 'IPA', desc: 'Ilmu Pengetahuan Alam: Fisika, Biologi & Ekosistem Terpadu' },
    'BIG-09': { code: 'BIG', name: 'Bahasa Inggris', desc: 'Reading, Listening & Functional Speaking' },
    'IPS-09': { code: 'IPS', name: 'IPS', desc: 'Ilmu Pengetahuan Sosial: Sejarah, Geografi & Ekonomi' },
    'INF-09': { code: 'TIK', name: 'TIK', desc: 'Teknologi Informasi dan Komunikasi & Literasi Digital' },
  };

  const officialSubjects: { code: string; name: string; kktp: number; desc: string }[] = [
    { code: 'AH', name: 'Agama Hindu', kktp: 75, desc: 'Pendidikan Agama Hindu dan Budi Pekerti' },
    { code: 'BIN', name: 'Bahasa Indonesia', kktp: 78, desc: 'Literasi Teks, Argumentasi & Sastra' },
    { code: 'BIG', name: 'Bahasa Inggris', kktp: 75, desc: 'Reading, Listening & Functional Speaking' },
    { code: 'IPA', name: 'IPA', kktp: 75, desc: 'Ilmu Pengetahuan Alam: Fisika, Biologi & Ekosistem Terpadu' },
    { code: 'IPS', name: 'IPS', kktp: 76, desc: 'Ilmu Pengetahuan Sosial: Sejarah, Geografi & Ekonomi' },
    { code: 'KKA', name: 'Koding', kktp: 76, desc: 'Koding dan Kecerdasan Artifisial' },
    { code: 'MTK', name: 'Matematika', kktp: 75, desc: 'Bilangan, Aljabar, Geometri & Statistika' },
    { code: 'MULOK', name: 'Mulok', kktp: 75, desc: 'Muatan Lokal Budaya dan Kearifan Papua Barat Daya' },
    { code: 'PAI', name: 'PAI', kktp: 78, desc: 'Pendidikan Agama Islam dan Budi Pekerti' },
    { code: 'PAKK', name: 'Pendidikan Agama Katolik', kktp: 78, desc: 'Pendidikan Agama Katolik dan Budi Pekerti' },
    { code: 'PAK', name: 'Pendidikan Agama Kristen', kktp: 78, desc: 'Pendidikan Agama Kristen dan Budi Pekerti' },
    { code: 'PP', name: 'Pendidikan Pancasila', kktp: 77, desc: 'Pendidikan Pancasila dan Kewarganegaraan' },
    { code: 'PJOK', name: 'PJOK', kktp: 76, desc: 'Pendidikan Jasmani, Olahraga dan Kesehatan' },
    { code: 'SEN', name: 'Seni Budaya', kktp: 76, desc: 'Seni Musik, Rupa, Tari dan Teater' },
    { code: 'TIK', name: 'TIK', kktp: 78, desc: 'Teknologi Informasi dan Komunikasi & Literasi Digital' },
  ];

  const tx = db.transaction(() => {
    // 1. Migrate legacy seeded subject codes cleanly while keeping IDs & existing grades intact
    for (const [oldCode, target] of Object.entries(legacyToOfficial)) {
      const legacyRow = db.prepare(`SELECT id FROM subjects WHERE code = ?`).get(oldCode) as { id: number } | undefined;
      const targetExists = db.prepare(`SELECT id FROM subjects WHERE code = ?`).get(target.code) as
        | { id: number }
        | undefined;
      if (legacyRow && !targetExists) {
        db.prepare(`UPDATE subjects SET code = ?, name = ?, description = ? WHERE id = ?`).run(
          target.code,
          target.name,
          target.desc,
          legacyRow.id
        );
      }
    }

    const teachers = db
      .prepare(`SELECT id FROM teachers WHERE role_title NOT LIKE '%Kepala Sekolah%' ORDER BY id ASC`)
      .all() as { id: number }[];
    const semesters = db.prepare(`SELECT id, academic_year_id FROM semesters`).all() as {
      id: number;
      academic_year_id: number;
    }[];

    // 2. Insert any missing official subject from the 15-subject list
    officialSubjects.forEach((subj, idx) => {
      const existing = db.prepare(`SELECT id FROM subjects WHERE code = ?`).get(subj.code) as
        | { id: number }
        | undefined;
      let subjectId = existing?.id;
      if (!subjectId) {
        const defaultTeacherId = teachers.length > 0 ? teachers[idx % teachers.length].id : null;
        const info = db
          .prepare(`INSERT INTO subjects (code, name, kktp, teacher_id, description) VALUES (?, ?, ?, ?, ?)`)
          .run(subj.code, subj.name, subj.kktp, defaultTeacherId, subj.desc);
        subjectId = Number(info.lastInsertRowid);
      }

      // Ensure grade weight defaults exist across semesters
      for (const sem of semesters) {
        db.prepare(
          `INSERT OR IGNORE INTO grade_weights (subject_id, academic_year_id, semester_id, w_initial, w_assignments, w_critical, w_daily, w_midterm, w_final, updated_by)
           VALUES (?, ?, ?, 5, 25, 15, 15, 15, 25, 'Kurikulum SMPN 1 Kota Sorong')`
        ).run(subjectId, sem.academic_year_id, sem.id);
      }
    });
  });

  tx();
}



