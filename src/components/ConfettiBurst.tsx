import { useEffect, useRef } from 'react';

interface ConfettiBurstProps {
  active: boolean;
}

const CONFETTI_COLORS = ['#cf2e24', '#1c5ed1', '#f2b418', '#147a4b', '#ffffff'];

export function ConfettiBurst({ active }: ConfettiBurstProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    if (
      typeof document !== 'undefined' &&
      document.documentElement.dataset.reduceMotion === 'true'
    ) {
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const particles = Array.from({ length: 110 }, (_, idx) => {
      const fromLeft = idx % 2 === 0;
      return {
        x: fromLeft ? width * (0.2 + Math.random() * 0.25) : width * (0.55 + Math.random() * 0.25),
        y: height * (0.18 + Math.random() * 0.16),
        vx: (Math.random() - 0.5) * 9.5 + (fromLeft ? 1.4 : -1.4),
        vy: -(4 + Math.random() * 7),
        w: 7 + Math.random() * 6,
        h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.24,
        color: CONFETTI_COLORS[idx % CONFETTI_COLORS.length],
        life: 1,
      };
    });

    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, width, height);

      let alive = false;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.21;
        p.vx *= 0.992;
        p.rot += p.vRot;
        if (elapsed > 2100) {
          p.life = Math.max(0, p.life - 0.025);
        }
        if (p.y < height + 40 && p.life > 0.02) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = p.life;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        }
      }

      if (alive && elapsed < 3800) {
        animId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    animId = window.requestAnimationFrame(tick);
    return () => {
      if (animId) window.cancelAnimationFrame(animId);
    };
  }, [active]);

  if (!active) return null;
  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />;
}
