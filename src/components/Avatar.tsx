import React from 'react';

interface AvatarProps {
  name?: string | null;
  color?: string | null;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  isOnline?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-14 h-14 text-lg',
};

const DOT_MAP = {
  xs: 'w-2 h-2 border',
  sm: 'w-2.5 h-2.5 border-[1.5px]',
  md: 'w-3 h-3 border-2',
  lg: 'w-3.5 h-3.5 border-2',
};

export function Avatar({
  name,
  color = '#E07A5F',
  avatarUrl,
  size = 'sm',
  isOnline,
  className = '',
}: AvatarProps) {
  const initials = (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  return (
    <div className={`relative inline-flex shrink-0 ${className}`} title={name || undefined}>
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={name || 'User'}
          className={`${SIZE_MAP[size]} rounded-full object-cover ring-2 ring-white dark:ring-[#1e1e1c]`}
        />
      ) : (
        <div
          style={{ backgroundColor: color || '#E07A5F' }}
          className={`${SIZE_MAP[size]} rounded-full flex items-center justify-center font-semibold text-white ring-2 ring-white dark:ring-[#1e1e1c] select-none`}
        >
          {initials}
        </div>
      )}
      {isOnline !== undefined && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 ${DOT_MAP[size]} rounded-full border-white dark:border-[#1e1e1c] ${
            isOnline ? 'bg-emerald-500' : 'bg-stone-300 dark:bg-stone-600'
          }`}
          title={isOnline ? 'Online' : 'Offline'}
        />
      )}
    </div>
  );
}
