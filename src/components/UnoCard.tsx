import { memo, useRef, type CSSProperties } from 'react';
import type { Card, GameMode } from '../types';

interface UnoCardProps {
  card: Card;
  gameMode?: GameMode;
  clickable?: boolean;
  playable?: boolean;
  dimmed?: boolean;
  justDrawn?: boolean;
  compact?: boolean;
  ringColor?: string;
  fanAngle?: number;
  fanOffsetY?: number;
  onClick?: () => void;
  onSelect?: (cardId: number) => void;
  onInspect?: (card: Card) => void;
}

function renderCornerContent(card: Card) {
  if (card.type === 'skip') {
    return (
      <svg className="uno-corner-svg" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="2.8" />
        <line
          x1="6.8"
          y1="6.8"
          x2="17.2"
          y2="17.2"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (card.type === 'reverse') return '⇄';
  if (card.type === 'wild') return 'W';
  if (card.type === 'wild4') return '+4';
  return card.label;
}

function cardActionSubtag(card: Card, gameMode: GameMode): string | null {
  if (card.type === 'number') {
    if (card.num === 0) return gameMode === 'simple' ? 'Out' : 'Swap';
    return null;
  }
  if (card.type === 'skip') return 'Skip';
  if (card.type === 'reverse') return gameMode === 'simple' ? 'Reverse' : 'Rev -';
  if (card.type === 'draw2') return 'Draw 2';
  if (card.type === 'wild') return 'Color';
  if (card.type === 'wild4') return gameMode === 'simple' ? 'Draw 4' : 'Hit -1';
  return null;
}

function formatCardAria(card: Card, gameMode: GameMode): string {
  if (card.color === 'wild') return card.type === 'wild4' ? 'Wild Draw Four' : 'Wild';
  const colorName = card.color.charAt(0).toUpperCase() + card.color.slice(1);
  if (card.num === 0) {
    return gameMode === 'simple' ? `${colorName} 0 (Bring piece out)` : `${colorName} 0 (Swap)`;
  }
  return `${colorName} ${card.label}`;
}

export const UnoCard = memo(function UnoCard({
  card,
  gameMode = 'simple',
  clickable = false,
  playable = false,
  dimmed = false,
  justDrawn = false,
  compact = false,
  ringColor,
  fanAngle = 0,
  fanOffsetY = 0,
  onClick,
  onSelect,
  onInspect,
}: UnoCardProps) {
  const classes = [
    'uno-card',
    `uno-card--${card.color}`,
    playable ? 'is-playable' : '',
    dimmed ? 'is-dimmed' : '',
    justDrawn ? 'is-just-drawn' : '',
    compact ? 'uno-card--compact' : '',
    ringColor ? `wild-ring--${ringColor}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const fanStyle = {
    '--fan-rot': `${fanAngle}deg`,
    '--fan-y': `${fanOffsetY}px`,
  } as CSSProperties;

  const corner = renderCornerContent(card);
  const subtag = cardActionSubtag(card, gameMode);
  const isOptionalSubtag =
    card.type === 'skip' ||
    card.type === 'reverse' ||
    card.type === 'wild' ||
    card.type === 'draw2' ||
    (card.type === 'wild4' && gameMode === 'simple');
  const handlePress = onSelect ? () => onSelect(card.id) : onClick;
  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const clearLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  const startLongPress = () => {
    if (!onInspect) return;
    longPressFired.current = false;
    clearLongPress();
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      onInspect(card);
    }, 480);
  };

  const centerContent =
    card.type === 'skip' ? (
      <svg className="uno-symbol-svg" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2.5" />
        <line
          x1="6.4"
          y1="6.4"
          x2="17.6"
          y2="17.6"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
    ) : card.type === 'reverse' ? (
      <svg className="uno-symbol-svg" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M7 7h10l-3-3m3 13H7l3 3"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M17 7l-3 3M7 17l3-3"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ) : card.type === 'wild' ? (
      <svg className="uno-symbol-svg uno-wild-emblem" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3a9 9 0 0 0-9 9h9V3z" fill="var(--red)" />
        <path d="M12 3v9h9a9 9 0 0 0-9-9z" fill="var(--blue)" />
        <path d="M12 12v9a9 9 0 0 0 9-9h-9z" fill="var(--yellow-bright)" />
        <path d="M3 12a9 9 0 0 0 9 9v-9H3z" fill="var(--green)" />
      </svg>
    ) : (
      <span>{card.label}</span>
    );

  const inner = (
    <>
      <span className="uno-corner uno-corner--tl">{corner}</span>
      <span className="uno-oval">
        <span className="uno-center">{centerContent}</span>
      </span>
      {!subtag && <span className="uno-corner uno-corner--br">{corner}</span>}
      {subtag && (
        <span className={`uno-subtag ${isOptionalSubtag ? 'uno-subtag--optional' : ''}`}>
          {subtag}
        </span>
      )}
    </>
  );

  if (clickable) {
    return (
      <button
        type="button"
        className={classes}
        style={fanStyle}
        disabled={!playable}
        aria-label={formatCardAria(card, gameMode)}
        title={onInspect ? 'Tap to play · Long-press for what this card does' : undefined}
        onPointerDown={startLongPress}
        onPointerUp={clearLongPress}
        onPointerLeave={clearLongPress}
        onPointerCancel={clearLongPress}
        onContextMenu={onInspect ? (e) => e.preventDefault() : undefined}
        onClick={
          playable
            ? () => {
                if (longPressFired.current) {
                  longPressFired.current = false;
                  return;
                }
                handlePress?.();
              }
            : undefined
        }
      >
        {inner}
      </button>
    );
  }

  return (
    <div className={classes} style={fanStyle}>
      {inner}
    </div>
  );
});
