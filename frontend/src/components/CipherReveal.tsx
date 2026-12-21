import { useEffect, useRef, useState } from 'react';

const CIPHER_CHARS = '0123456789abcdef';
const DURATION_MS = 240;

interface CipherRevealProps {
  text: string;
  revealed: boolean;
  className?: string;
}

export function CipherReveal({ text, revealed, className = '' }: CipherRevealProps) {
  const [display, setDisplay] = useState(text);
  const prevRevealed = useRef(revealed);

  useEffect(() => {
    const justRevealed = revealed && !prevRevealed.current;
    prevRevealed.current = revealed;

    if (!justRevealed) {
      setDisplay(text);
      return;
    }

    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setDisplay(text);
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / DURATION_MS);
      const lockedCount = Math.floor(progress * text.length);

      let next = '';
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (i < lockedCount || ch === ' ' || ch === '.' || ch === ',' || ch === '/') {
          next += ch;
        } else {
          next += CIPHER_CHARS[Math.floor(Math.random() * CIPHER_CHARS.length)];
        }
      }

      setDisplay(next);

      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(text);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [text, revealed]);

  return <span className={`font-mono-num tabular-nums ${className}`}>{display}</span>;
}
