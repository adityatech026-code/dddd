import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthPage } from './components/AuthPage';
import { Dashboard } from './components/Dashboard';
import { CanvasWorkspace } from './components/CanvasWorkspace';
import { apiFetch } from './lib/api';

function getRouteFromPath(pathname: string) {
  const nbMatch = pathname.match(/^\/notebook\/([^/]+)/);
  if (nbMatch) return { view: 'notebook' as const, id: nbMatch[1] };
  const invMatch = pathname.match(/^\/invite\/([^/]+)/);
  if (invMatch) return { view: 'invite' as const, code: invMatch[1] };
  return { view: 'dashboard' as const };
}

function AppContent() {
  const { user, loading } = useAuth();
  const [route, setRoute] = useState(() => getRouteFromPath(window.location.pathname));
  const [invitePreview, setInvitePreview] = useState<any>(null);
  const [inviteError, setInviteError] = useState('');

  useEffect(() => {
    const onPop = () => setRoute(getRouteFromPath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (path: string) => {
    window.history.pushState({}, '', path);
    setRoute(getRouteFromPath(path));
  };

  // Fetch invite preview if on /invite/<code>
  useEffect(() => {
    if (route.view === 'invite' && route.code) {
      apiFetch<{ invitation: any }>(`/api/invites/${route.code}`)
        .then((res) => setInvitePreview(res.invitation))
        .catch((err) => setInviteError(err.message || 'Invalid invitation link'));
    }
  }, [route]);

  // Auto-accept invite once authenticated
  useEffect(() => {
    if (user && route.view === 'invite' && route.code) {
      apiFetch<{ notebookId: string }>(`/api/invites/${route.code}/accept`, {
        method: 'POST',
      })
        .then((res) => {
          navigate(`/notebook/${res.notebookId}`);
        })
        .catch((err) => {
          setInviteError(err.message || 'Could not accept invitation');
        });
    }
  }, [user, route]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-stone-400">
          <div className="w-11 h-11 rounded-2xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 flex items-center justify-center animate-pulse">
            <BookOpen className="w-5 h-5" />
          </div>
          <span className="text-xs font-medium">Opening TogetherSpace...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage invitePreview={invitePreview} />;
  }

  if (route.view === 'invite' && inviteError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <p className="font-display text-lg font-semibold mb-2">{inviteError}</p>
        <button
          onClick={() => navigate('/')}
          className="px-4 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-medium"
        >
          Go to Dashboard
        </button>
      </div>
    );
  }

  if (route.view === 'notebook' && route.id) {
    return (
      <CanvasWorkspace
        notebookId={route.id}
        onBack={() => navigate('/')}
      />
    );
  }

  return <Dashboard onOpenNotebook={(id) => navigate(`/notebook/${id}`)} />;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ThemeProvider>
  );
}
