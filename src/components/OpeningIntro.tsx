import { useEffect, useRef, useState } from 'react';

interface OpeningIntroProps {
  active: boolean;
  onComplete: () => void;
}

const INTRO_HOLD_MS = 950;
const INTRO_EXIT_MS = 400;

export function OpeningIntro({ active, onComplete }: OpeningIntroProps) {
  const [exiting, setExiting] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const exitStartedRef = useRef(false);
  const completedRef = useRef(false);
  const holdTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const onCompleteRef = useRef(onComplete);

  onCompleteRef.current = onComplete;

  const triggerExit = () => {
    if (exitStartedRef.current || completedRef.current) return;
    exitStartedRef.current = true;
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setExiting(true);
    exitTimerRef.current = window.setTimeout(() => {
      if (completedRef.current) return;
      completedRef.current = true;
      onCompleteRef.current();
    }, INTRO_EXIT_MS);
  };

  useEffect(() => {
    if (!active) {
      setExiting(false);
      exitStartedRef.current = false;
      completedRef.current = false;
      return;
    }

    setExiting(false);
    exitStartedRef.current = false;
    completedRef.current = false;
    containerRef.current?.focus();

    holdTimerRef.current = window.setTimeout(triggerExit, INTRO_HOLD_MS);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [active]);

  if (!active) return null;

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className={`fullscreen-intro ${exiting ? 'is-exiting' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Fourfold opening screen"
      onClick={triggerExit}
    >
      {/* Architectural 4-Arm Ludo Crossroad Grid */}
      <div className="intro-crossroads" aria-hidden="true">
        <span className="intro-arm intro-arm--left" />
        <span className="intro-arm intro-arm--top" />
        <span className="intro-arm intro-arm--right" />
        <span className="intro-arm intro-arm--bottom" />
      </div>

      <div className="intro-center">
        {/* Clean 4-Color Geometric Home Diamond Mark */}
        <div className="intro-mark" aria-hidden="true">
          <svg viewBox="0 0 100 100" width="100%" height="100%">
            <polygon points="0,0 50,50 0,100" fill="var(--red)" />
            <polygon points="0,0 100,0 50,50" fill="var(--blue)" />
            <polygon points="100,0 100,100 50,50" fill="var(--yellow-bright)" />
            <polygon points="0,100 50,50 100,100" fill="var(--green)" />
            <line x1="0" y1="0" x2="100" y2="100" stroke="var(--bg-table)" strokeWidth="3.5" />
            <line x1="100" y1="0" x2="0" y2="100" stroke="var(--bg-table)" strokeWidth="3.5" />
            <circle cx="50" cy="50" r="14" fill="var(--card-border)" />
          </svg>
        </div>

        <div className="intro-wordmark">
          <h2 className="intro-title">FOURFOLD</h2>
          <p className="intro-kicker">LUDO &times; UNO</p>
        </div>
      </div>

      <button
        type="button"
        className="intro-tap-hint"
        aria-label="Skip intro"
        onClick={(e) => {
          e.stopPropagation();
          triggerExit();
        }}
      >
        Tap to enter
      </button>
    </div>
  );
}
