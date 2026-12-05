import React, { useState } from 'react';
import { Lock, ShieldCheck, Eye, EyeOff, GraduationCap, Users, Shield, AlertCircle } from 'lucide-react';
import { apiFetch, setAuthToken } from '../utils/api';
import type { AuthUser } from '../types/melverse';

export type LoginPortalMode = 'guru' | 'siswa' | 'admin';

export function LoginView({
  portalMode,
  onChangePortal,
  notice,
  onSuccess,
}: {
  portalMode: LoginPortalMode;
  onChangePortal: (mode: LoginPortalMode) => void;
  notice?: string;
  onSuccess: (user: AuthUser) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [imgError, setImgError] = useState(false);

  const switchPortal = (mode: LoginPortalMode) => {
    setError('');
    setUsername('');
    setPassword('');
    onChangePortal(mode);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password, portal: portalMode }),
      });
      if (res.user.role === 'siswa' && portalMode !== 'siswa') {
        setError('Akses ditolak: Akun siswa hanya diperbolehkan masuk melalui Login Siswa.');
        return;
      }
      if (portalMode === 'siswa' && res.user.role !== 'siswa') {
        setError('Username/NISN atau kata sandi siswa tidak valid.');
        return;
      }
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const isStudentPortal = portalMode === 'siswa';

  return (
    <div className="min-h-screen relative flex flex-col lg:flex-row bg-[#0B1628]">
      {/* Full-Screen Website Background */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <img
          src="/assets/aistudio/melverse-fagluk-logo_6cd2be78.png"
          alt="Latar Belakang MelVerse Fagluk Studio"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#0B1628]/80 via-[#17325C]/65 to-[#0B1628]/85" />
      </div>

      {/* Left MelVerse Logo & Institutional Showcase Panel */}
      <div className="lg:w-7/12 text-white p-8 lg:p-14 flex flex-col justify-between relative z-10 overflow-hidden">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 18% 22%, #0284C7 0%, transparent 48%), radial-gradient(circle at 82% 78%, #D97706 0%, transparent 46%)',
          }}
        />
        <div className="relative z-10 flex items-center gap-4">
          <div className="w-16 h-16 rounded-full bg-white p-1 shrink-0 flex items-center justify-center shadow-md border-2 border-[#D97706]">
            {!imgError ? (
              <img
                src="/assets/aistudio/melverse-logo_37ab4274.jpg"
                alt="Logo MelVerse"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover rounded-full"
              />
            ) : (
              <ShieldCheck className="w-8 h-8 text-[#17325C]" />
            )}
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wider text-sky-300 uppercase">
              Ligin Tiwi Fagluk Studio · Dinas Pendidikan Kota Sorong
            </p>
            <h1 className="text-xl font-bold tracking-tight text-white">SMP NEGERI 1 KOTA SORONG</h1>
          </div>
        </div>

        <div className="relative z-10 my-10 flex flex-col md:flex-row items-center gap-8">
          <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-full bg-white/95 p-2 shadow-xl border-4 border-[#D97706] shrink-0 flex items-center justify-center">
            {!imgError ? (
              <img
                src="/assets/aistudio/melverse-logo_37ab4274.jpg"
                alt="Logo Resmi MelVerse"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover rounded-full"
              />
            ) : (
              <ShieldCheck className="w-16 h-16 text-[#17325C]" />
            )}
          </div>

          <div className="max-w-lg">
            <p className="text-xs font-semibold text-amber-300 mb-2">
              Tahun Pelajaran 2026/2027 · Asesmen Akhir Semester 2026
            </p>
            <h2 className="text-3xl lg:text-4xl font-extrabold tracking-tight leading-tight text-white">
              PENILAIAN <span className="text-sky-300">MEL</span>
              <span className="text-amber-300">VERSE</span> V.01
            </h2>
            <p className="text-slate-200 text-sm sm:text-base mt-3 leading-relaxed">
              “Mengukur Proses, Menghargai Perkembangan, Mewujudkan Prestasi.”
            </p>
            <div className="grid grid-cols-2 gap-3 mt-6 pt-5 border-t border-white/15 text-xs">
              <div>
                <span className="font-semibold text-sky-300">Belajar Bersama & Aktif</span>
                <p className="text-slate-300 mt-0.5">Monitoring tugas 20 pertemuan & penalaran kritis.</p>
              </div>
              <div>
                <span className="font-semibold text-amber-300">Berbagi Ilmu & Berprestasi</span>
                <p className="text-slate-300 mt-0.5">Portal hasil belajar siswa terpusat & aman.</p>
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300 pt-4 border-t border-white/15">
          <span>NPSN 60400342 · Kota Sorong, Papua Barat Daya</span>
          <span className="font-semibold text-amber-300">Created by Melsya Lilian Nanuru</span>
        </div>
      </div>

      {/* Right Authentication Card */}
      <div className="lg:w-5/12 relative z-10 flex items-center justify-center p-6 sm:p-10 bg-white/95 backdrop-blur-md">
        <div className="w-full max-w-md">
          {/* Role Login Switcher: Strictly omitted on Login Siswa (/login/siswa) so zero Admin/Guru links or hints appear */}
          {!isStudentPortal && (
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
              <button
                type="button"
                onClick={() => switchPortal('guru')}
                className={`py-2 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  portalMode === 'guru' ? 'bg-[#17325C] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                Login Guru
              </button>
              <button
                type="button"
                onClick={() => switchPortal('siswa')}
                className="py-2 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors"
              >
                <Users className="w-3.5 h-3.5" />
                Login Siswa
              </button>
              <button
                type="button"
                onClick={() => switchPortal('admin')}
                className={`py-2 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  portalMode === 'admin' ? 'bg-[#D97706] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Login Admin
              </button>
            </div>
          )}

          <div>
            <p className="text-xs font-semibold text-[#0284C7] mb-1">
              {portalMode === 'admin' && 'Jalur Masuk Administrator Resmi'}
              {portalMode === 'guru' && 'Jalur Masuk Guru & Wali Kelas Terdaftar'}
              {portalMode === 'siswa' && 'PORTAL HASIL BELAJAR SISWA'}
            </p>
            <h2 className="text-2xl font-bold text-[#17325C]">
              {portalMode === 'siswa'
                ? 'Login Siswa'
                : portalMode === 'guru'
                ? 'Login Guru'
                : 'Login Admin'}
            </h2>
            <p className="text-xs text-slate-600 mt-1.5">
              {portalMode === 'admin' &&
                'Khusus administrator berwenang untuk pengelolaan sistem, pengguna, dan pencadangan data.'}
              {portalMode === 'guru' &&
                'Masuk menggunakan Username atau NIP serta kata sandi pendidik Anda.'}
              {portalMode === 'siswa' &&
                'Masukkan Username atau NISN serta kata sandi akun siswa Anda untuk melihat hasil belajar.'}
            </p>

            {notice && (
              <div className="mt-4 px-3 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            <form onSubmit={handleLogin} className="mt-5 space-y-4" autoComplete="off">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {portalMode === 'guru'
                    ? 'Username / NIP Guru'
                    : portalMode === 'siswa'
                    ? 'Username / NISN Siswa'
                    : 'Username Admin'}
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={
                    portalMode === 'guru'
                      ? 'Masukkan NIP atau username guru'
                      : portalMode === 'siswa'
                      ? 'Masukkan username atau NISN'
                      : 'Masukkan username admin'
                  }
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Kata Sandi</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan kata sandi"
                    className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label="Tampilkan atau sembunyikan kata sandi"
                    className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#17325C] hover:bg-[#1E427A] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                {loading
                  ? 'Memverifikasi...'
                  : portalMode === 'siswa'
                  ? 'Masuk Portal Siswa'
                  : 'Masuk Aplikasi'}
              </button>
            </form>

            <div className="mt-6 pt-4 border-t border-slate-100 text-center text-xs text-slate-500">
              Created by <span className="font-semibold text-[#7C3E1D]">Melsya Lilian Nanuru</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
