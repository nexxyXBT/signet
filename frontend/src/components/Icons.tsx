interface IconProps {
  className?: string;
}

/* Bespoke solid 2D geometric icons built for Signet */

export function SignetMark({ className = 'h-7 w-7' }: IconProps) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
      <path d="M14 2L25 8.2V19.8L14 26L3 19.8V8.2L14 2Z" fill="#162033" />
      <path d="M14 5.5L21.5 9.8V18.2L14 22.5L6.5 18.2V9.8L14 5.5Z" fill="#38BDF8" />
      <rect x="11.5" y="11.5" width="5" height="5" rx="1" fill="#070B12" />
    </svg>
  );
}

export function VaultIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h9A2.5 2.5 0 0 1 17 5.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 14.5v-9Zm7 1.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0 1.75a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5Z" />
    </svg>
  );
}

export function StreamsIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M3 5.5a1 1 0 0 1 1-1h9.5V2.8a.6.6 0 0 1 1-.44l3.3 2.7a.6.6 0 0 1 0 .92l-3.3 2.7a.6.6 0 0 1-1-.44V6.5H4a1 1 0 0 1-1-1Zm14 9a1 1 0 0 1-1 1H6.5v1.7a.6.6 0 0 1-1 .44l-3.3-2.7a.6.6 0 0 1 0-.92l3.3-2.7a.6.6 0 0 1 1 .44v1.74H16a1 1 0 0 1 1 1Z" />
    </svg>
  );
}

export function PayIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M2.5 6A2.5 2.5 0 0 1 5 3.5h10A2.5 2.5 0 0 1 17.5 6v8a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 14V6Zm10.5 3a1.5 1.5 0 1 0 0 3h2.5V9H13Z" />
    </svg>
  );
}

export function ShieldIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M10 2L3.5 4.6v5.2c0 4.1 2.8 7.6 6.5 8.7 3.7-1.1 6.5-4.6 6.5-8.7V4.6L10 2Zm3.1 6.6-3.7 3.8a.9.9 0 0 1-1.3 0L6.6 10.9a.9.9 0 1 1 1.3-1.3l.85.85 3.05-3.15a.9.9 0 1 1 1.3 1.3Z" />
    </svg>
  );
}

export function LockIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M6.5 8V6.5a3.5 3.5 0 1 1 7 0V8h1A1.5 1.5 0 0 1 16 9.5v6A1.5 1.5 0 0 1 14.5 17h-9A1.5 1.5 0 0 1 4 15.5v-6A1.5 1.5 0 0 1 5.5 8h1Zm2 0h3V6.5a1.5 1.5 0 0 0-3 0V8Z" />
    </svg>
  );
}

export function UnlockIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M13.5 6.5a1.5 1.5 0 0 0-3 0V8h4A1.5 1.5 0 0 1 16 9.5v6A1.5 1.5 0 0 1 14.5 17h-9A1.5 1.5 0 0 1 4 15.5v-6A1.5 1.5 0 0 1 5.5 8h3V6.5a3.5 3.5 0 1 1 7 0 .9.9 0 1 1-1.8 0h-.2Z" />
    </svg>
  );
}

export function KeyIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M7 4a4.5 4.5 0 1 0 3.7 7.1l1.8 1.8V15h2v2h2.5v-2.8l-4.9-4.9A4.5 4.5 0 0 0 7 4Zm0 2.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z" />
    </svg>
  );
}

export function CoinShieldIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M10 2.5c-4.14 0-7.5 1.45-7.5 3.25v8.5c0 1.8 3.36 3.25 7.5 3.25s7.5-1.45 7.5-3.25v-8.5c0-1.8-3.36-3.25-7.5-3.25Zm0 5.5c-3.1 0-5.5-.9-5.5-2s2.4-2 5.5-2 5.5.9 5.5 2-2.4 2-5.5 2Z" />
    </svg>
  );
}

export function RefreshIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M10 3.5a6.5 6.5 0 1 0 6.1 8.7.9.9 0 1 1 1.7.6A8.3 8.3 0 1 1 15.8 5.2V3.5a.9.9 0 1 1 1.8 0v4.2a.9.9 0 0 1-.9.9h-4.2a.9.9 0 1 1 0-1.8h2A6.5 6.5 0 0 0 10 3.5Z" />
    </svg>
  );
}

