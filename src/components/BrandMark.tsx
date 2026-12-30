interface BrandMarkProps {
  className?: string;
}

/**
 * Hand-drawn style architectural 3D isometric cube mark for web2js.
 * Pure monochrome black-and-white lines matching the 10px design system.
 */
export function BrandMark({ className = 'w-7 h-7' }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Subtle 10px rounded frame */}
      <rect
        x="1"
        y="1"
        width="34"
        height="34"
        rx="10"
        className="fill-white dark:fill-black stroke-black/15 dark:stroke-white/20"
        strokeWidth="1.2"
      />
      {/* Top face */}
      <path
        d="M18 6.5L28 12.2L18 18L8 12.2L18 6.5Z"
        className="fill-black/[0.06] dark:fill-white/[0.12] stroke-black dark:stroke-white"
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Left face */}
      <path
        d="M8 12.2V23.8L18 29.5V18L8 12.2Z"
        className="fill-black/[0.14] dark:fill-white/[0.24] stroke-black dark:stroke-white"
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Right face */}
      <path
        d="M28 12.2V23.8L18 29.5V18L28 12.2Z"
        className="fill-black dark:fill-white stroke-black dark:stroke-white"
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Subtle hand-drawn inner depth accent edge on top face */}
      <path
        d="M18 6.5V18"
        className="stroke-black/25 dark:stroke-white/30"
        strokeWidth="1"
        strokeDasharray="2 2"
      />
      {/* Crisp corner highlight lines on dark right face */}
      <path
        d="M20.5 19.6L25.5 16.7"
        className="stroke-white/60 dark:stroke-black/45"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}
