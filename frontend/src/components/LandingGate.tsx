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
  XIcon,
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
const LINE_1_TARGET = 'Pay in silence.';
const LINE_2_TARGET = 'Prove solvency.';

function shortHandle(h: string) {
  if (!h || h.length < 18) return '0x00000000...000000';
  return `${h.slice(0, 10)}...${h.slice(-6)}`;
}

// Dual-face cipher decode: returns locked plaintext + undecoded hex tail
function useDualCipherDecode(target: string, delayMs: number, durationMs: number) {
  const [parts, setParts] = useState({ locked: target, scrambled: '' });

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setParts({ locked: target, scrambled: '' });
      return;
    }

    let rafId = 0;
    let startTime = 0;

    const buildParts = (progress: number) => {
      const lockedCount = Math.floor(progress * target.length);
      const locked = target.slice(0, lockedCount);
      let scrambled = '';
      const step = Math.floor((progress * durationMs) / 55);
      for (let i = lockedCount; i < target.length; i++) {
        const ch = target[i];
        if (ch === ' ' || ch === '.') {
          scrambled += ch;
        } else {
          scrambled += HEX_CHARS[(step + i * 7) % HEX_CHARS.length];
        }
      }
      return { locked, scrambled };
    };

    setParts(buildParts(0));

    const timer = window.setTimeout(() => {
      startTime = performance.now();
      const tick = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        if (progress >= 1) {
          setParts({ locked: target, scrambled: '' });
          return;
        }
        setParts(buildParts(progress));
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(rafId);
    };
  }, [target, delayMs, durationMs]);

  return parts;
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

  // 3D Core drag-inertia & shockwave refs
  const coreSpinRef = useRef({
    dragging: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
    velY: 0,
    velX: 0,
  });
  const shockwaveRef = useRef(0);

  const line1 = useDualCipherDecode(LINE_1_TARGET, 220, 900);
  const line2 = useDualCipherDecode(LINE_2_TARGET, 680, 950);

  const [stats, setStats] = useState<LiveStats>({
    vaultHandle: '0x00000000...000000',
    streams: 0,
    proofs: 0,
    loaded: false,
  });
  const [displayHandle, setDisplayHandle] = useState('0x••••••••...••••••');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('sealed');
  const [swapping, setSwapping] = useState(false);
  const [copiedVault, setCopiedVault] = useState(false);
  const [elapsedDeci, setElapsedDeci] = useState(0);

  const previewModeRef = useRef<PreviewMode>('sealed');
  const swapTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const handleSelectMode = (next: PreviewMode) => {
    if (next === previewMode) return;
    setSwapping(true);
    shockwaveRef.current = 1;
    if (swapTimerRef.current) window.clearTimeout(swapTimerRef.current);
    swapTimerRef.current = window.setTimeout(() => {
      setPreviewMode(next);
      previewModeRef.current = next;
      setSwapping(false);
    }, 95);
  };

  const handleCycleCore = () => {
    const idx = PREVIEW_MODES.findIndex((m) => m.id === previewMode);
    const next = PREVIEW_MODES[(idx + 1) % PREVIEW_MODES.length].id;
    handleSelectMode(next);
  };

  const handleCopyVault = async () => {
    try {
      await navigator.clipboard.writeText(ADDRESSES.signetVault);
      setCopiedVault(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedVault(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  // Live 100ms ticker for per-second accrual preview
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const id = window.setInterval(() => {
      setElapsedDeci((n) => n + 1);
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      if (swapTimerRef.current) window.clearTimeout(swapTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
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

  // 2. Cipher-scramble decode synced with the telemetry wipe
  useEffect(() => {
    if (!stats.loaded) return;
    const target = stats.vaultHandle;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setDisplayHandle(target);
      return;
    }

    let frame = 0;
    const totalFrames = 20;
    let timer = 0;

    const startDelay = window.setTimeout(() => {
      timer = window.setInterval(() => {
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
    }, 1520);

    return () => {
      window.clearTimeout(startDelay);
      window.clearInterval(timer);
    };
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

  // 4. Flick-to-Spin 3D Signet Enclave Core + Coordinate Ring + State Shockwave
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

    const ringSegments = 40;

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
      const spinState = coreSpinRef.current;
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
        if (!spinState.dragging) {
          const baseSpin = mode === 'attested' ? 0.24 : mode === 'plaintext' ? 0.52 : 0.38;
          rotY += (baseSpin + spinState.velY) * dt;
          rotX += spinState.velX * dt;
          // Smooth inertia damping
          spinState.velY *= Math.pow(0.08, dt);
          spinState.velX *= Math.pow(0.08, dt);
          const targetRotX = active ? 0.35 + ny * 0.4 : 0.35 + Math.sin(now * 0.0006) * 0.14;
          rotX += (targetRotX - rotX) * 0.05;
          if (active && Math.abs(spinState.velY) < 0.05) {
            rotY += nx * dt * 0.35;
          }
        }
      }

      const cx = width * 0.5;
      const cy = height * 0.5;
      const scale = Math.min(width, height) * 0.43;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      const accR = Math.round(56 + (52 - 56) * okBlend);
      const accG = Math.round(189 + (211 - 189) * okBlend);
      const accB = Math.round(248 + (153 - 248) * okBlend);

      // Subtle tilted coordinate ring around the prism
      const ringRadius = 1.38 * outerMorph;
      const ringTilt = 0.42;
      const cosT = Math.cos(ringTilt);
      const sinT = Math.sin(ringTilt);
      ctx.beginPath();
      for (let i = 0; i <= ringSegments; i++) {
        const a = (i / ringSegments) * Math.PI * 2 + (reducedMotion ? 0 : now * 0.00018);
        const rx = Math.cos(a) * ringRadius;
        const ry = Math.sin(a) * ringRadius * sinT;
        const rz = Math.sin(a) * ringRadius * cosT;
        const p = project3D(rx, ry, rz, cx, cy, scale, cosY, sinY, cosX, sinX);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = `rgba(${accR}, ${accG}, ${accB}, 0.22)`;
      ctx.lineWidth = 1;
      ctx.stroke();

      // State-change shockwave ring
      if (shockwaveRef.current > 0.01 && !reducedMotion) {
        const progress = 1 - shockwaveRef.current;
        const waveR = scale * (0.28 + progress * 1.15);
        ctx.strokeStyle = `rgba(${accR}, ${accG}, ${accB}, ${shockwaveRef.current * 0.65})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, waveR, 0, Math.PI * 2);
        ctx.stroke();
        shockwaveRef.current = Math.max(0, shockwaveRef.current - dt * 1.9);
      }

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
        const depthAlpha = Math.max(0.24, Math.min(0.95, 0.66 - (a.z + b.z) * 0.18));

        ctx.strokeStyle = isInner
          ? `rgba(${accR}, ${accG}, ${accB}, ${depthAlpha})`
          : `rgba(148, 163, 184, ${depthAlpha * 0.8})`;
        ctx.lineWidth = isInner ? 1.65 : 1.15;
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
        const r = isInner ? 2.7 : 2.1;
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

  // Drag-to-spin vs Tap-to-cycle handlers on the 3D Core
  const handleCorePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const s = coreSpinRef.current;
    s.dragging = true;
    s.pointerId = e.pointerId;
    s.startX = e.clientX;
    s.startY = e.clientY;
    s.lastX = e.clientX;
    s.lastY = e.clientY;
    s.moved = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCorePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const s = coreSpinRef.current;
    if (!s.dragging || s.pointerId !== e.pointerId) return;
    const dx = e.clientX - s.lastX;
    const dy = e.clientY - s.lastY;
    s.lastX = e.clientX;
    s.lastY = e.clientY;
    if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) > 8) {
      s.moved = true;
    }
    s.velY = dx * 0.22;
    s.velX = dy * 0.14;
  };

  const handleCorePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const s = coreSpinRef.current;
    if (!s.dragging || s.pointerId !== e.pointerId) return;
    s.dragging = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!s.moved) {
      handleCycleCore();
    }
  };

  const activeModeIndex = PREVIEW_MODES.findIndex((m) => m.id === previewMode);

  // Live preview values
  const liveAccrued = (4182.4 + elapsedDeci * 0.0032).toLocaleString('en-US', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  });
  const secTick = Math.floor(elapsedDeci / 10);
  const rollingHex = `${HEX_CHARS[(secTick * 5 + 3) % 16]}${HEX_CHARS[(secTick * 11 + 9) % 16]}${HEX_CHARS[(secTick * 7 + 1) % 16]}${HEX_CHARS[(secTick * 13 + 4) % 16]}`;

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

      {/* Static Top Bar (Frame-1 Anchor) */}
      <header className="relative z-10 max-w-6xl w-full mx-auto flex items-center justify-between gap-4">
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
          className="btn btn-secondary min-h-[44px] whitespace-nowrap cursor-pointer"
        >
          <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
          {connecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      </header>

      {/* Hero + Interactive 3D Core + Unified Instrument Console + Architecture Bus */}
      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto py-8 md:py-10 flex flex-col justify-center gap-7">
        <section className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          <div className="md:col-span-7 space-y-5 order-2 md:order-1">
            <h1
              aria-label="Pay in silence. Prove solvency."
              className="text-4xl sm:text-6xl md:text-7xl font-semibold tracking-[-0.03em] leading-[1.06]"
            >
              <span className="relative block seq-line-1" aria-hidden="true">
                <span className="invisible select-none">{LINE_1_TARGET}</span>
                <span className="absolute inset-0 whitespace-nowrap">
                  <span>{line1.locked}</span>
                  {line1.scrambled && (
                    <span className="font-mono-num font-normal opacity-45">
                      {line1.scrambled}
                    </span>
                  )}
                </span>
              </span>
              <span className="relative block seq-line-2 text-[var(--accent)]" aria-hidden="true">
                <span className="invisible select-none">{LINE_2_TARGET}</span>
                <span className="absolute inset-0 whitespace-nowrap">
                  <span>{line2.locked}</span>
                  {line2.scrambled && (
                    <span className="font-mono-num font-normal opacity-45">
                      {line2.scrambled}
                    </span>
                  )}
                </span>
              </span>
            </h1>

            <p className="seq-copy text-sm sm:text-base md:text-lg text-[var(--text-muted)] max-w-[52ch] [text-wrap:pretty]">
              Signet runs confidential payroll on BNB Chain using Zama FHEVM. Treasury reserves, per-second salaries, tax withholding, and paystubs stay encrypted on-chain while auditors verify KMS-signed runway proofs.
            </p>

            <div className="seq-cta flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={connecting}
                onClick={onConnect}
                className="btn btn-primary px-6 min-h-[44px] w-full sm:w-auto whitespace-nowrap cursor-pointer"
              >
                <KeyIcon className="h-4 w-4" />
                {connecting ? 'Connecting wallet…' : 'Connect wallet to enter'}
              </button>

              <button
                type="button"
                onClick={onEnterReadOnly}
                className="btn btn-secondary px-5 min-h-[44px] w-full sm:w-auto whitespace-nowrap cursor-pointer"
              >
                Enter read-only vault
              </button>
            </div>
          </div>

          {/* Interactive Flick-to-Spin / Tap-to-Cycle 3D Enclave Core */}
          <div className="seq-core md:col-span-5 order-1 md:order-2 flex flex-col items-center justify-center">
            <button
              type="button"
              onPointerDown={handleCorePointerDown}
              onPointerMove={handleCorePointerMove}
              onPointerUp={handleCorePointerUp}
              onPointerCancel={handleCorePointerUp}
              aria-label="Drag to spin or tap to cycle enclave cipher state"
              className="w-full max-w-[330px] sm:max-w-[380px] md:max-w-[440px] aspect-square cursor-grab active:cursor-grabbing touch-none bg-transparent border-0 p-0 focus-visible:outline-2 focus-visible:outline-[var(--accent)] rounded-full"
            >
              <canvas
                ref={coreCanvasRef}
                aria-hidden="true"
                className="w-full h-full block"
              />
            </button>
          </div>
        </section>

        {/* Live On-Chain Enclave Strip (Clip-Path Scan Wipe) */}
        <div className="seq-strip well px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono-num tabular-nums">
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

        {/* Unified Instrument Console (Single entrance, no child staggers) */}
        <section className="seq-console panel p-5 md:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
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
              className="well p-4 font-mono-num tabular-nums text-xs space-y-2.5 cipher-readout"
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
                <span className="text-[var(--text-muted)]">Accrued stream</span>
                <span className="text-[var(--text)]">
                  {previewMode === 'plaintext'
                    ? `${liveAccrued} cUSDC`
                    : `euint64(0x84c1...${rollingHex})`}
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

        {/* Compact 3-Stage Architecture Bus */}
        <section
          aria-label="Signet protocol flow"
          className="seq-console grid grid-cols-[auto_1fr_auto_1fr_auto] items-center gap-2 sm:gap-3 px-0.5 text-[11px] sm:text-xs font-mono-num text-[var(--text-muted)]"
        >
          <div className="well px-2.5 sm:px-3 py-2 whitespace-nowrap text-[var(--text)]">Wrap cUSDC</div>
          <div className="bus-rail" aria-hidden="true">
            <div className="bus-pulse" />
          </div>
          <div className="well px-2.5 sm:px-3 py-2 whitespace-nowrap text-[var(--text)]">Stream euint64</div>
          <div className="bus-rail" aria-hidden="true">
            <div className="bus-pulse bus-pulse-delay" />
          </div>
          <div className="well px-2.5 sm:px-3 py-2 whitespace-nowrap text-[var(--ok)]">Attest KMS</div>
        </section>
      </main>

      {/* Static Footer with One-Tap Vault Copy */}
      <footer className="relative z-10 mt-auto max-w-6xl w-full mx-auto pt-4 text-xs font-mono-num text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleCopyVault}
          className="min-h-[44px] inline-flex items-center gap-2 bg-transparent border-0 p-0 text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer transition-colors"
        >
          <span>
            Vault {ADDRESSES.signetVault.slice(0, 10)}...{ADDRESSES.signetVault.slice(-6)}
          </span>
          <span className={copiedVault ? 'text-[var(--ok)]' : 'text-[var(--text-muted)]'}>
            {copiedVault ? 'Copied' : 'Copy'}
          </span>
        </button>
        <div className="flex items-center gap-4">
          <span>ERC-7984 / EIP-712 / KMS</span>
          <a
            href="https://x.com/signetdotfun"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Signet on X"
            className="btn btn-secondary min-h-[48px] min-w-[48px] px-0 inline-flex items-center justify-center text-[var(--text)]"
          >
            <XIcon className="h-6 w-6" />
          </a>
        </div>
      </footer>
    </div>
  );
}
