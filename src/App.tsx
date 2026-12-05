import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  GraduationCap,
  School,
  BookOpen,
  Compass,
  Grid3X3,
  Brain,
  ClipboardCheck,
  FileSpreadsheet,
  Award,
  SlidersHorizontal,
  Table2,
  FileText,
  Settings,
  LogOut,
  Menu,
  X,
  Sparkles,
  Target,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { apiFetch, logoutSession, onUnauthorized } from './utils/api';
import { TAB_THEME_MAP } from './utils/tabThemes';
import { LoginView, type LoginPortalMode } from './components/LoginView';
import { DashboardView } from './components/DashboardView';
import { MasterDataView } from './components/MasterDataView';
import { LearningObjectivesView } from './components/LearningObjectivesView';
import { AssessmentModulesView } from './components/AssessmentModulesView';
import { DeepLearningAssessmentView } from './components/DeepLearningAssessmentView';
import { GradeProcessingAndRecapView } from './components/GradeProcessingAndRecapView';
import { ReportsAndWhatsappView } from './components/ReportsAndWhatsappView';
import { SettingsView } from './components/SettingsView';
import { StudentProfileModal } from './components/StudentProfileModal';
import { StudentPortalView } from './components/StudentPortalView';
import type {
  AcademicYear,
  AuthUser,
  NavTabId,
  SchoolClass,
  SchoolSettings,
  Semester,
  Subject,
  Teacher,
  UserRole,
} from './types/melverse';

interface NavItem {
  id: NavTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['admin', 'guru', 'wali_kelas', 'kepala_sekolah'] },
  { id: 'students', label: 'Data Siswa', icon: Users, roles: ['admin', 'guru', 'wali_kelas', 'kepala_sekolah'] },
  { id: 'teachers', label: 'Data Guru', icon: GraduationCap, roles: ['admin', 'kepala_sekolah'] },
  { id: 'classes', label: 'Data Kelas', icon: School, roles: ['admin', 'wali_kelas', 'kepala_sekolah'] },
  { id: 'subjects', label: 'Mata Pelajaran', icon: BookOpen, roles: ['admin', 'guru', 'kepala_sekolah'] },
  { id: 'learning_objectives', label: 'Tujuan Pembelajaran', icon: Target, roles: ['admin', 'guru', 'wali_kelas', 'kepala_sekolah'] },
  { id: 'initial_assessments', label: 'Asesmen Awal', icon: Compass, roles: ['admin', 'guru'] },
  { id: 'assignments', label: 'Tugas 20 Pertemuan', icon: Grid3X3, roles: ['admin', 'guru', 'wali_kelas'] },
  { id: 'critical_thinking', label: 'Penalaran Kritis', icon: Brain, roles: ['admin', 'guru'] },
  { id: 'deep_learning', label: 'Profil Lulusan & PM', icon: Sparkles, roles: ['admin', 'guru', 'wali_kelas', 'kepala_sekolah'] },
  { id: 'daily_tests', label: 'Ulangan Harian', icon: ClipboardCheck, roles: ['admin', 'guru'] },
  { id: 'midterm', label: 'UTS', icon: FileSpreadsheet, roles: ['admin', 'guru'] },
  { id: 'final_exam', label: 'AAS/UAS', icon: Award, roles: ['admin', 'guru'] },
  { id: 'grade_processing', label: 'Pengolahan Nilai', icon: SlidersHorizontal, roles: ['admin', 'guru'] },
  { id: 'recapitulation', label: 'Rekapitulasi', icon: Table2, roles: ['admin', 'guru', 'wali_kelas', 'kepala_sekolah'] },
  { id: 'reports', label: 'Laporan', icon: FileText, roles: ['admin', 'guru', 'wali_kelas', 'kepala_sekolah'] },
  { id: 'settings', label: 'Pengaturan', icon: Settings, roles: ['admin', 'guru', 'wali_kelas', 'kepala_sekolah'] },
];

const ROLE_NAME: Record<UserRole, string> = {
  admin: 'Admin / Operator',
  guru: 'Guru Mata Pelajaran',
  wali_kelas: 'Wali Kelas',
  kepala_sekolah: 'Kepala Sekolah',
  siswa: 'Siswa',
};

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const IDLE_WARN_MS = 28 * 60 * 1000;

interface BootstrapData {
  academic_years: AcademicYear[];
  semesters: Semester[];
  classes: SchoolClass[];
  subjects: Subject[];
  teachers: Teacher[];
  settings: SchoolSettings;
}

