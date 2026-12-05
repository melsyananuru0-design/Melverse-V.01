export type SampleRow = Record<string, string | number>;

export const SAMPLE_EXAMPLES = {
  dashboard_grades: [
    {
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Asesmen Awal': 78,
      UTS: 84,
      'AAS/UAS': 88,
    },
    {
      NISN: '0115009902',
      'Nama Siswa': 'Melani Putri Klasibin',
      Kelas: 'IX-A',
      'Asesmen Awal': 82,
      UTS: 87,
      'AAS/UAS': 91,
    },
  ] as SampleRow[],

  students: [
    {
      NISN: '0115009901',
      NIPD: '2026001',
      'Nama Lengkap': 'Andika Pratama Rumadas',
      'Jenis Kelamin (L/P)': 'L',
      Kelas: 'IX-A',
      'Tempat Lahir': 'Sorong',
      'Tanggal Lahir': '2012-05-14',
      Agama: 'Kristen Protestan',
      'Nama Wali Murid': 'Bpk. Yohanes Rumadas',
      'No WhatsApp Wali': '6281248009901',
    },
    {
      NISN: '0115009902',
      NIPD: '2026002',
      'Nama Lengkap': 'Siti Aisyah Patiran',
      'Jenis Kelamin (L/P)': 'P',
      Kelas: 'VIII-B',
      'Tempat Lahir': 'Sorong',
      'Tanggal Lahir': '2013-08-22',
      Agama: 'Islam',
      'Nama Wali Murid': 'Ibu Nurhayati Patiran',
      'No WhatsApp Wali': '6281344009902',
    },
  ] as SampleRow[],

  teachers: [
    {
      'NIP / NIK': '198712082022212016',
      'Nama Lengkap & Gelar': 'Melsya Lilian Nanuru, S.Kom.',
      'L/P': 'P',
      'Tempat Lahir': 'Sorong',
      'Tanggal Lahir': '1987-12-08',
      NIK: '9271014812870001',
      'Status Kepegawaian': 'PPPK',
      Jabatan: 'Guru Mata Pelajaran',
      'Kode Mapel Diampu': 'TIK, KKA',
      Telepon: '081248001234',
      Email: 'melsya.nanuru@smpn1sorong.sch.id',
    },
  ] as SampleRow[],

  classes: [
    {
      'Nama Kelas': 'IX-A',
      'Tingkat (VII/VIII/IX)': 'IX',
      Kapasitas: 36,
      'NIP Wali Kelas': '198712082022212016',
    },
    {
      'Nama Kelas': 'VIII-B',
      'Tingkat (VII/VIII/IX)': 'VIII',
      Kapasitas: 34,
      'NIP Wali Kelas': '198906042024211024',
    },
  ] as SampleRow[],

  subjects: [
    {
      'Kode Mapel': 'TIK',
      'Nama Mata Pelajaran': 'Informatika / TIK',
      KKTP: 75,
      'NIP Guru Pengampu': '198712082022212016',
      'Ruang Lingkup': 'Literasi Digital, Berpikir Komputasional, Jaringan & Analisis Data',
    },
    {
      'Kode Mapel': 'KKA',
      'Nama Mata Pelajaran': 'Koding dan Kecerdasan Artifisial',
      KKTP: 75,
      'NIP Guru Pengampu': '198712082022212016',
      'Ruang Lingkup': 'Algoritma Pemrograman, Logika Blok, Etika & Penerapan AI',
    },
  ] as SampleRow[],

  learning_objectives: [
    {
      'Pertemuan Ke': 1,
      'Kode Pertemuan': 'P01',
      Tanggal: '2026-07-20',
      'Materi Pokok / Topik': 'Pengantar Berpikir Komputasional',
      'Tujuan Pembelajaran': 'Peserta didik mampu menguraikan persoalan sehari-hari dengan dekomposisi dan pengenalan pola.',
      'Metode / Aktivitas': 'Diskusi Kelompok & Studi Kasus',
    },
    {
      'Pertemuan Ke': 2,
      'Kode Pertemuan': 'P02',
      Tanggal: '2026-07-27',
      'Materi Pokok / Topik': 'Algoritma & Flowchart Sederhana',
      'Tujuan Pembelajaran': 'Peserta didik mampu menyusun langkah algoritma terstruktur dalam bentuk diagram alir.',
      'Metode / Aktivitas': 'Praktik Lab & Presentasi',
    },
  ] as SampleRow[],

  initial_assessments: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Nilai Asesmen Awal': 78,
      Tanggal: '2026-07-20',
      Catatan: 'Sudah memahami konsep dasar, perlu pengayaan pemecahan masalah.',
    },
    {
      No: 2,
      NISN: '0115009902',
      'Nama Siswa': 'Melani Putri Klasibin',
      Kelas: 'IX-A',
      'Nilai Asesmen Awal': 65,
      Tanggal: '2026-07-20',
      Catatan: 'Perlu pendampingan awal pada literasi numerasi & langkah kerja.',
    },
  ] as SampleRow[],

  assignments_scores: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      P01: 85,
      P02: 88,
      P03: 90,
      P04: '',
      P05: 86,
    },
    {
      No: 2,
      NISN: '0115009902',
      'Nama Siswa': 'Melani Putri Klasibin',
      Kelas: 'IX-A',
      P01: 80,
      P02: 84,
      P03: '',
      P04: 87,
      P05: 89,
    },
  ] as SampleRow[],

  assignments_attendance: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      P01: 'H',
      P02: 'H',
      P03: 'I',
      P04: 'H',
      P05: 'H',
    },
    {
      No: 2,
      NISN: '0115009902',
      'Nama Siswa': 'Melani Putri Klasibin',
      Kelas: 'IX-A',
      P01: 'H',
      P02: 'S',
      P03: 'H',
      P04: 'H',
      P05: 'H',
    },
  ] as SampleRow[],

  critical_thinking: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Judul Aktivitas': 'Analisis Masalah Kontekstual',
      'Pertanyaan Guru': 'Mengapa solusi alternatif A lebih efisien dibanding cara konvensional?',
      'Jawaban Siswa': 'Karena memangkas langkah berulang dan menurunkan risiko kesalahan data.',
      'Ketepatan (0-100)': 88,
      'Analisis (0-100)': 86,
      'Alasan (0-100)': 85,
      'Pendapat (0-100)': 84,
      'Simpulan (0-100)': 87,
      Tanggal: '2026-08-15',
    },
  ] as SampleRow[],

  deep_learning: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Beriman & Akhlak Mulia': 88,
      Kewargaan: 85,
      'Penalaran Kritis': 86,
      Kreativitas: 87,
      Kolaborasi: 90,
      Kemandirian: 84,
      Kesehatan: 85,
      Komunikasi: 88,
      'Prinsip: Berkesadaran': 86,
      'Prinsip: Bermakna': 88,
      'Prinsip: Menggembirakan': 90,
      'Pengalaman: Memahami': 85,
      'Pengalaman: Mengaplikasi': 88,
      'Pengalaman: Merefleksikan': 86,
      'Catatan Integrasi': 'Aktif merefleksikan manfaat pembelajaran dan kolaboratif dalam proyek.',
    },
  ] as SampleRow[],

  daily_tests: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'UH 1': 84,
      'UH 2': 86,
      'UH 3': 88,
      'UH 4': '',
      'UH 5': 90,
    },
    {
      No: 2,
      NISN: '0115009902',
      'Nama Siswa': 'Melani Putri Klasibin',
      Kelas: 'IX-A',
      'UH 1': 79,
      'UH 2': 82,
      'UH 3': 85,
      'UH 4': 84,
      'UH 5': '',
    },
  ] as SampleRow[],

  midterm: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Nilai UTS': 85,
      Tanggal: '2026-10-05',
      Catatan: 'Tuntas KKTP, penguasaan materi Bab 1–3 baik.',
    },
  ] as SampleRow[],

  final_exam: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Nilai AAS/UAS': 89,
      Tanggal: '2026-12-07',
      Catatan: 'Capaian Asesmen Akhir Semester sangat baik.',
    },
  ] as SampleRow[],

  grade_weights: [
    {
      'Kode Mapel': 'TIK',
      'Mata Pelajaran': 'TIK',
      'Asesmen Awal (%)': 5,
      'Tugas 20 Pertemuan (%)': 25,
      'Penalaran Kritis (%)': 15,
      'Ulangan Harian (%)': 15,
      'UTS (%)': 15,
      'AAS/UAS (%)': 25,
      'Alasan Perubahan': 'Standar bobot Kurikulum 2026/2027 (Total = 100%)',
    },
  ] as SampleRow[],

  recapitulation: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Asesmen Awal': 78,
      UTS: 85,
      'AAS/UAS': 89,
      'Catatan Guru': 'Konsisten menyelesaikan tugas tepat waktu dan aktif berdiskusi.',
    },
  ] as SampleRow[],

  reports_contacts: [
    {
      No: 1,
      NISN: '0115009901',
      'Nama Siswa': 'Andika Pratama Rumadas',
      Kelas: 'IX-A',
      'Nama Wali Murid': 'Bpk. Yohanes Rumadas',
      'No WhatsApp Wali': '6281248009901',
      'Asesmen Awal': 78,
      UTS: 85,
      'AAS/UAS': 89,
    },
  ] as SampleRow[],
};
