import { useEffect, useRef, useState } from 'react';
import type { Hex } from 'viem';
import {
  SignetMark,
  KeyIcon,
  ShieldIcon,
  StreamsIcon,
  VaultIcon,
  LockIcon,
  UnlockIcon,
} from './Icons';
import { ADDRESSES, SIGNET_VAULT_ABI } from '../lib/contracts';
import { readClient } from '../lib/signetClient';

interface LandingGateProps {
  connecting: boolean;
  onConnect: () => void;
  onEnterReadOnly: () => void;
}

interface Star {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
  accent: boolean;
}

interface OrbitNode {
  theta: number;
  phi: number;
  radius: number;
  speed: number;
  size: number;
  accent: boolean;
}

interface LiveStats {
  vaultHandle: string;
  streams: number;
  proofs: number;
  loaded: boolean;
}

type PreviewMode = 'sealed' | 'plaintext' | 'attested';

const PREVIEW_MODES: readonly { id: PreviewMode; label: string }[] = [
  { id: 'sealed', label: 'On-chain' },
  { id: 'plaintext', label: 'EIP-712' },
  { id: 'attested', label: 'KMS Proof' },
];

const HEX_CHARS = '0123456789abcdef';

function shortHandle(h: string) {
  if (!h || h.length < 18) return '0x00000000...000000';
  return `${h.slice(0, 10)}...${h.slice(-6)}`;
}

