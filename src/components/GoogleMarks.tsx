import { useEffect, useState } from 'react';
import type { GoogleUserProfile } from '../types/kemio';

export function GoogleGIcon({ className = 'h-4 w-4 shrink-0' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.37-2.29V6.62H1.29A11.96 11.96 0 0 0 0 12c0 1.92.46 3.74 1.29 5.38l3.98-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96Z"
      />
    </svg>
  );
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'K';
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function GoogleAvatar({
  profile,
  size = 28,
}: {
  profile: GoogleUserProfile;
  size?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [profile.picture]);

  const sizeStyle = { width: size, height: size };

  if (profile.picture && !imgFailed) {
    return (
      <img
        src={profile.picture}
        alt={profile.name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        style={sizeStyle}
        className="shrink-0 rounded-full border border-[var(--border)] object-cover"
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      style={sizeStyle}
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-[var(--menu-border)] bg-[var(--surface-2)] text-[11px] font-semibold text-[var(--text)]"
    >
      {getInitials(profile.name)}
    </span>
  );
}
