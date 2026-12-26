interface MarkProps {
  size?: number;
  className?: string;
}

/**
 * Exact Kemio monogram brand mark.
 */
export function KemioBrandMark({ size = 22, className = '' }: MarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="7"
        fill="#09090b"
        stroke="#f4f4f5"
        strokeWidth="2.4"
      />
      <path
        d="M11.5 9.5V22.5M11.5 16L20.5 9.5M14.8 13.7L21 22.5"
        stroke="#f4f4f5"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Exact Kemio Live orb SVG (#38bdf8 -> #a855f7 gradient ring and K glyph).
 */
export function KemioOrbMark({ size = 60, className = '' }: MarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="kemi-orb-g" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#a855f7" />
        </linearGradient>
      </defs>
      <circle
        cx="32"
        cy="32"
        r="26"
        fill="none"
        stroke="url(#kemi-orb-g)"
        strokeWidth="2.5"
        strokeDasharray="110 24"
      />
      <path
        d="M22 17v30M43 17L25 32l18 15"
        fill="none"
        stroke="url(#kemi-orb-g)"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