export function LandingGate({
  connecting,
  onConnect,
  onEnterReadOnly,
}: LandingGateProps) {
  const starCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const coreCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef({
    x: -9999,
    y: -9999,
    nx: 0,
    ny: 0,
    active: false,
  });

  const [stats, setStats] = useState<LiveStats>({
    vaultHandle: '0x00000000...000000',
    streams: 0,
    proofs: 0,
    loaded: false,
  });
  const [displayHandle, setDisplayHandle] = useState('0x••••••••...••••••');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('sealed');
  const [swapping, setSwapping] = useState(false);

  const previewModeRef = useRef<PreviewMode>('sealed');
  const swapTimerRef = useRef<number | null>(null);

  const handleSelectMode = (next: PreviewMode) => {
    if (next === previewMode) return;
    setSwapping(true);
    if (swapTimerRef.current) window.clearTimeout(swapTimerRef.current);
    swapTimerRef.current = window.setTimeout(() => {
      setPreviewMode(next);
      previewModeRef.current = next;
      setSwapping(false);
    }, 95);
  };

  useEffect(() => {
    return () => {
      if (swapTimerRef.current) window.clearTimeout(swapTimerRef.current);
    };
  }, []);

  // 1. Fetch live SignetVault telemetry on mount
  useEffect(() => {
    let cancelled = false;
    async function fetchTelemetry() {
      const [handlesRes, empsRes, proofsRes] = await Promise.allSettled([
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getTreasuryHandles',
        }),
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getEmployees',
        }),
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'nextRunwayProofId',
        }),
      ]);

      if (cancelled) return;

      const vaultHandle =
        handlesRes.status === 'fulfilled'
          ? shortHandle((handlesRes.value as readonly [Hex, Hex, Hex, Hex])[0])
          : '0x19841c19...610500';
      const streams =
        empsRes.status === 'fulfilled'
          ? (empsRes.value as readonly string[]).length
          : 0;
      const proofs =
        proofsRes.status === 'fulfilled'
          ? Number(proofsRes.value as bigint)
          : 0;

      setStats({ vaultHandle, streams, proofs, loaded: true });
    }
    fetchTelemetry();
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Cipher-scramble decode animation when the live handle arrives
  useEffect(() => {
    if (!stats.loaded) return;
    const target = stats.vaultHandle;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setDisplayHandle(target);
      return;
    }

    let frame = 0;
    const totalFrames = 18;
    const timer = window.setInterval(() => {
      frame += 1;
      const lockedCount = Math.floor((frame / totalFrames) * target.length);
      let out = '';
      for (let i = 0; i < target.length; i++) {
        if (i < lockedCount || target[i] === 'x' || target[i] === '.') {
          out += target[i];
        } else {
          out += HEX_CHARS[(i * 7 + frame * 3) % HEX_CHARS.length];
        }
      }
      setDisplayHandle(out);
      if (frame >= totalFrames) {
        setDisplayHandle(target);
        window.clearInterval(timer);
      }
    }, 28);

    return () => window.clearInterval(timer);
  }, [stats.loaded, stats.vaultHandle]);

  // 3. Background Starfield + Touch Constellation Links
  useEffect(() => {
    const canvas = starCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let stars: Star[] = [];
    let lastTime = performance.now();

    const buildStars = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      width = Math.max(rect.width, 1);
      height = Math.max(rect.height, 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const starCount = width < 768 ? 140 : 250;
      stars = Array.from({ length: starCount }, (_, i) => {
        const layer = i % 9 === 0 ? 2 : i % 3 === 0 ? 1 : 0;
        const speed = layer === 2 ? 24 : layer === 1 ? 12 : 5.5;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: -speed * (0.7 + Math.random() * 0.45),
          vy: -speed * (0.2 + Math.random() * 0.25),
          size: layer === 2 ? 2.3 : layer === 1 ? 1.65 : 1.1,
          baseAlpha: layer === 2 ? 0.9 : layer === 1 ? 0.62 : 0.36,
          twinkleSpeed: 0.0018 + Math.random() * 0.003,
          twinklePhase: Math.random() * Math.PI * 2,
          accent: i % 7 === 0,
        };
      });
    };

    const render = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);
      const { x: px, y: py, active } = pointerRef.current;
      const linkRadius = 135;
      const nearPointer: Star[] = [];

      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        if (!reducedMotion) {
          s.x += s.vx * dt;
          s.y += s.vy * dt;

          if (active) {
            const dx = s.x - px;
            const dy = s.y - py;
            const dist = Math.hypot(dx, dy);
            if (dist < linkRadius) {
              nearPointer.push(s);
              if (dist > 0.001) {
                const push = (1 - dist / linkRadius) * 40 * dt;
                s.x += (dx / dist) * push;
                s.y += (dy / dist) * push;
              }
            }
          }

          if (s.x < -4) s.x = width + 4;
          if (s.x > width + 4) s.x = -4;
          if (s.y < -4) s.y = height + 4;
          if (s.y > height + 4) s.y = -4;
        }

        const twinkle = reducedMotion
          ? 1
          : 0.7 + 0.3 * Math.sin(now * s.twinkleSpeed + s.twinklePhase);
        const alpha = Math.min(1, s.baseAlpha * twinkle);

        ctx.fillStyle = s.accent
          ? `rgba(56, 189, 248, ${alpha})`
          : `rgba(237, 242, 247, ${alpha})`;
        ctx.fillRect(s.x, s.y, s.size, s.size);
      }

      if (active && nearPointer.length > 1) {
        ctx.lineWidth = 0.85;
        for (let i = 0; i < nearPointer.length; i++) {
          const a = nearPointer[i];
          const dPtr = Math.hypot(a.x - px, a.y - py);
          const ptrAlpha = (1 - dPtr / linkRadius) * 0.35;
          ctx.strokeStyle = `rgba(56, 189, 248, ${ptrAlpha})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(px, py);
          ctx.stroke();

          for (let j = i + 1; j < nearPointer.length; j++) {
            const b = nearPointer[j];
            const d = Math.hypot(a.x - b.x, a.y - b.y);
            if (d < 85) {
              ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - d / 85) * 0.22})`;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }
        }
      }
    };

    buildStars();
    render(performance.now());

    const loop = (now: number) => {
      render(now);
      rafId = window.requestAnimationFrame(loop);
    };

    if (!reducedMotion) {
      rafId = window.requestAnimationFrame(loop);
    }

    const onResize = () => {
      buildStars();
      if (reducedMotion) render(performance.now());
    };

    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // 4. State-Linked 3D Rotating Signet Enclave Core
  useEffect(() => {
    const canvas = coreCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let lastTime = performance.now();
    let rotY = 0.4;
    let rotX = 0.35;

    // Smoothly interpolated morph state driven by previewModeRef
    let outerMorph = 1.0;
    let innerMorph = 0.44;
    let orbitMorph = 1.0;
    let okBlend = 0;

    const baseOuter: [number, number, number][] = [];
    const baseInner: [number, number, number][] = [
      [0, -1, 0],
      [0, 1, 0],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    const hexEdges: [number, number][] = [];
    const hOuter = 0.56;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      baseOuter.push([Math.cos(a), -hOuter, Math.sin(a)]);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      baseOuter.push([Math.cos(a), hOuter, Math.sin(a)]);
    }

    for (let i = 0; i < 6; i++) {
      const next = (i + 1) % 6;
      hexEdges.push([i, next]);
      hexEdges.push([i + 6, next + 6]);
      hexEdges.push([i, i + 6]);
    }
    const eq = [14, 16, 15, 17];
    for (let i = 0; i < 4; i++) {
      hexEdges.push([12, eq[i]]);
      hexEdges.push([13, eq[i]]);
      hexEdges.push([eq[i], eq[(i + 1) % 4]]);
    }

    const orbitNodes: OrbitNode[] = Array.from({ length: 72 }, (_, i) => ({
      theta: (i / 72) * Math.PI * 2,
      phi: Math.acos(1 - (2 * (i + 0.5)) / 72),
      radius: 1.24 + (i % 5) * 0.12,
      speed: 0.24 + (i % 4) * 0.09,
      size: i % 5 === 0 ? 2.5 : 1.55,
      accent: i % 3 === 0,
    }));

    const resizeCore = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      width = Math.max(rect.width, 1);
      height = Math.max(rect.height, 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const project3D = (
      x: number,
      y: number,
      z: number,
      cx: number,
      cy: number,
      scale: number,
      cosY: number,
      sinY: number,
      cosX: number,
      sinX: number,
    ) => {
      const rx = x * cosY - z * sinY;
      const rz1 = x * sinY + z * cosY;
      const ry = y * cosX - rz1 * sinX;
      const rz = y * sinX + rz1 * cosX;
      const fov = 3.6;
      const persp = fov / (fov + rz + 1.4);
      return {
        x: cx + rx * scale * persp,
        y: cy + ry * scale * persp,
        z: rz,
        persp,
      };
    };

    const renderCore = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);
      const { nx, ny, active } = pointerRef.current;
      const mode = previewModeRef.current;

      const targetOuter = mode === 'plaintext' ? 1.15 : mode === 'attested' ? 0.96 : 1.0;
      const targetInner = mode === 'plaintext' ? 0.64 : mode === 'attested' ? 0.52 : 0.44;
      const targetOrbit = mode === 'plaintext' ? 1.18 : mode === 'attested' ? 0.92 : 1.0;
      const targetOk = mode === 'attested' ? 1 : 0;

      const lerp = reducedMotion ? 1 : Math.min(1, dt * 7);
      outerMorph += (targetOuter - outerMorph) * lerp;
      innerMorph += (targetInner - innerMorph) * lerp;
      orbitMorph += (targetOrbit - orbitMorph) * lerp;
      okBlend += (targetOk - okBlend) * lerp;

      if (!reducedMotion) {
        const spin = mode === 'attested' ? 0.24 : mode === 'plaintext' ? 0.52 : 0.38;
        rotY += dt * spin;
        const targetRotX = active ? 0.35 + ny * 0.45 : 0.35 + Math.sin(now * 0.0006) * 0.14;
        rotX += (targetRotX - rotX) * 0.06;
        if (active) rotY += nx * dt * 0.45;
      }

      const cx = width * 0.5;
      const cy = height * 0.5;
      const scale = Math.min(width, height) * 0.38;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      // Blend accent RGB from glacier cyan (56, 189, 248) to verified emerald (52, 211, 153)
      const accR = Math.round(56 + (52 - 56) * okBlend);
      const accG = Math.round(189 + (211 - 189) * okBlend);
      const accB = Math.round(248 + (153 - 248) * okBlend);

      const projected = [
        ...baseOuter.map(([x, y, z]) =>
          project3D(x * outerMorph, y * outerMorph, z * outerMorph, cx, cy, scale, cosY, sinY, cosX, sinX),
        ),
        ...baseInner.map(([x, y, z]) =>
          project3D(x * innerMorph, y * innerMorph, z * innerMorph, cx, cy, scale, cosY, sinY, cosX, sinX),
        ),
      ];

      for (let i = 0; i < hexEdges.length; i++) {
        const [aIdx, bIdx] = hexEdges[i];
        const a = projected[aIdx];
        const b = projected[bIdx];
        const isInner = aIdx >= 12 || bIdx >= 12;
        const depthAlpha = Math.max(0.22, Math.min(0.95, 0.64 - (a.z + b.z) * 0.18));

        ctx.strokeStyle = isInner
          ? `rgba(${accR}, ${accG}, ${accB}, ${depthAlpha})`
          : `rgba(148, 163, 184, ${depthAlpha * 0.78})`;
        ctx.lineWidth = isInner ? 1.6 : 1.15;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }

      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        const isInner = i >= 12;
        ctx.fillStyle = isInner
          ? `rgba(${accR}, ${accG}, ${accB}, 0.95)`
          : 'rgba(237, 242, 247, 0.85)';
        const r = isInner ? 2.6 : 2.0;
        ctx.fillRect(p.x - r / 2, p.y - r / 2, r, r);
      }

      for (let i = 0; i < orbitNodes.length; i++) {
        const n = orbitNodes[i];
        const angle = reducedMotion ? n.theta : n.theta + now * 0.00045 * n.speed;
        const rad = n.radius * orbitMorph;
        const ox = Math.sin(n.phi) * Math.cos(angle) * rad;
        const oy = Math.cos(n.phi) * rad * 0.72;
        const oz = Math.sin(n.phi) * Math.sin(angle) * rad;
        const p = project3D(ox, oy, oz, cx, cy, scale, cosY, sinY, cosX, sinX);
        const alpha = Math.max(0.2, Math.min(0.95, 0.58 - p.z * 0.25));

        ctx.fillStyle = n.accent
          ? `rgba(${accR}, ${accG}, ${accB}, ${alpha})`
          : `rgba(226, 232, 240, ${alpha * 0.82})`;
        const sz = n.size * p.persp;
        ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
      }
    };

    resizeCore();
    renderCore(performance.now());

    const loop = (now: number) => {
      renderCore(now);
      rafId = window.requestAnimationFrame(loop);
    };

    if (!reducedMotion) {
      rafId = window.requestAnimationFrame(loop);
    }

    const onResize = () => {
      resizeCore();
      if (reducedMotion) renderCore(performance.now());
    };

    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointerRef.current = {
      x,
      y,
      nx: (x / Math.max(rect.width, 1)) * 2 - 1,
      ny: (y / Math.max(rect.height, 1)) * 2 - 1,
      active: true,
    };
  };

  const handlePointerLeave = () => {
    pointerRef.current.active = false;
  };

  const activeModeIndex = PREVIEW_MODES.findIndex((m) => m.id === previewMode);

  return (
    <div
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative min-h-dvh overflow-hidden bg-[var(--bg)] text-[var(--text)] flex flex-col px-4 md:px-10 py-6"
    >
      {/* Full-bleed Starfield */}
      <canvas
        ref={starCanvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />

      {/* Top Bar (Demoted secondary CTA so Hero CTA owns the primary focus) */}
      <header className="anim-rise relative z-10 max-w-6xl w-full mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <SignetMark className="h-8 w-8 shrink-0" />
          <div>
            <div className="text-base font-semibold tracking-tight">Signet</div>
            <div className="text-xs font-mono-num text-[var(--text-muted)] flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" />
              BNB Chain / FHEVM
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={connecting}
          onClick={onConnect}
          className="btn btn-secondary"
        >
          <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
          {connecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      </header>

      {/* Hero + State-Linked 3D Core + Unified Instrument Console */}
      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto py-8 md:py-12 flex flex-col justify-center gap-8">
        <section className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          <div className="md:col-span-7 space-y-5 order-2 md:order-1">
            <h1 className="anim-rise anim-delay-1 text-4xl sm:text-6xl md:text-7xl font-semibold tracking-[-0.03em] leading-[0.98] [text-wrap:balance]">
              Pay in silence.
              <span className="block text-[var(--accent)]">Prove solvency.</span>
            </h1>

            <p className="anim-rise anim-delay-2 text-sm sm:text-base md:text-lg text-[var(--text-muted)] max-w-[52ch] [text-wrap:pretty]">
              Signet runs confidential payroll on BNB Chain using Zama FHEVM. Treasury reserves, per-second salaries, tax withholding, and paystubs stay encrypted on-chain while auditors verify KMS-signed runway proofs.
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
          </div>

          {/* Dedicated State-Linked 3D Enclave Core */}
          <div className="md:col-span-5 order-1 md:order-2 flex items-center justify-center">
            <canvas
              ref={coreCanvasRef}
              aria-hidden="true"
              className="w-full max-w-[300px] sm:max-w-[340px] md:max-w-[400px] aspect-square"
            />
          </div>
        </section>

        {/* Live On-Chain Enclave Strip */}
        <div className="anim-rise anim-delay-3 well px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono-num">
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-muted)]">Reserve handle</span>
            <span className="text-[var(--text)]">{displayHandle}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-muted)]">Streams</span>
            <span className="text-[var(--text)]">{stats.streams} active</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-muted)]">KMS proofs</span>
            <span className="text-[var(--ok)]">{stats.proofs} verified</span>
          </div>
        </div>

        {/* Unified Instrument Console */}
        <section className="anim-rise anim-delay-4 panel p-5 md:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left: Protocol Index (Neutral icons, accent reserved for primary focus) */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3">
              <VaultIcon className="h-5 w-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-[var(--text)]">
                  Shielded treasury
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Wrap USDC into ERC-7984 cUSDC and fund SignetVault with client-encrypted deposits.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <StreamsIcon className="h-5 w-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-[var(--text)]">
                  Private salary streams
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Encrypt rates, tax withholding, and caps on-chain; employees decrypt locally with EIP-712 permits.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <ShieldIcon className="h-5 w-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-[var(--text)]">
                  KMS solvency proofs
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Prove 30-day payroll runway on-chain without revealing treasury balances or headcount cost.
                </p>
              </div>
            </div>
          </div>

          {/* Right: Interactive Cipher Preview with Sliding Segmented Control */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-[var(--text)]">
                  Interactive cipher preview
                </div>
                <span className="text-xs font-mono-num text-[var(--text-muted)]">
                  {previewMode === 'sealed' && 'State: Sealed'}
                  {previewMode === 'plaintext' && 'State: Decrypted'}
                  {previewMode === 'attested' && 'State: Verified'}
                </span>
              </div>

              <div className="seg-track" role="tablist" aria-label="Cipher state preview">
                <div
                  className="seg-pill"
                  style={{ transform: `translateX(${activeModeIndex * 100}%)` }}
                />
                {PREVIEW_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={previewMode === m.id}
                    data-active={previewMode === m.id}
                    onClick={() => handleSelectMode(m.id)}
                    className="seg-btn"
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              className="well p-4 font-mono-num text-xs space-y-2.5 cipher-readout"
              data-swapping={swapping ? 'true' : 'false'}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Treasury reserve</span>
                <span className="inline-flex items-center gap-1.5 text-[var(--text)]">
                  {previewMode === 'plaintext' ? (
                    <>
                      <UnlockIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                      142,500.00 cUSDC
                    </>
                  ) : (
                    <>
                      <LockIcon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      {displayHandle}
                    </>
                  )}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Stream rate</span>
                <span className="text-[var(--text)]">
                  {previewMode === 'plaintext'
                    ? '3,200 µ/s (20% tax)'
                    : 'euint64(0x84c1...a5c9)'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">30-day runway</span>
                {previewMode === 'attested' ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--ok)] font-medium">
                    <ShieldIcon className="h-3.5 w-3.5" />
                    Verified solvent (KMS)
                  </span>
                ) : (
                  <span className="text-[var(--text-muted)]">
                    {previewMode === 'plaintext' ? 'Covered (4.8 months)' : 'ebool(sealed)'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="relative z-10 mt-auto max-w-6xl w-full mx-auto pt-4 text-xs font-mono-num text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2">
        <span>
          Vault {ADDRESSES.signetVault.slice(0, 10)}...{ADDRESSES.signetVault.slice(-6)}
        </span>
        <span>ERC-7984 / EIP-712 / KMS</span>
      </footer>
    </div>
  );
}
