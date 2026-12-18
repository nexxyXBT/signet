export function SignetLogo({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="16" cy="16" r="14" stroke="#38BDF8" strokeOpacity="0.35" strokeWidth="1.25" />
      <polygon
        points="16,4.5 26,10.25 26,21.75 16,27.5 6,21.75 6,10.25"
        stroke="#38BDF8"
        strokeWidth="1.5"
        fill="rgba(56, 189, 248, 0.08)"
      />
      <circle cx="16" cy="16" r="4.25" stroke="#E2E8F0" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="1.5" fill="#38BDF8" />
    </svg>
  );
}
