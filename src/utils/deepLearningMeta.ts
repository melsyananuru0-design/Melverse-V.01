import type {
  DeepLearningPrinciple,
  GraduateProfileKey,
  LearningExperienceStage,
} from '../types/melverse';

export interface GraduateProfileMeta {
  key: GraduateProfileKey;
  shortLabel: string;
  label: string;
  description: string;
  linkedPrinciples: DeepLearningPrinciple[];
  linkedExperiences: LearningExperienceStage[];
  color: string;
}

export const GRADUATE_PROFILE_DIMENSIONS: GraduateProfileMeta[] = [
  {
    key: 'p_keimanan',
    shortLabel: 'Iman & Akhlak',
    label: 'Beriman, Bertakwa & Berakhlak Mulia',
    description: 'Menghayati nilai ketuhanan, kejujuran, empati, dan etika dalam setiap aktivitas belajar.',
    linkedPrinciples: ['Berkesadaran'],
    linkedExperiences: ['Memahami', 'Merefleksikan'],
    color: '#17325C',
  },
  {
    key: 'p_kewargaan',
    shortLabel: 'Kewargaan',
    label: 'Kewargaan',
    description: 'Menghargai keberagaman budaya Papua dan Indonesia, berjiwa sosial, serta peduli lingkungan.',
    linkedPrinciples: ['Bermakna'],
    linkedExperiences: ['Mengaplikasi'],
    color: '#B91C1C',
  },
  {
    key: 'p_penalaran_kritis',
    shortLabel: 'Penalaran Kritis',
    label: 'Penalaran Kritis',
    description: 'Menganalisis masalah secara objektif, logis, dan mengambil kesimpulan berbasis bukti.',
    linkedPrinciples: ['Bermakna', 'Berkesadaran'],
    linkedExperiences: ['Memahami', 'Merefleksikan'],
    color: '#0284C7',
  },
  {
    key: 'p_kreativitas',
    shortLabel: 'Kreativitas',
    label: 'Kreativitas',
    description: 'Menghasilkan gagasan baru, solusi alternatif, dan karya kontekstual yang orisinal.',
    linkedPrinciples: ['Menggembirakan', 'Bermakna'],
    linkedExperiences: ['Mengaplikasi'],
    color: '#D97706',
  },
  {
    key: 'p_kolaborasi',
    shortLabel: 'Kolaborasi',
    label: 'Kolaborasi',
    description: 'Bekerja sama secara aktif, saling menghormati, dan berbagi peran dalam tim belajar.',
    linkedPrinciples: ['Menggembirakan'],
    linkedExperiences: ['Mengaplikasi'],
    color: '#0284C7',
  },
  {
    key: 'p_kemandirian',
    shortLabel: 'Kemandirian',
    label: 'Kemandirian',
    description: 'Mengatur waktu, berinisiatif, tangguh, dan bertanggung jawab atas capaian belajar sendiri.',
    linkedPrinciples: ['Berkesadaran'],
    linkedExperiences: ['Memahami', 'Merefleksikan'],
    color: '#7C3E1D',
  },
  {
    key: 'p_kesehatan',
    shortLabel: 'Kesehatan',
    label: 'Kesehatan',
    description: 'Menjaga keseimbangan fisik, ketahanan mental, emosi positif, dan kebiasaan hidup sehat.',
    linkedPrinciples: ['Berkesadaran', 'Menggembirakan'],
    linkedExperiences: ['Merefleksikan'],
    color: '#17325C',
  },
  {
    key: 'p_komunikasi',
    shortLabel: 'Komunikasi',
    label: 'Komunikasi',
    description: 'Menyampaikan ide, argumen, dan umpan balik secara jelas, santun, dan efektif.',
    linkedPrinciples: ['Bermakna', 'Menggembirakan'],
    linkedExperiences: ['Memahami', 'Mengaplikasi'],
    color: '#D97706',
  },
];

export const DEEP_LEARNING_PRINCIPLES: {
  key: 'pr_berkesadaran' | 'pr_bermakna' | 'pr_menggembirakan';
  noteKey: 'pr_berkesadaran_note' | 'pr_bermakna_note' | 'pr_menggembirakan_note';
  label: DeepLearningPrinciple;
  subtitle: string;
  color: string;
}[] = [
  {
    key: 'pr_berkesadaran',
    noteKey: 'pr_berkesadaran_note',
    label: 'Berkesadaran',
    subtitle: 'Fokus, kesiapan mental, kesadaran tujuan belajar & regulasi diri murid',
    color: '#17325C',
  },
  {
    key: 'pr_bermakna',
    noteKey: 'pr_bermakna_note',
    label: 'Bermakna',
    subtitle: 'Keterkaitan konsep pelajaran dengan kehidupan nyata & konteks lokal',
    color: '#0284C7',
  },
  {
    key: 'pr_menggembirakan',
    noteKey: 'pr_menggembirakan_note',
    label: 'Menggembirakan',
    subtitle: 'Antusiasme, rasa ingin tahu, interaksi positif & kegembiraan belajar',
    color: '#D97706',
  },
];

export const LEARNING_EXPERIENCES: {
  key: 'exp_memahami' | 'exp_mengaplikasi' | 'exp_merefleksikan';
  noteKey: 'exp_memahami_note' | 'exp_mengaplikasi_note' | 'exp_merefleksikan_note';
  label: LearningExperienceStage;
  subtitle: string;
  color: string;
}[] = [
  {
    key: 'exp_memahami',
    noteKey: 'exp_memahami_note',
    label: 'Memahami',
    subtitle: 'Mengonstruksi pengetahuan esensial, konsep dasar, dan keterhubungan ide',
    color: '#0284C7',
  },
  {
    key: 'exp_mengaplikasi',
    noteKey: 'exp_mengaplikasi_note',
    label: 'Mengaplikasi',
    subtitle: 'Menerapkan pemahaman pada proyek, diskusi kasus, dan pemecahan masalah nyata',
    color: '#7C3E1D',
  },
  {
    key: 'exp_merefleksikan',
    noteKey: 'exp_merefleksikan_note',
    label: 'Merefleksikan',
    subtitle: 'Mengevaluasi strategi belajar, memaknai proses, dan merancang perbaikan diri',
    color: '#B91C1C',
  },
];
