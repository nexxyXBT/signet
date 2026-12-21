import { useEffect, useState } from 'react';
import { LockIcon } from './Icons';

export interface EnclaveStage {
  label: string;
  detail: string;
}

interface EnclaveStepperProps {
  stages: readonly EnclaveStage[];
  activeIndex: number;
  title?: string;
}

const HEX = '0123456789abcdef';

export function EnclaveStepper({
  stages,
  activeIndex,
  title = 'FHE enclave pipeline',
}: EnclaveStepperProps) {
  const [cipherTick, setCipherTick] = useState('0x9a4f…c201');
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setElapsedSec(0);
    const secId = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return () => window.clearInterval(secId);

    const hexId = window.setInterval(() => {
      let a = '';
      let b = '';
      for (let i = 0; i < 4; i++) {
        a += HEX[Math.floor(Math.random() * 16)];
        b += HEX[Math.floor(Math.random() * 16)];
      }
      setCipherTick(`0x${a}…${b}`);
    }, 140);

    return () => {
      window.clearInterval(secId);
      window.clearInterval(hexId);
    };
  }, []);

  const current = stages[Math.min(activeIndex, stages.length - 1)];

  return (
    <div
      role="status"
      aria-live="polite"
      className="well p-4 space-y-3 border border-[var(--line)]"
    >
      <div className="flex items-center justify-between gap-2 text-xs font-mono-num tabular-nums">
        <span className="inline-flex items-center gap-2 text-[var(--text)] font-medium">
          <LockIcon className="h-4 w-4 text-[var(--accent)] shrink-0" />
          {title}
        </span>
        <span className="text-[var(--text-muted)]">
          {cipherTick} · {elapsedSec}s
        </span>
      </div>

      <div className="enclave-scan" aria-hidden="true">
        <div className="enclave-scan-bar" />
      </div>

      <div className="grid grid-cols-3 gap-2">
        {stages.map((stage, idx) => {
          const done = idx < activeIndex;
          const active = idx === activeIndex;
          return (
            <div
              key={stage.label}
              className={`rounded-[var(--radius-md)] px-2.5 py-2 border text-xs transition-colors ${
                active
                  ? 'bg-[var(--surface-raised)] border-[var(--accent)]/60 text-[var(--text)]'
                  : done
                  ? 'bg-[var(--surface)] border-[var(--ok)]/40 text-[var(--ok)]'
                  : 'bg-[var(--surface)] border-[var(--line)] text-[var(--text-muted)]'
              }`}
            >
              <div className="font-mono-num tabular-nums font-medium truncate">
                {done ? '✓ ' : `${idx + 1}. `}
                {stage.label}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs text-[var(--text-muted)]">{current?.detail}</p>
    </div>
  );
}
