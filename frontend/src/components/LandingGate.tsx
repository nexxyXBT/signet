import { useEffect, useRef } from 'react';
import { SignetMark, KeyIcon, ShieldIcon, StreamsIcon, VaultIcon } from './Icons';
import { ADDRESSES } from '../lib/contracts';

interface LandingGateProps {
  connecting: boolean;
  onConnect: () => void;
  onEnterReadOnly: () => void;
}

interface Particle {
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
}

export function LandingGate({
  connecting,
  onConnect,
  onEnterReadOnly,
}: LandingGateProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef({ x: -9999, y: -9999, active: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let particles: Particle[] = [];

    const buildField = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      width = Math.max(rect.width, 1);
      height = Math.max(rect.height, 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const cx = width * (width < 768 ? 0.5 : 0.72);
      const cy = height * 0.52;
      const scale = Math.min(width, height) * (width < 768 ? 0.34 : 0.42);
      const count = width < 768 ? 520 : 1150;

      particles = Array.from({ length: count }, (_, i) => {
        const t = (i / count) * Math.PI * 2;
        const ring = ((i * 37) % 100) / 100;
        const isCore = i % 5 === 0;

        let bx: number;
        let by: number;
        if (isCore) {
          const r = scale * (0.18 + ring * 0.42);
          bx = cx + Math.cos(t * 3 + ring * 6) * r;
          by = cy + Math.sin(t * 2 + ring * 4) * r * 1.15;
        } else {
          const angle = (i * 2.3999632) % (Math.PI * 2);
          const rad = Math.sqrt((i % 700) / 700) * scale * 0.92;
          bx = cx + Math.cos(angle) * rad * 0.88;
          by = cy - scale * 0.12 + Math.sin(angle) * rad * 1.12;
        }

        return {
          baseX: bx,
          baseY: by,
          x: bx,
          y: by,
          vx: 0,
          vy: 0,
          size: i % 9 === 0 ? 2.1 : 1.25,
          alpha: 0.25 + ((i * 19) % 70) / 100,
        };
      });
    };

    const drawStatic = (time: number) => {
      ctx.clearRect(0, 0, width, height);
      const { x: px, y: py, active } = pointerRef.current;
      const radius = 120;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!reducedMotion) {
          const driftX = Math.cos(time * 0.0008 + i * 0.17) * 2.2;
          const driftY = Math.sin(time * 0.001 + i * 0.23) * 2.2;
          let targetX = p.baseX + driftX;
          let targetY = p.baseY + driftY;

          if (active) {
            const dx = p.x - px;
            const dy = p.y - py;
            const dist = Math.hypot(dx, dy);
            if (dist < radius && dist > 0.001) {
              const force = (1 - dist / radius) * 28;
              targetX += (dx / dist) * force;
              targetY += (dy / dist) * force;
            }
          }

          p.vx = (p.vx + (targetX - p.x) * 0.08) * 0.82;
          p.vy = (p.vy + (targetY - p.y) * 0.08) * 0.82;
          p.x += p.vx;
          p.y += p.vy;
        }

        ctx.fillStyle =
          i % 11 === 0
            ? `rgba(56, 189, 248, ${Math.min(p.alpha + 0.25, 0.95)})`
            : `rgba(226, 232, 240, ${p.alpha * 0.72})`;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
    };

    buildField();
    drawStatic(0);

    const loop = (now: number) => {
      drawStatic(now);
      rafId = window.requestAnimationFrame(loop);
    };

    if (!reducedMotion) {
      rafId = window.requestAnimationFrame(loop);
    }

    const onResize = () => {
      buildField();
      if (reducedMotion) drawStatic(0);
    };

    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    pointerRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      active: true,
    };
  };

  const handlePointerLeave = () => {
    pointerRef.current.active = false;
  };

  return (
    <div
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative min-h-dvh overflow-hidden bg-[var(--bg)] text-[var(--text)] flex flex-col justify-between px-4 md:px-10 py-6"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-85"
      />

      <header className="anim-rise relative z-10 max-w-6xl w-full mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <SignetMark className="h-8 w-8 shrink-0" />
          <div>
            <div className="text-base font-semibold tracking-tight">Signet</div>
            <div className="text-xs font-mono-num text-[var(--text-muted)] flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)] anim-pulse-dot" />
              BSC Testnet · FHEVM
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={connecting}
          onClick={onConnect}
          className="btn btn-primary"
        >
          <KeyIcon className="h-4 w-4" />
          {connecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      </header>

      <main className="relative z-10 max-w-6xl w-full mx-auto py-12 md:py-20 space-y-12">
        <section className="space-y-6 max-w-3xl">
          <h1 className="anim-rise anim-delay-1 text-4xl sm:text-6xl md:text-7xl font-semibold tracking-[-0.03em] leading-[0.98]">
            Pay in silence.
            <span className="block text-[var(--accent)]">Prove solvency.</span>
          </h1>

          <p className="anim-rise anim-delay-2 text-sm sm:text-base md:text-lg text-[var(--text-muted)] max-w-[54ch]">
            Signet runs confidential payroll on BSC Testnet with Zama FHEVM—keeping treasury balances, per-second salaries, tax withholding, and paystubs encrypted while exposing KMS-signed runway proofs.
          </p>

          <div className="anim-rise anim-delay-3 flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={connecting}
              onClick={onConnect}
              className="btn btn-primary px-6"
            >
              <KeyIcon className="h-4 w-4" />
              {connecting ? 'Connecting wallet…' : 'Connect wallet to enter'}
            </button>

            <button
              type="button"
              onClick={onEnterReadOnly}
              className="btn btn-secondary px-5"
            >
              Enter read-only vault
            </button>
          </div>
        </section>

        <section className="anim-rise anim-delay-4 grid grid-cols-1 md:grid-cols-3 gap-3 max-w-5xl">
          <div className="panel landing-card p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <VaultIcon className="h-4 w-4 text-[var(--accent)]" />
              Shielded treasury
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Wrap USDC into ERC-7984 cUSDC and fund SignetVault with encrypted deposits.
            </p>
          </div>

          <div className="panel landing-card p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <StreamsIcon className="h-4 w-4 text-[var(--accent)]" />
              Private streams
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Set encrypted rates, tax withholding, caps, and claims with EIP-712 permits.
            </p>
          </div>

          <div className="panel landing-card p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldIcon className="h-4 w-4 text-[var(--accent)]" />
              KMS solvency proofs
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Attest future payroll coverage on-chain without decrypting reserves.
            </p>
          </div>
        </section>
      </main>

      <footer className="relative z-10 max-w-6xl w-full mx-auto text-xs font-mono-num text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2">
        <span>
          Vault {ADDRESSES.signetVault.slice(0, 10)}...{ADDRESSES.signetVault.slice(-6)}
        </span>
        <span>ERC-7984 · EIP-712 · KMS</span>
      </footer>
    </div>
  );
}
