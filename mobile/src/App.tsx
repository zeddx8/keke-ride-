import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import apiClient from './api/client';
import PassengerHome from './pages/Passenger/Home';
import Login from './pages/Auth/Login';
import RiderPortal from './pages/Auth/RiderPortal';
import AdminDashboard from './pages/Admin/Dashboard';
import TripShare from './pages/TripShare';

const APP_VERSION = '1.3.1';

const compareVersions = (current: string, minimum: string): number => {
  const c = current.split('.').map((n) => parseInt(n, 10) || 0);
  const m = minimum.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(c.length, m.length); i += 1) {
    if ((c[i] ?? 0) < (m[i] ?? 0)) return -1;
    if ((c[i] ?? 0) > (m[i] ?? 0)) return 1;
  }
  return 0;
};

interface AppConfig {
  min_android_version: string;
  latest_android_version: string;
  play_store_url: string;
  maintenance_mode: boolean;
}

const AppContent = () => {
  const shareMatch = window.location.pathname.match(/^\/trip-share\/([^/]+)\/?$/);
  const [pathname, setPathname] = useState(window.location.pathname);
  const [updateConfig, setUpdateConfig] = useState<AppConfig | null>(null);
  const { user, loading } = useAuth();

  useEffect(() => {
    const handleNavigation = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handleNavigation);
    return () => window.removeEventListener('popstate', handleNavigation);
  }, []);

  useEffect(() => {
    apiClient.get<AppConfig>('/app/config')
      .then(({ data }) => {
        if (data.maintenance_mode || compareVersions(APP_VERSION, data.min_android_version || '0.0.0') < 0) {
          setUpdateConfig(data);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (user && /^\/account\/(passenger|rider)\/?$/.test(pathname)) {
      window.history.replaceState({}, '', '/');
    }
  }, [pathname, user]);

  if (updateConfig?.maintenance_mode) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-[var(--text)]">
        <div className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold">Under Maintenance</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Keke Ride is receiving a quick upgrade. Please try again in a few minutes.
          </p>
        </div>
      </div>
    );
  }

  if (updateConfig) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-[var(--text)]">
        <div className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold">Update Required</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Please update Keke Ride to version {updateConfig.latest_android_version} to continue safely.
          </p>
          <a
            href={updateConfig.play_store_url || 'https://keke-ride.online'}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex w-full items-center justify-center rounded-xl bg-emerald-700 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-800"
          >
            Update Now
          </a>
        </div>
      </div>
    );
  }

  if (shareMatch) return <TripShare token={decodeURIComponent(shareMatch[1])} />;

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--bg)]">
        <div className="animate-spin h-8 w-8 border-4 border-emerald-700 border-t-transparent rounded-full"></div>
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  // Route based on role
  if (user.role === 'rider') {
    return <RiderPortal />;
  }

  if (user.role === 'admin') {
    return <AdminDashboard />;
  }

  return <PassengerHome />;
};

function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;