export function ExternalIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M11 3.5a.9.9 0 0 1 .9-.9h4.6a.9.9 0 0 1 .9.9v4.6a.9.9 0 1 1-1.8 0V5.7l-5.95 5.95a.9.9 0 1 1-1.27-1.27L14.3 4.4H11.9a.9.9 0 0 1-.9-.9ZM4.5 5.5A1.5 1.5 0 0 0 3 7v8.5A1.5 1.5 0 0 0 4.5 17H13a1.5 1.5 0 0 0 1.5-1.5V11a.9.9 0 1 0-1.8 0v4.2H4.8V7.3H9a.9.9 0 1 0 0-1.8H4.5Z" />
    </svg>
  );
}

export function EnclaveIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M7 2.5a.9.9 0 0 1 .9.9V5h4.2V3.4a.9.9 0 1 1 1.8 0V5h.6A1.5 1.5 0 0 1 16 6.5v.6h1.6a.9.9 0 1 1 0 1.8H16v2.2h1.6a.9.9 0 1 1 0 1.8H16v.6a1.5 1.5 0 0 1-1.5 1.5h-.6v1.6a.9.9 0 1 1-1.8 0V15H7.9v1.6a.9.9 0 1 1-1.8 0V15h-.6A1.5 1.5 0 0 1 4 13.5v-.6H2.4a.9.9 0 1 1 0-1.8H4V8.9H2.4a.9.9 0 1 1 0-1.8H4v-.6A1.5 1.5 0 0 1 5.5 5h.6V3.4a.9.9 0 0 1 .9-.9Zm1 5.5v4h4V8H8Z" />
    </svg>
  );
}

export function PlusIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M10 3a1.25 1.25 0 0 1 1.25 1.25v4.5h4.5a1.25 1.25 0 1 1 0 2.5h-4.5v4.5a1.25 1.25 0 1 1-2.5 0v-4.5h-4.5a1.25 1.25 0 1 1 0-2.5h4.5v-4.5A1.25 1.25 0 0 1 10 3Z" />
    </svg>
  );
}

export function PauseIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <rect x="4.5" y="3.5" width="4" height="13" rx="1.25" />
      <rect x="11.5" y="3.5" width="4" height="13" rx="1.25" />
    </svg>
  );
}

export function PlayIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M5.5 3.8a1 1 0 0 1 1.52-.85l9.5 6.2a1 1 0 0 1 0 1.7l-9.5 6.2A1 1 0 0 1 5.5 16.2V3.8Z" />
    </svg>
  );
}

export function UserIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M10 2.5a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 0 0 0-7.5Zm-6.5 14A5.5 5.5 0 0 1 9 11h2a5.5 5.5 0 0 1 5.5 5.5.9.9 0 0 1-.9.9H4.4a.9.9 0 0 1-.9-.9Z" />
    </svg>
  );
}

export function DownloadIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M10 2.5a1.1 1.1 0 0 1 1.1 1.1v6.5l2.2-2.2a1.1 1.1 0 1 1 1.55 1.55l-4.08 4.08a1.1 1.1 0 0 1-1.54 0L5.15 9.45A1.1 1.1 0 1 1 6.7 7.9l2.2 2.2V3.6A1.1 1.1 0 0 1 10 2.5ZM3.5 15.2a1.1 1.1 0 0 1 1.1-1.1h10.8a1.1 1.1 0 1 1 0 2.2H4.6a1.1 1.1 0 0 1-1.1-1.1Z" />
    </svg>
  );
}

export function ReceiptIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M4.5 2.5A1.5 1.5 0 0 0 3 4v13.2a.6.6 0 0 0 .95.48L6 16.2l2 1.5 2-1.5 2 1.5 2-1.5 2.05 1.48a.6.6 0 0 0 .95-.48V4a1.5 1.5 0 0 0-1.5-1.5h-11ZM6.5 6.5h7a.9.9 0 1 1 0 1.8h-7a.9.9 0 1 1 0-1.8Zm0 3.7h4.5a.9.9 0 1 1 0 1.8H6.5a.9.9 0 1 1 0-1.8Z" />
    </svg>
  );
}

export function AlertIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M9.13 2.95a1 1 0 0 1 1.74 0l7.3 12.8A1 1 0 0 1 17.3 17.25H2.7a1 1 0 0 1-.87-1.5l7.3-12.8ZM10 7.2a.95.95 0 0 0-.95.95v3.5a.95.95 0 1 0 1.9 0v-3.5A.95.95 0 0 0 10 7.2Zm0 6.5a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Z" />
    </svg>
  );
}

export function ClockIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M10 2.25a7.75 7.75 0 1 0 0 15.5 7.75 7.75 0 0 0 0-15.5Zm.9 3.75v3.6l2.5 1.5a.9.9 0 1 1-.92 1.54l-2.93-1.76a.9.9 0 0 1-.45-.78V6a.9.9 0 1 1 1.8 0Z" />
    </svg>
  );
}

export function XIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
