import type { NavTabId } from '../types/melverse';

export interface TabTheme {
  id: string;
  label: string;
  accentHex: string;
  bgSoft: string;
  bgSolid: string;
  textAccent: string;
  borderAccent: string;
  ringClass: string;
}

// 5 distinct colors extracted directly from the MelVerse Logo:
// 1. Denim Navy (#17325C) - Banner & Graduation Cap
// 2. Mel Cyan (#0284C7) - "Mel" Cyan & Digital WiFi Screen
// 3. Verse Gold (#D97706) - "Verse" Gold & Studio Ribbon
// 4. Carved Wood (#7C3E1D) - Traditional Papuan Carved Wood Ring
// 5. Studio Crimson (#B91C1C) - "STUDIO" Badge & Heart Accent
export const FIVE_COLOR_PALETTE: Record<'navy' | 'cyan' | 'gold' | 'wood' | 'crimson', TabTheme> = {
  navy: {
    id: 'navy',
    label: 'MelVerse Navy',
    accentHex: '#17325C',
    bgSoft: 'bg-[#17325C]/10',
    bgSolid: 'bg-[#17325C] text-white',
    textAccent: 'text-[#17325C]',
    borderAccent: 'border-[#17325C]/30',
    ringClass: 'focus:ring-[#17325C]/25',
  },
  cyan: {
    id: 'cyan',
    label: 'Mel Cyan',
    accentHex: '#0284C7',
    bgSoft: 'bg-sky-50',
    bgSolid: 'bg-sky-600 text-white',
    textAccent: 'text-sky-700',
    borderAccent: 'border-sky-300',
    ringClass: 'focus:ring-sky-500/25',
  },
  gold: {
    id: 'gold',
    label: 'Verse Gold',
    accentHex: '#D97706',
    bgSoft: 'bg-amber-50',
    bgSolid: 'bg-amber-600 text-white',
    textAccent: 'text-amber-700',
    borderAccent: 'border-amber-300',
    ringClass: 'focus:ring-amber-500/25',
  },
  wood: {
    id: 'wood',
    label: 'Carved Wood',
    accentHex: '#7C3E1D',
    bgSoft: 'bg-orange-50',
    bgSolid: 'bg-[#7C3E1D] text-white',
    textAccent: 'text-[#7C3E1D]',
    borderAccent: 'border-orange-300',
    ringClass: 'focus:ring-orange-700/25',
  },
  crimson: {
    id: 'crimson',
    label: 'Studio Crimson',
    accentHex: '#B91C1C',
    bgSoft: 'bg-red-50',
    bgSolid: 'bg-red-700 text-white',
    textAccent: 'text-red-700',
    borderAccent: 'border-red-300',
    ringClass: 'focus:ring-red-600/25',
  },
};

export const TAB_THEME_MAP: Record<NavTabId, TabTheme> = {
  dashboard: FIVE_COLOR_PALETTE.navy,
  students: FIVE_COLOR_PALETTE.cyan,
  teachers: FIVE_COLOR_PALETTE.wood,
  classes: FIVE_COLOR_PALETTE.gold,
  subjects: FIVE_COLOR_PALETTE.crimson,
  learning_objectives: FIVE_COLOR_PALETTE.cyan,
  initial_assessments: FIVE_COLOR_PALETTE.cyan,
  assignments: FIVE_COLOR_PALETTE.navy,
  critical_thinking: FIVE_COLOR_PALETTE.gold,
  deep_learning: FIVE_COLOR_PALETTE.cyan,
  daily_tests: FIVE_COLOR_PALETTE.wood,
  midterm: FIVE_COLOR_PALETTE.crimson,
  final_exam: FIVE_COLOR_PALETTE.cyan,
  grade_processing: FIVE_COLOR_PALETTE.gold,
  recapitulation: FIVE_COLOR_PALETTE.navy,
  reports: FIVE_COLOR_PALETTE.wood,
  settings: FIVE_COLOR_PALETTE.crimson,
};
