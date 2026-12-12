import React, { useEffect, useState, useCallback } from 'react';
import {
  BookOpen,
  Plus,
  Users,
  Clock,
  Sun,
  Moon,
  LogOut,
  UserPlus,
  Copy,
  Check,
  Trash2,
  Pencil,
  KeyRound,
  Mail,
  Link2,
  X,
  Sparkles,
} from 'lucide-react';
import {
  Notebook,
  NOTEBOOK_COVER_COLORS,
  PaperStyle,
  ReceivedInvitation,
} from '../types';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { apiFetch, getWsUrl } from '../lib/api';
import { Avatar } from './Avatar';

interface DashboardProps {
  onOpenNotebook: (notebookId: string) => void;
}

function formatRelativeDate(iso?: string | null) {
  if (!iso) return 'Never';
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatShortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getGreeting() {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 18) return 'Good afternoon';
  return 'Good evening';
}

export function Dashboard({ onOpenNotebook }: DashboardProps) {
  const { user, logout, updateProfile } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [myNotebooks, setMyNotebooks] = useState<Notebook[]>([]);
  const [sharedWithMe, setSharedWithMe] = useState<Notebook[]>([]);
  const [recentlyOpened, setRecentlyOpened] = useState<Notebook[]>([]);
  const [pendingInvites, setPendingInvites] = useState<ReceivedInvitation[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<Notebook | null>(null);
  const [inviteNotebook, setInviteNotebook] = useState<Notebook | null>(null);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);

  // Form states
  const [nbTitle, setNbTitle] = useState('');
  const [nbColor, setNbColor] = useState(NOTEBOOK_COVER_COLORS[0].value);
  const [nbPaper, setNbPaper] = useState<PaperStyle>('dotted');
  const [savingNb, setSavingNb] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [activeInviteCode, setActiveInviteCode] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState('');

  const [profileName, setProfileName] = useState(user?.name || '');
  const [profileColor, setProfileColor] = useState(user?.avatar_color || '#E07A5F');
  const [profileSaving, setProfileSaving] = useState(false);

  const fetchDashboard = useCallback(async () => {
    try {
      const [nbData, invData] = await Promise.all([
        apiFetch<{
          myNotebooks: Notebook[];
          sharedWithMe: Notebook[];
          recentlyOpened: Notebook[];
        }>('/api/notebooks'),
        apiFetch<{ invitations: ReceivedInvitation[] }>('/api/invites/pending'),
      ]);
      setMyNotebooks(nbData.myNotebooks);
      setSharedWithMe(nbData.sharedWithMe);
      setRecentlyOpened(nbData.recentlyOpened);
      setPendingInvites(invData.invitations);
    } catch (err) {
      console.error('Failed to load dashboard:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  // Live WebSocket for online presence & incoming invites
  useEffect(() => {
    const ws = new WebSocket(getWsUrl());
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'presence:status') {
          const updateList = (list: Notebook[]): Notebook[] =>
            list.map((nb) => ({
              ...nb,
              owner:
                nb.owner && nb.owner.id === msg.userId
                  ? { ...nb.owner, isOnline: msg.isOnline }
                  : nb.owner,
              collaborator:
                nb.collaborator && nb.collaborator.id === msg.userId
                  ? { ...nb.collaborator, isOnline: msg.isOnline }
                  : nb.collaborator,
            }));
          setMyNotebooks(updateList);
          setSharedWithMe(updateList);
          setRecentlyOpened(updateList);
        } else if (msg.type === 'invite:received' || msg.type === 'notebook:collaborator_joined') {
          fetchDashboard();
        }
      } catch {}
    };
    return () => ws.close();
  }, [fetchDashboard]);

  const copyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const openCreateModal = () => {
    setEditingNotebook(null);
    setNbTitle('');
    setNbColor(NOTEBOOK_COVER_COLORS[0].value);
    setNbPaper('dotted');
    setShowCreateModal(true);
  };

  const openEditModal = (nb: Notebook, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingNotebook(nb);
    setNbTitle(nb.title);
    setNbColor(nb.cover_color);
    setNbPaper(nb.paper_style);
    setShowCreateModal(true);
  };

  const handleSaveNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNb(true);
    try {
      if (editingNotebook) {
        await apiFetch(`/api/notebooks/${editingNotebook.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: nbTitle.trim() || 'Untitled Notebook',
            cover_color: nbColor,
            paper_style: nbPaper,
          }),
        });
        setShowCreateModal(false);
        await fetchDashboard();
      } else {
        const res = await apiFetch<{ notebook: Notebook }>('/api/notebooks', {
          method: 'POST',
          body: JSON.stringify({
            title: nbTitle.trim() || 'Untitled Notebook',
            cover_color: nbColor,
            paper_style: nbPaper,
          }),
        });
        setShowCreateModal(false);
        onOpenNotebook(res.notebook.id);
      }
    } finally {
      setSavingNb(false);
    }
  };

  const handleDeleteNotebook = async (nb: Notebook, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm(`Delete "${nb.title}"? This cannot be undone.`)) return;
    await apiFetch(`/api/notebooks/${nb.id}`, { method: 'DELETE' });
    fetchDashboard();
  };

  const openInviteModal = (nb: Notebook, e: React.MouseEvent) => {
    e.stopPropagation();
    setInviteNotebook(nb);
    setInviteEmail('');
    setInviteError('');
    setActiveInviteCode(nb.pendingInvite?.invite_code || null);
  };

  const handleCreateInvite = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inviteNotebook) return;
    setInviteError('');
    try {
      const res = await apiFetch<{ invitation: { invite_code: string } }>('/api/invites', {
        method: 'POST',
        body: JSON.stringify({
          notebook_id: inviteNotebook.id,
          invitee_email: inviteEmail.trim() || undefined,
        }),
      });
      setActiveInviteCode(res.invitation.invite_code);
      setInviteEmail('');
      fetchDashboard();
    } catch (err: any) {
      setInviteError(err.message || 'Could not create invitation');
    }
  };

  const handleRemoveCollaborator = async () => {
    if (!inviteNotebook) return;
    await apiFetch(`/api/notebooks/${inviteNotebook.id}/collaborator`, { method: 'DELETE' });
    setInviteNotebook(null);
    fetchDashboard();
  };

  const handleAcceptInvite = async (code: string) => {
    try {
      const res = await apiFetch<{ notebookId: string }>(`/api/invites/${code}/accept`, {
        method: 'POST',
      });
      setShowJoinModal(false);
      setJoinCode('');
      onOpenNotebook(res.notebookId);
    } catch (err: any) {
      setJoinError(err.message || 'Invalid invitation code');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    try {
      await updateProfile({ name: profileName, avatar_color: profileColor });
      setShowProfileModal(false);
    } finally {
      setProfileSaving(false);
    }
  };

  const renderNotebookCard = (nb: Notebook, isOwner: boolean) => {
    const partner = isOwner ? nb.collaborator : nb.owner;
    return (
      <div
        key={nb.id}
        onClick={() => onOpenNotebook(nb.id)}
        className="group relative bg-white dark:bg-[#1e1e1c] rounded-2xl border border-stone-200/80 dark:border-stone-800/90 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 cursor-pointer overflow-hidden flex flex-col"
      >
        {/* Notebook Spine & Cover Accent */}
        <div className="h-2.5 w-full" style={{ backgroundColor: nb.cover_color }} />

        <div className="p-5 flex-1 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-3.5 h-3.5 rounded-full shrink-0"
                  style={{ backgroundColor: nb.cover_color }}
                />
                <h3 className="font-display font-semibold text-base truncate text-stone-900 dark:text-stone-100">
                  {nb.title}
                </h3>
              </div>

              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                {isOwner && (
                  <>
                    <button
                      onClick={(e) => openInviteModal(nb, e)}
                      className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition"
                      title="Invite collaborator"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => openEditModal(nb, e)}
                      className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition"
                      title="Edit notebook"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => handleDeleteNotebook(nb, e)}
                      className="p-1.5 rounded-lg text-stone-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition"
                      title="Delete notebook"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="mt-2 flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
              <span className="capitalize px-2 py-0.5 rounded-md bg-stone-100 dark:bg-stone-800/80 text-[11px]">
                {nb.paper_style}
              </span>
              <span>·</span>
              <span>{nb.elementCount ?? 0} items</span>
            </div>
          </div>

          <div className="pt-3 border-t border-stone-100 dark:border-stone-800/80 flex items-center justify-between gap-2">
            {/* Collaborator / Owner Avatars */}
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex -space-x-2">
                {nb.owner && (
                  <Avatar
                    name={nb.owner.name}
                    color={nb.owner.avatar_color}
                    avatarUrl={nb.owner.avatar_url}
                    size="xs"
                    isOnline={nb.owner.isOnline}
                  />
                )}
                {nb.collaborator && (
                  <Avatar
                    name={nb.collaborator.name}
                    color={nb.collaborator.avatar_color}
                    avatarUrl={nb.collaborator.avatar_url}
                    size="xs"
                    isOnline={nb.collaborator.isOnline}
                  />
                )}
              </div>
              <span className="text-xs text-stone-500 dark:text-stone-400 truncate">
                {partner ? (
                  <>
                    {isOwner ? 'With ' : 'By '}
                    <span className="font-medium text-stone-700 dark:text-stone-300">
                      {partner.name}
                    </span>
                    {partner.isOnline && (
                      <span className="ml-1.5 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                        ● Online
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-stone-400 dark:text-stone-500">Private · Invite someone</span>
                )}
              </span>
            </div>

            <div className="text-right shrink-0">
              <p className="text-[11px] text-stone-400 dark:text-stone-500">
                Edited {formatRelativeDate(nb.updated_at)}
              </p>
              <p className="text-[10px] text-stone-400/80 dark:text-stone-600">
                Created {formatShortDate(nb.created_at)}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 backdrop-blur-xl bg-[#faf9f6]/85 dark:bg-[#141413]/85 border-b border-stone-200/70 dark:border-stone-800/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 flex items-center justify-center shadow-xs">
              <BookOpen className="w-4.5 h-4.5" />
            </div>
            <span className="font-display font-semibold text-lg tracking-tight">TogetherSpace</span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1e1e1c] text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition"
              title="Toggle light/dark mode"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              onClick={() => {
                setProfileName(user?.name || '');
                setProfileColor(user?.avatar_color || '#E07A5F');
                setShowProfileModal(true);
              }}
              className="flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-full border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1e1e1c] hover:bg-stone-50 dark:hover:bg-stone-800 transition"
            >
              <Avatar
                name={user?.name}
                color={user?.avatar_color}
                avatarUrl={user?.avatar_url}
                size="sm"
                isOnline={true}
              />
              <div className="text-left hidden sm:block">
                <p className="text-xs font-medium leading-tight">{user?.name}</p>
                <p className="text-[10px] font-mono-code text-stone-400 leading-tight">
                  {user?.user_code}
                </p>
              </div>
            </button>

            <button
              onClick={logout}
              className="p-2 rounded-xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1e1e1c] text-stone-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-stone-50 dark:hover:bg-stone-800 transition"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-8 sm:py-10 space-y-10">
        {/* Welcome Hero */}
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-stone-400 dark:text-stone-500 mb-1">
              Your Private Desk
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
              {getGreeting()}, {user?.name?.split(' ')[0]}
            </h1>
            <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">
              Open a notebook to write, sketch, and collaborate in real time.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={() => {
                setJoinError('');
                setJoinCode('');
                setShowJoinModal(true);
              }}
              className="px-4 py-2.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1e1e1c] text-sm font-medium flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800 transition"
            >
              <KeyRound className="w-4 h-4 text-stone-500" />
              <span>Join with Code</span>
            </button>
            <button
              onClick={openCreateModal}
              className="px-4 py-2.5 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-medium flex items-center gap-2 shadow-xs hover:opacity-90 active:scale-[0.98] transition"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Notebook</span>
            </button>
          </div>
        </section>

        {/* Pending Email Invitations */}
        {pendingInvites.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              Pending Invitations
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-9 h-11 rounded-lg shrink-0 shadow-xs"
                      style={{ backgroundColor: inv.cover_color }}
                    />
                    <div className="min-w-0">
                      <p className="font-display font-semibold text-sm truncate">
                        {inv.notebook_title}
                      </p>
                      <p className="text-xs text-stone-600 dark:text-stone-400">
                        Invited by {inv.inviter_name}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => handleAcceptInvite(inv.invite_code)}
                    className="px-3.5 py-1.5 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-medium shrink-0 hover:opacity-90 transition"
                  >
                    Accept & Open
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Recently Opened */}
        {recentlyOpened.length > 0 && (
          <section className="space-y-3.5">
            <div className="flex items-center gap-2 text-sm font-medium text-stone-700 dark:text-stone-300">
              <Clock className="w-4 h-4 text-stone-400" />
              <span>Recently Opened</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {recentlyOpened.map((nb) => {
                const partner = nb.owner_id === user?.id ? nb.collaborator : nb.owner;
                return (
                  <button
                    key={nb.id}
                    onClick={() => onOpenNotebook(nb.id)}
                    className="text-left p-3.5 rounded-2xl bg-white/80 dark:bg-[#1e1e1c]/80 border border-stone-200/70 dark:border-stone-800 hover:bg-white dark:hover:bg-[#262624] hover:shadow-sm transition flex items-center gap-3"
                  >
                    <div
                      className="w-2.5 h-10 rounded-full shrink-0"
                      style={{ backgroundColor: nb.cover_color }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-display font-medium text-sm truncate">{nb.title}</p>
                      <p className="text-[11px] text-stone-400 truncate">
                        Opened {formatRelativeDate(nb.myLastOpened)}
                        {partner ? ` · ${partner.name}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* My Notebooks */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-stone-700 dark:text-stone-300">
              <BookOpen className="w-4 h-4 text-stone-400" />
              <span>My Notebooks</span>
              <span className="text-xs text-stone-400">({myNotebooks.length})</span>
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-40 rounded-2xl bg-stone-200/50 dark:bg-stone-800/40 animate-pulse"
                />
              ))}
            </div>
          ) : myNotebooks.length === 0 ? (
            <div className="p-10 rounded-3xl border border-dashed border-stone-300 dark:border-stone-800 text-center bg-white/40 dark:bg-[#1e1e1c]/40">
              <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center mx-auto mb-3 text-stone-500">
                <BookOpen className="w-5 h-5" />
              </div>
              <p className="font-display font-medium text-base">No notebooks yet</p>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-1 mb-4">
                Create your first digital notebook and invite a collaborator to join you.
              </p>
              <button
                onClick={openCreateModal}
                className="px-4 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Notebook</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {myNotebooks.map((nb) => renderNotebookCard(nb, true))}
            </div>
          )}
        </section>

        {/* Shared With Me */}
        <section className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-medium text-stone-700 dark:text-stone-300">
            <Users className="w-4 h-4 text-stone-400" />
            <span>Shared With Me</span>
            <span className="text-xs text-stone-400">({sharedWithMe.length})</span>
          </div>

          {sharedWithMe.length === 0 ? (
            <div className="p-7 rounded-2xl border border-stone-200/70 dark:border-stone-800/70 bg-white/40 dark:bg-[#1e1e1c]/40 text-center">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Notebooks shared with you by a collaborator will appear here. Have an invite code?{' '}
                <button
                  onClick={() => setShowJoinModal(true)}
                  className="font-medium text-stone-900 dark:text-stone-200 underline"
                >
                  Join now
                </button>
                .
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {sharedWithMe.map((nb) => renderNotebookCard(nb, false))}
            </div>
          )}
        </section>
      </main>

      {/* Create / Edit Notebook Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1e1e1c] rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display font-semibold text-lg">
                {editingNotebook ? 'Notebook Settings' : 'New Notebook'}
              </h2>
              <button
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveNotebook} className="space-y-5">
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5">
                  Notebook Title
                </label>
                <input
                  type="text"
                  autoFocus
                  value={nbTitle}
                  onChange={(e) => setNbTitle(e.target.value)}
                  placeholder="e.g., Sunday Sketches, Trip Ideas..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-[#141413] border border-stone-200 dark:border-stone-800 text-sm focus:outline-none focus:ring-2 focus:ring-stone-900/15"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-2">
                  Cover Colour
                </label>
                <div className="flex flex-wrap gap-2.5">
                  {NOTEBOOK_COVER_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setNbColor(c.value)}
                      className={`w-8 h-8 rounded-full transition-transform ${
                        nbColor === c.value
                          ? 'scale-110 ring-2 ring-offset-2 ring-stone-900 dark:ring-stone-100 dark:ring-offset-[#1e1e1c]'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: c.value }}
                      title={c.name}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-2">
                  Paper Style
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {(['dotted', 'lined', 'grid', 'blank'] as PaperStyle[]).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => setNbPaper(style)}
                      className={`py-2 px-3 rounded-xl text-xs font-medium capitalize border transition ${
                        nbPaper === style
                          ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-transparent'
                          : 'bg-stone-50 dark:bg-[#141413] border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNb}
                  className="px-5 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-medium hover:opacity-90"
                >
                  {savingNb ? 'Saving...' : editingNotebook ? 'Save Changes' : 'Create & Open'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Invite Collaborator Modal */}
      {inviteNotebook && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1e1e1c] rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display font-semibold text-lg">Share Notebook</h2>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  "{inviteNotebook.title}" · Private 2-person space
                </p>
              </div>
              <button
                onClick={() => setInviteNotebook(null)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inviteNotebook.collaborator ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-stone-50 dark:bg-[#141413] border border-stone-200 dark:border-stone-800 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Avatar
                      name={inviteNotebook.collaborator.name}
                      color={inviteNotebook.collaborator.avatar_color}
                      isOnline={inviteNotebook.collaborator.isOnline}
                    />
                    <div>
                      <p className="text-sm font-medium">{inviteNotebook.collaborator.name}</p>
                      <p className="text-xs text-stone-400">{inviteNotebook.collaborator.email}</p>
                    </div>
                  </div>
                  <button
                    onClick={handleRemoveCollaborator}
                    className="text-xs text-red-600 hover:underline font-medium"
                  >
                    Remove
                  </button>
                </div>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  TogetherSpace notebooks are designed for two people. Remove the current collaborator if you want to invite someone else.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {inviteError && (
                  <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/40 p-2.5 rounded-xl">
                    {inviteError}
                  </p>
                )}

                <form onSubmit={handleCreateInvite} className="space-y-2">
                  <label className="block text-xs font-medium text-stone-600 dark:text-stone-300">
                    Invite by email (optional)
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Mail className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="partner@example.com"
                        className="w-full pl-9 pr-3 py-2 rounded-xl bg-stone-50 dark:bg-[#141413] border border-stone-200 dark:border-stone-800 text-xs focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-3.5 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-medium shrink-0"
                    >
                      {inviteEmail.trim() ? 'Send Invite' : 'Generate Link'}
                    </button>
                  </div>
                </form>

                {activeInviteCode && (
                  <div className="p-4 rounded-2xl bg-stone-50 dark:bg-[#141413] border border-stone-200 dark:border-stone-800 space-y-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-stone-400 mb-1">
                        Invitation Code
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code font-semibold text-sm tracking-wider">
                          {activeInviteCode}
                        </span>
                        <button
                          onClick={() => copyText(activeInviteCode, 'code')}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1e1e1c] border border-stone-200 dark:border-stone-700 text-xs flex items-center gap-1"
                        >
                          {copiedField === 'code' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedField === 'code' ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-stone-200/70 dark:border-stone-800">
                      <p className="text-[11px] uppercase tracking-wider text-stone-400 mb-1">
                        Secure Sharing Link
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-stone-500 truncate">
                          {`${window.location.origin}/invite/${activeInviteCode}`}
                        </span>
                        <button
                          onClick={() =>
                            copyText(`${window.location.origin}/invite/${activeInviteCode}`, 'link')
                          }
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1e1e1c] border border-stone-200 dark:border-stone-700 text-xs flex items-center gap-1 shrink-0"
                        >
                          {copiedField === 'link' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Link2 className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedField === 'link' ? 'Copied' : 'Copy Link'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Join with Code Modal */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#1e1e1c] rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display font-semibold text-lg">Join a Notebook</h2>
              <button
                onClick={() => setShowJoinModal(false)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {joinError && (
              <p className="mb-3 text-xs text-red-600 bg-red-50 dark:bg-red-950/40 p-2.5 rounded-xl">
                {joinError}
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAcceptInvite(joinCode.trim());
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5">
                  Invitation Code
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="JOIN-XXXXXX"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-[#141413] border border-stone-200 dark:border-stone-800 font-mono-code text-sm tracking-wider uppercase focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-medium hover:opacity-90"
              >
                Join Notebook
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Profile Modal */}
      {showProfileModal && user && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#1e1e1c] rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display font-semibold text-lg">Your Profile</h2>
              <button
                onClick={() => setShowProfileModal(false)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-5">
              <div className="flex items-center gap-4">
                <Avatar
                  name={profileName || user.name}
                  color={profileColor}
                  avatarUrl={user.avatar_url}
                  size="lg"
                />
                <div>
                  <p className="text-xs text-stone-500 dark:text-stone-400">Unique User ID</p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="font-mono-code text-xs font-semibold">{user.user_code}</span>
                    <button
                      type="button"
                      onClick={() => copyText(user.user_code, 'uid')}
                      className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
                    >
                      {copiedField === 'uid' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] text-stone-400 mt-0.5">{user.email}</p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-stone-50 dark:bg-[#141413] border border-stone-200 dark:border-stone-800 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-2">
                  Avatar Color
                </label>
                <div className="flex flex-wrap gap-2">
                  {NOTEBOOK_COVER_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setProfileColor(c.value)}
                      className={`w-7 h-7 rounded-full ${
                        profileColor === c.value
                          ? 'ring-2 ring-offset-2 ring-stone-900 dark:ring-stone-100 dark:ring-offset-[#1e1e1c]'
                          : ''
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-stone-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="px-4 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-medium"
                >
                  {profileSaving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