function resolvePortalFromPath(pathname: string): LoginPortalMode {
  const p = pathname.toLowerCase();
  if (p.startsWith('/login/admin') || p.startsWith('/admin')) return 'admin';
  if (p.startsWith('/login/siswa') || p.startsWith('/siswa') || p.startsWith('/portal-siswa')) return 'siswa';
  return 'guru';
}

function isRestrictedStaffPath(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return (
    p.startsWith('/admin') ||
    p.startsWith('/guru') ||
    p.startsWith('/dashboard') ||
    p.startsWith('/settings') ||
    p.startsWith('/users') ||
    p.startsWith('/backup') ||
    p.startsWith('/login/admin') ||
    p.startsWith('/login/guru')
  );
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loginPortal, setLoginPortal] = useState<LoginPortalMode>(() =>
    typeof window !== 'undefined' ? resolvePortalFromPath(window.location.pathname) : 'guru'
  );
  const [authNotice, setAuthNotice] = useState<string>('');
  const [accessNotice, setAccessNotice] = useState<string>('');
  const [idleWarning, setIdleWarning] = useState(false);

  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [activeTab, setActiveTab] = useState<NavTabId>('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);

  // Global active academic context
  const [semesterId, setSemesterId] = useState<number>(1);
  const [academicYearId, setAcademicYearId] = useState<number>(1);
  const [subjectId, setSubjectId] = useState<number>(1);
  const [classId, setClassId] = useState<number | null>(null);
  const [profileStudentId, setProfileStudentId] = useState<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const loadBootstrap = async () => {
    const data = await apiFetch<BootstrapData>('/api/bootstrap');
    setBoot(data);
    const activeYear = data.academic_years.find((y) => y.is_active === 1) || data.academic_years[0];
    const activeSem = data.semesters.find((s) => s.is_active === 1) || data.semesters[0];
    if (activeYear) setAcademicYearId(activeYear.id);
    if (activeSem) setSemesterId(activeSem.id);
    if (user?.role === 'guru' && (user.subject_ids || []).length > 0) {
      if (!user.subject_ids!.includes(subjectId)) {
        setSubjectId(user.subject_ids![0]);
      }
    } else if (data.subjects.length > 0 && !data.subjects.some((s) => s.id === subjectId)) {
      setSubjectId(data.subjects[0].id);
    }
    if (user?.homeroom_class_id && user.role === 'wali_kelas' && classId === null) {
      setClassId(user.homeroom_class_id);
    }
  };

  const resetToLoggedOut = (portal: LoginPortalMode, reason?: string) => {
    setUser(null);
    setBoot(null);
    setClassId(null);
    setProfileStudentId(null);
    setActiveTab('dashboard');
    setIdleWarning(false);
    setAccessNotice('');
    setLoginPortal(portal);
    if (reason) setAuthNotice(reason);
    if (typeof window !== 'undefined') {
      const targetPath = `/login/${portal}`;
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', targetPath);
      }
    }
  };

  const handleLogout = async () => {
    const returnPortal: LoginPortalMode =
      user?.role === 'siswa' ? 'siswa' : user?.role === 'admin' ? 'admin' : 'guru';
    await logoutSession();
    resetToLoggedOut(returnPortal);
  };

  // Register global 401 handler so server-side session expiry/revocation returns user safely
  useEffect(() => {
    onUnauthorized((msg) => {
      const returnPortal: LoginPortalMode =
        user?.role === 'siswa' ? 'siswa' : user?.role === 'admin' ? 'admin' : loginPortal;
      resetToLoggedOut(returnPortal, msg || 'Sesi login Anda telah berakhir. Silakan masuk kembali.');
    });
    return () => onUnauthorized(null);
  }, [user, loginPortal]);

  // Enforce URL isolation & popstate routing for Admin / Guru / Siswa
  useEffect(() => {
    const enforceRoute = () => {
      const pathname = window.location.pathname;
      if (!user) {
        setLoginPortal(resolvePortalFromPath(pathname));
        return;
      }

      if (user.role === 'siswa') {
        if (isRestrictedStaffPath(pathname)) {
          setAccessNotice(
            'Akses ditolak: Akun siswa tidak berwenang membuka halaman Admin atau Dashboard Guru. Anda diarahkan kembali ke Portal Hasil Belajar Siswa.'
          );
        }
        if (pathname !== '/siswa') {
          window.history.replaceState(null, '', '/siswa');
        }
        return;
      }

      if (user.role !== 'admin' && pathname.toLowerCase().startsWith('/admin')) {
        setAccessNotice('Akses ditolak: Halaman /admin hanya diperuntukkan bagi Administrator resmi.');
        window.history.replaceState(null, '', '/guru');
        return;
      }

      const expectedPrefix = user.role === 'admin' ? '/admin' : '/guru';
      if (pathname === '/' || pathname.startsWith('/login') || pathname === '/siswa') {
        window.history.replaceState(null, '', expectedPrefix);
      }
    };

    enforceRoute();
    window.addEventListener('popstate', enforceRoute);
    return () => window.removeEventListener('popstate', enforceRoute);
  }, [user]);

  // Automatic logout on 30 minutes of inactivity (with 2-minute warning)
  useEffect(() => {
    if (!user) return;
    lastActivityRef.current = Date.now();
    const touchActivity = () => {
      lastActivityRef.current = Date.now();
      setIdleWarning(false);
    };
    const events: (keyof WindowEventMap)[] = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, touchActivity, { passive: true }));

    const timer = setInterval(async () => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= IDLE_TIMEOUT_MS) {
        clearInterval(timer);
        const returnPortal: LoginPortalMode =
          user.role === 'siswa' ? 'siswa' : user.role === 'admin' ? 'admin' : 'guru';
        await logoutSession();
        resetToLoggedOut(
          returnPortal,
          'Anda telah logout otomatis karena tidak ada aktivitas selama 30 menit demi keamanan data.'
        );
      } else if (idleMs >= IDLE_WARN_MS) {
        setIdleWarning(true);
      }
    }, 15000);

    return () => {
      clearInterval(timer);
      events.forEach((ev) => window.removeEventListener(ev, touchActivity));
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    if (user.role === 'siswa') {
      setBoot(null);
      setProfileStudentId(null);
      setActiveTab('dashboard');
      return;
    }
    const allowed = NAV_ITEMS.find((item) => item.id === activeTab)?.roles.includes(user.role);
    if (!allowed) {
      setActiveTab('dashboard');
    }
    loadBootstrap();
  }, [user]);

  useEffect(() => {
    if (user && user.role !== 'siswa') {
      const allowed = NAV_ITEMS.find((item) => item.id === activeTab)?.roles.includes(user.role);
      if (!allowed) {
        setActiveTab('dashboard');
      }
    }
  }, [activeTab, user]);

  if (!user) {
    return (
      <LoginView
        portalMode={loginPortal}
        notice={authNotice}
        onChangePortal={(mode) => {
          setAuthNotice('');
          setLoginPortal(mode);
          const nextPath = `/login/${mode}`;
          if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
            window.history.pushState(null, '', nextPath);
          }
        }}
        onSuccess={(u) => {
          setAuthNotice('');
          setAccessNotice('');
          if (u.role === 'siswa') {
            setBoot(null);
            setProfileStudentId(null);
            if (typeof window !== 'undefined') window.history.replaceState(null, '', '/siswa');
          } else {
            const target = u.role === 'admin' ? '/admin' : '/guru';
            if (typeof window !== 'undefined') window.history.replaceState(null, '', target);
          }
          setUser(u);
        }}
      />
    );
  }

  if (user.role === 'siswa') {
    return (
      <>
        {idleWarning && (
          <div className="fixed bottom-4 right-4 z-50 bg-amber-950 text-white px-4 py-3 rounded-xl shadow-lg text-xs flex items-center gap-3 border border-amber-400">
            <Clock className="w-4 h-4 text-amber-300 shrink-0" />
            <span>Sesi akan logout otomatis dalam 2 menit karena tidak aktif.</span>
            <button
              type="button"
              onClick={() => {
                lastActivityRef.current = Date.now();
                setIdleWarning(false);
              }}
              className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-bold"
            >
              Tetap Masuk
            </button>
          </div>
        )}
        <StudentPortalView
          user={user}
          accessNotice={accessNotice}
          onDismissNotice={() => setAccessNotice('')}
          onLogout={handleLogout}
        />
      </>
    );
  }

  if (!boot) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Memuat data akademik SMP Negeri 1 Kota Sorong...
      </div>
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const activeTheme = TAB_THEME_MAP[activeTab];
  const singleClassId = classId ?? boot.classes[0]?.id ?? 1;

  const quickTabs: { id: NavTabId; label: string }[] = [
    { id: 'dashboard', label: 'Ikhtisar' },
    { id: 'assignments', label: 'Tugas & Kehadiran' },
    { id: 'deep_learning', label: '8 Profil & PM' },
    { id: 'daily_tests', label: 'Ulangan & Ujian' },
    { id: 'recapitulation', label: 'Rekap & Rapor' },
  ].filter((qt) => visibleNav.some((v) => v.id === qt.id)) as { id: NavTabId; label: string }[];

  return (
    <div className="min-h-screen relative flex bg-[#0B1628]">
      {/* Fixed Website Background Behind Main Screen */}
      <div className="fixed inset-0 z-0 pointer-events-none no-print">
        <img
          src="/assets/aistudio/melverse-fagluk-logo_6cd2be78.png"
          alt="Latar Belakang MelVerse"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-slate-100/80 backdrop-blur-[2px]" />
      </div>

      {/* Sidebar Desktop + Mobile Drawer */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-[#17325C]/95 backdrop-blur-md text-slate-200 flex flex-col shrink-0 transition-transform duration-200 no-print border-r border-[#7C3E1D]/40 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 border-b border-white/15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/melverse-logo_37ab4274.jpg"
              alt="Logo MelVerse"
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-full bg-white p-0.5 object-cover shrink-0 border-2 border-[#D97706]"
            />
            <div className="min-w-0">
              <div className="text-xs font-extrabold tracking-tight truncate">
                <span className="text-sky-300">MEL</span>
                <span className="text-amber-300">VERSE</span> <span className="text-white">V.01</span>
              </div>
              <div className="text-[11px] text-slate-300 truncate">SMPN 1 Kota Sorong</div>
            </div>
          </div>
          <button onClick={() => setMobileOpen(false)} className="lg:hidden text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-0.5 melverse-scroll">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const theme = TAB_THEME_MAP[item.id];
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                  isActive ? 'text-white font-semibold shadow-sm' : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
                style={isActive ? { backgroundColor: theme.accentHex } : undefined}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/15 text-xs space-y-2">
          <div className="px-2.5 py-2 rounded-lg bg-white/8 space-y-0.5">
            <div className="font-semibold text-white truncate">{user.full_name}</div>
            <div className="text-[11px] text-amber-300">{ROLE_NAME[user.role]}</div>
            {user.role === 'guru' && (
              <div className="text-[10px] text-sky-200 truncate">
                Mapel:{' '}
                {boot.subjects
                  .filter((s) => (user.subject_ids || []).includes(s.id))
                  .map((s) => s.code)
                  .join(', ') || 'Belum ditetapkan'}
              </div>
            )}
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white font-semibold transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar Sistem
          </button>
          <div className="text-[10px] text-center text-sky-200/90 pt-0.5">
            Created by <span className="font-semibold text-amber-300">Melsya Lilian Nanuru</span>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 relative z-10">
        {/* Official Application Header */}
        <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700"
            >
              <Menu className="w-5 h-5" />
            </button>
            <img
              src="/assets/aistudio/melverse-logo_37ab4274.jpg"
              alt="Logo MelVerse"
              referrerPolicy="no-referrer"
              className="hidden sm:block w-10 h-10 rounded-full object-cover border border-[#D97706] shrink-0"
            />
            <div>
              <h1 className="text-sm sm:text-base font-extrabold text-[#17325C] tracking-tight">
                PENILAIAN <span className="text-[#0284C7]">MEL</span>
                <span className="text-[#D97706]">VERSE</span> V.01
              </h1>
              <p className="text-xs text-slate-600">
                SMP NEGERI 1 KOTA SORONG · Tahun Pelajaran 2026/2027 · Created by{' '}
                <span className="font-semibold text-[#7C3E1D]">Melsya Lilian Nanuru</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden xl:flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {quickTabs.map((qt) => {
                const tTheme = TAB_THEME_MAP[qt.id];
                const active = activeTab === qt.id;
                return (
                  <button
                    key={qt.id}
                    onClick={() => setActiveTab(qt.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      active ? 'text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    style={active ? { backgroundColor: tTheme.accentHex } : undefined}
                  >
                    {qt.label}
                  </button>
                );
              })}
            </div>

            <select
              value={semesterId}
              onChange={(e) => setSemesterId(Number(e.target.value))}
              className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              {boot.semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  Semester {s.name}
                </option>
              ))}
            </select>
          </div>
        </header>

        {/* Active Module Color Ribbon */}
        <div
          className="h-1 w-full no-print transition-colors duration-200"
          style={{ backgroundColor: activeTheme.accentHex }}
        />

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-4">
          {accessNotice && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 text-xs text-red-800 flex items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
                <span className="font-semibold">{accessNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setAccessNotice('')}
                className="text-red-700 hover:underline font-semibold"
              >
                Tutup
              </button>
            </div>
          )}

          {idleWarning && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-2.5 text-xs text-amber-950 flex items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Sesi Anda akan logout otomatis dalam 2 menit karena tidak ada aktivitas.</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  lastActivityRef.current = Date.now();
                  setIdleWarning(false);
                }}
                className="px-3 py-1 rounded bg-amber-600 text-white font-semibold"
              >
                Tetap Masuk
              </button>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              user={user}
              semesterId={semesterId}
              academicYearId={academicYearId}
              subjectId={subjectId}
              classId={classId}
              subjects={boot.subjects}
              classes={boot.classes}
              onSelectSubject={setSubjectId}
              onSelectClass={setClassId}
              onOpenProfile={(sid) => setProfileStudentId(sid)}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {(activeTab === 'students' ||
            activeTab === 'teachers' ||
            activeTab === 'classes' ||
            activeTab === 'subjects') && (
            <MasterDataView
              mode={activeTab}
              user={user}
              classes={boot.classes}
              teachers={boot.teachers}
              subjects={boot.subjects}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onRefreshBootstrap={loadBootstrap}
              onOpenProfile={(sid) => setProfileStudentId(sid)}
            />
          )}

          {activeTab === 'learning_objectives' && (
            <LearningObjectivesView
              user={user}
              classes={boot.classes}
              subjects={boot.subjects}
              semesters={boot.semesters}
              settings={boot.settings}
              subjectId={subjectId}
              classId={singleClassId}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onSelectSubject={setSubjectId}
              onSelectClass={(cid) => setClassId(cid)}
            />
          )}

          {(activeTab === 'initial_assessments' ||
            activeTab === 'assignments' ||
            activeTab === 'critical_thinking' ||
            activeTab === 'daily_tests' ||
            activeTab === 'midterm' ||
            activeTab === 'final_exam') && (
            <AssessmentModulesView
              mode={activeTab}
              user={user}
              classes={boot.classes}
              subjects={boot.subjects}
              subjectId={subjectId}
              classId={singleClassId}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onSelectSubject={setSubjectId}
              onSelectClass={(cid) => setClassId(cid)}
            />
          )}

          {activeTab === 'deep_learning' && (
            <DeepLearningAssessmentView
              user={user}
              classes={boot.classes}
              subjects={boot.subjects}
              semesters={boot.semesters}
              settings={boot.settings}
              subjectId={subjectId}
              classId={classId}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onSelectSubject={setSubjectId}
              onSelectClass={setClassId}
              onOpenProfile={(sid) => setProfileStudentId(sid)}
            />
          )}

          {(activeTab === 'grade_processing' || activeTab === 'recapitulation') && (
            <GradeProcessingAndRecapView
              mode={activeTab}
              user={user}
              classes={boot.classes}
              subjects={boot.subjects}
              semesters={boot.semesters}
              settings={boot.settings}
              subjectId={subjectId}
              classId={classId}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onSelectSubject={setSubjectId}
              onSelectClass={setClassId}
              onOpenProfile={(sid) => setProfileStudentId(sid)}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsAndWhatsappView
              user={user}
              classes={boot.classes}
              subjects={boot.subjects}
              semesters={boot.semesters}
              settings={boot.settings}
              subjectId={subjectId}
              classId={classId}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onSelectSubject={setSubjectId}
              onSelectClass={setClassId}
              onOpenProfile={(sid) => setProfileStudentId(sid)}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              user={user}
              settings={boot.settings}
              academicYears={boot.academic_years}
              semesters={boot.semesters}
              subjects={boot.subjects}
              semesterId={semesterId}
              academicYearId={academicYearId}
              onRefreshBootstrap={loadBootstrap}
            />
          )}
        </main>
      </div>

      {/* Student Academic Profile Modal */}
      {profileStudentId !== null && (
        <StudentProfileModal
          user={user}
          studentId={profileStudentId}
          subjectId={subjectId}
          semesterId={semesterId}
          academicYearId={academicYearId}
          onClose={() => setProfileStudentId(null)}
        />
      )}
    </div>
  );
}
