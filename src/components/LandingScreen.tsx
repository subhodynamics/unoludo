import React, { useEffect, useRef, useState } from 'react';
import { Moon, RotateCcw, Sun, Trophy } from 'lucide-react';
import type { ConnectionStatus } from '../hooks/useSocketGame';
import type { ThemeMode } from '../hooks/useTheme';
import type { Card } from '../types';
import { UnoCard } from './UnoCard';

interface LandingScreenProps {
  connected: boolean;
  connectionStatus?: ConnectionStatus;
  theme: ThemeMode;
  reduceMotion?: boolean;
  introActive?: boolean;
  initialName: string;
  reconnectCode?: string;
  joinError?: { code: string; roomCode: string; message: string } | null;
  onClearJoinError?: () => void;
  onToggleTheme: () => void;
  onCreateRoom: (playerName: string, roomCode?: string) => void;
  onJoinRoom: (roomCode: string, playerName: string) => void;
  onReconnect: () => void;
  onDismissReconnect: () => void;
  onOpenRules: () => void;
  onOpenLeaderboard: () => void;
}

const PREVIEW_HAND: Card[] = [
  { id: 1, color: 'red', type: 'number', value: '5', num: 5, label: '5' },
  { id: 2, color: 'blue', type: 'reverse', value: 'reverse', num: null, label: 'Reverse' },
  { id: 3, color: 'yellow', type: 'number', value: '0', num: 0, label: '0' },
  { id: 4, color: 'green', type: 'draw2', value: 'draw2', num: null, label: '+2' },
];

const INITIAL_DISCARD: Card = {
  id: 0,
  color: 'red',
  type: 'number',
  value: '3',
  num: 3,
  label: '3',
};

type PreviewAction = 'idle' | 'strike' | 'reverse' | 'deploy' | 'shield';

function actionForCard(card: Card): Exclude<PreviewAction, 'idle'> {
  if (card.color === 'red') return 'strike';
  if (card.color === 'blue') return 'reverse';
  if (card.color === 'yellow') return 'deploy';
  return 'shield';
}

export function LandingScreen({
  connected,
  connectionStatus,
  theme,
  reduceMotion = false,
  introActive = false,
  initialName,
  reconnectCode,
  joinError,
  onClearJoinError,
  onToggleTheme,
  onCreateRoom,
  onJoinRoom,
  onReconnect,
  onDismissReconnect,
  onOpenRules,
  onOpenLeaderboard,
}: LandingScreenProps) {
  const [playerName, setPlayerName] = useState(initialName);
  const [trayMode, setTrayMode] = useState<'host' | 'join'>(() => {
    const param = new URLSearchParams(window.location.search).get('room') || '';
    const cleaned = param.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (reconnectCode && cleaned === reconnectCode) return 'host';
    return cleaned.length === 4 ? 'join' : 'host';
  });
  const [slowWake, setSlowWake] = useState(false);
  const [codeFocused, setCodeFocused] = useState(false);
  const [roomCode, setRoomCode] = useState(() => {
    const param = new URLSearchParams(window.location.search).get('room') || '';
    const cleaned = param.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    // Do not pre-fill if it's just the user's own previous session waiting on reconnect
    if (reconnectCode && cleaned === reconnectCode) return '';
    return cleaned;
  });

  const [previewAction, setPreviewAction] = useState<PreviewAction>('idle');
  const [playedCard, setPlayedCard] = useState<Card | null>(null);
  const [hoveredCard, setHoveredCard] = useState<Card | null>(null);
  const [callout, setCallout] = useState<{ text: string; tone: 'hit' | 'deploy' | 'shield'; key: number } | null>(null);
  const [dealNonce, setDealNonce] = useState(0);
  const userInteractedRef = useRef(false);

  // Opening choreography on desktop: once intro dissolves, softly telegraph Red 5 -> strike on board
  useEffect(() => {
    if (reduceMotion || introActive) return;
    if (typeof window !== 'undefined' && window.innerWidth <= 860) return;
    userInteractedRef.current = false;

    const previewTimer = window.setTimeout(() => {
      if (userInteractedRef.current) return;
      setHoveredCard(PREVIEW_HAND[0]);
    }, 650);

    const playTimer = window.setTimeout(() => {
      if (userInteractedRef.current) return;
      setHoveredCard(null);
      setPlayedCard(PREVIEW_HAND[0]);
      setPreviewAction('strike');
      setCallout({ text: '-1 Shield!', tone: 'hit', key: Date.now() });
    }, 1150);

    return () => {
      window.clearTimeout(previewTimer);
      window.clearTimeout(playTimer);
    };
  }, [reduceMotion, introActive, dealNonce]);

  useEffect(() => {
    if (!callout) return;
    const t = window.setTimeout(() => setCallout(null), 1300);
    return () => window.clearTimeout(t);
  }, [callout]);

  useEffect(() => {
    if (connected || connectionStatus === 'no_server') {
      setSlowWake(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowWake(true), 3500);
    return () => window.clearTimeout(timer);
  }, [connected, connectionStatus]);

  useEffect(() => {
    if (initialName && !playerName) {
      setPlayerName(initialName);
    }
  }, [initialName, playerName]);

  const handleCodeChange = (raw: string) => {
    try {
      const match = raw.match(/[?&]room=([A-Za-z0-9]{4})/i);
      if (match) {
        setRoomCode(match[1].toUpperCase());
        return;
      }
    } catch {
      // ignore regex fallback
    }
    setRoomCode(raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4));
  };

  const handlePreviewCardClick = (card: Card) => {
    userInteractedRef.current = true;
    setHoveredCard(null);
    if (playedCard?.id === card.id) {
      setPlayedCard(null);
      setPreviewAction('idle');
      setCallout(null);
      return;
    }
    const nextAction = actionForCard(card);
    setPlayedCard(card);
    setPreviewAction(nextAction);
    const labelMap: Record<Exclude<PreviewAction, 'idle'>, { text: string; tone: 'hit' | 'deploy' | 'shield' }> = {
      strike: { text: '-1 Shield!', tone: 'hit' },
      reverse: { text: 'Reversed!', tone: 'hit' },
      deploy: { text: 'Deployed!', tone: 'deploy' },
      shield: { text: '3/3 Shields', tone: 'shield' },
    };
    setCallout({ ...labelMap[nextAction], key: Date.now() });
  };

  const resetPreview = () => {
    userInteractedRef.current = true;
    setHoveredCard(null);
    setPlayedCard(null);
    setPreviewAction('idle');
    setCallout(null);
    setDealNonce((n) => n + 1);
  };

  // Board coordinates within the 9x9 cropped quadrant (percentage of grid)
  const cellCenter = (row1: number, col1: number) => ({
    x: ((col1 - 0.5) / 9) * 100,
    y: ((row1 - 0.5) / 9) * 100,
  });

  const tokenTransform = (pos: { x: number; y: number }) =>
    `translate3d(calc(${((pos.x / 9.2) * 100).toFixed(2)}% - 50%), calc(${((pos.y / 9.2) * 100).toFixed(2)}% - 50%), 0)`;

  const redLeadPos =
    previewAction === 'strike'
      ? cellCenter(7, 5)
      : previewAction === 'deploy'
      ? cellCenter(7, 3)
      : cellCenter(7, 2);

  const blueRivalPos =
    previewAction === 'strike'
      ? cellCenter(7, 6)
      : previewAction === 'reverse'
      ? cellCenter(7, 3)
      : cellCenter(7, 5);

  const redReserveInPlay = previewAction === 'deploy';
  const redReservePos = redReserveInPlay ? cellCenter(7, 2) : cellCenter(4.65, 2.35);
  const redShields = previewAction === 'shield' ? 3 : 2;
  const blueShields = previewAction === 'strike' ? 1 : 2;

  const hoverAction = hoveredCard ? actionForCard(hoveredCard) : null;
  const previewPath =
    hoverAction === 'strike'
      ? { from: redLeadPos, to: cellCenter(7, 5), color: 'red', tag: 'Hit!' }
      : hoverAction === 'reverse'
      ? { from: blueRivalPos, to: cellCenter(7, 3), color: 'blue', tag: 'Back 2' }
      : hoverAction === 'deploy'
      ? { from: cellCenter(4.65, 2.35), to: cellCenter(7, 2), color: 'yellow', tag: 'Out!' }
      : hoverAction === 'shield'
      ? { from: redLeadPos, to: redLeadPos, color: 'green', tag: '+Shield' }
      : null;

  const calloutPos =
    callout?.tone === 'hit'
      ? blueRivalPos
      : callout?.tone === 'deploy'
      ? cellCenter(7, 2)
      : redLeadPos;

  const codeChars = [0, 1, 2, 3].map((i) => roomCode[i] || '');

  return (
    <section
      aria-hidden={introActive || undefined}
      inert={introActive || undefined}
      className={`screen screen--landing-table ${reduceMotion ? 'is-reduced' : ''} ${
        introActive ? 'is-under-intro' : 'is-revealed'
      }`}
    >
      <nav className="landing-topbar" aria-label="Table utilities">
        <span className={`conn-pill ${connected ? 'is-connected' : 'is-offline'}`}>
          {connected
            ? 'Online'
            : connectionStatus === 'no_server'
            ? 'Server Needed'
            : slowWake
            ? 'Waking server (~30s)…'
            : connectionStatus === 'offline'
            ? 'Reconnecting…'
            : 'Connecting…'}
        </span>
        <div className="topbar-actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenRules}>
            Rules
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenLeaderboard}>
            <Trophy className="btn-icon" aria-hidden="true" />
            <span className="hide-xs">Ranks</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? (
              <Sun className="btn-icon" aria-hidden="true" />
            ) : (
              <Moon className="btn-icon" aria-hidden="true" />
            )}
          </button>
        </div>
      </nav>

      <main className="table-stage">
        {/* Hero: Interactive Ludo Board + Playable Uno Hand (Visible on Both Mobile & Desktop) */}
        <div className="table-artifact">
          <div className="preview-board-bezel">
            <div className="preview-board-surface">
              <div className="preview-board-grid">
                {/* 6x6 Red Home Yard */}
                <div className="home-base home-base--red" style={{ gridArea: '1 / 1 / 7 / 7' }}>
                  <div className="home-yard">
                    <div className="base-pad base-pad--red" />
                    <div className="base-pad base-pad--red" />
                    <div className="base-pad base-pad--red" />
                    <div className="base-pad base-pad--red" />
                  </div>
                </div>

                {/* Top Track Strip (cols 7..9, rows 1..6) */}
                {Array.from({ length: 6 }, (_, r) =>
                  [7, 8, 9].map((c) => {
                    const row = r + 1;
                    const isBlueHome = c === 8 && row >= 2;
                    const isStar = row === 3 && c === 7;
                    return (
                      <div
                        key={`t-${row}-${c}`}
                        className={`track-cell ${isBlueHome ? 'home-col-cell--blue' : ''} ${
                          isStar ? 'track-cell--safe' : ''
                        }`}
                        style={{ gridRow: row, gridColumn: c }}
                      >
                        {isStar && (
                          <svg className="cell-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12 2.4l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.3l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
                          </svg>
                        )}
                      </div>
                    );
                  })
                )}

                {/* Left Track Strip (rows 7..9, cols 1..6) */}
                {[7, 8, 9].map((row) =>
                  Array.from({ length: 6 }, (_, c) => {
                    const col = c + 1;
                    const isRedStart = row === 7 && col === 2;
                    const isRedHome = row === 8 && col >= 2;
                    const isArrowEntry = row === 8 && col === 1;
                    return (
                      <div
                        key={`l-${row}-${col}`}
                        className={`track-cell ${isRedStart ? 'track-cell--start track-cell--red' : ''} ${
                          isRedHome ? 'home-col-cell--red' : ''
                        }`}
                        style={{ gridRow: row, gridColumn: col }}
                      >
                        {isRedStart && (
                          <svg className="cell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M5 12h14" />
                            <path d="M13 6l6 6-6 6" />
                          </svg>
                        )}
                        {(isRedHome || isArrowEntry) && (
                          <svg className="cell-icon cell-icon--home-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M9 6l6 6-6 6" />
                          </svg>
                        )}
                      </div>
                    );
                  })
                )}

                {/* Bottom-Right Finish Corner Peek (rows 7..9, cols 7..9) */}
                <div className="finish-center preview-finish-peek" style={{ gridArea: '7 / 7 / 10 / 10' }}>
                  <svg className="finish-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                    <polygon className="finish-tri finish-tri--red" points="0,0 50,50 0,100" />
                    <polygon className="finish-tri finish-tri--blue" points="0,0 100,0 50,50" />
                    <polygon className="finish-tri finish-tri--yellow" points="100,0 100,100 50,50" />
                    <polygon className="finish-tri finish-tri--green" points="0,100 100,100 50,50" />
                    <line className="finish-divider" x1="0" y1="0" x2="100" y2="100" strokeWidth="2" />
                    <line className="finish-divider" x1="100" y1="0" x2="0" y2="100" strokeWidth="2" />
                    <circle className="finish-center-dot" cx="50" cy="50" r="16" strokeWidth="2" />
                  </svg>
                </div>
              </div>

              {/* Hover/Telegraph Trajectory Arc */}
              {previewPath && (
                <svg className="preview-arc-svg" viewBox="0 0 100 100" aria-hidden="true">
                  <line
                    className={`preview-arc-line preview-arc-line--${previewPath.color}`}
                    x1={previewPath.from.x}
                    y1={previewPath.from.y}
                    x2={previewPath.to.x}
                    y2={previewPath.to.y}
                    strokeDasharray="2.5 2"
                  />
                  <circle
                    className={`preview-arc-ring preview-arc-ring--${previewPath.color}`}
                    cx={previewPath.to.x}
                    cy={previewPath.to.y}
                    r="5.6"
                  />
                </svg>
              )}

              {/* Sculpted Pawns on the Preview Board */}
              <div className="preview-tokens-layer" aria-hidden="true">
                {/* Yard Pawns */}
                <div
                  className="preview-token preview-token--red"
                  style={{
                    transform: tokenTransform(cellCenter(2.35, 2.35)),
                    '--drop-i': 0,
                  } as React.CSSProperties}
                >
                  <div className="token-body">
                    <span className="token-cap" />
                  </div>
                </div>
                <div
                  className="preview-token preview-token--red"
                  style={{
                    transform: tokenTransform(cellCenter(2.35, 4.65)),
                    '--drop-i': 1,
                  } as React.CSSProperties}
                >
                  <div className="token-body">
                    <span className="token-cap" />
                  </div>
                </div>
                {/* Deployable Reserve Red Pawn */}
                <div
                  className={`preview-token preview-token--red ${redReserveInPlay ? 'is-active-on-track' : ''}`}
                  style={{
                    transform: tokenTransform(redReservePos),
                    '--drop-i': 2,
                  } as React.CSSProperties}
                >
                  <div className="token-body">
                    <span className="token-cap" />
                  </div>
                </div>

                {/* Active Red Lead Pawn */}
                <div
                  className={`preview-token preview-token--red is-active-on-track ${
                    previewAction === 'strike' ? 'is-striking' : ''
                  }`}
                  style={{
                    transform: tokenTransform(redLeadPos),
                    '--drop-i': 3,
                  } as React.CSSProperties}
                >
                  <div className="token-body">
                    <span className="token-cap" />
                  </div>
                  <div className="token-shields">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className={`shield-pip ${i < redShields ? 'is-full' : 'is-lost'}`} />
                    ))}
                  </div>
                </div>

                {/* Rival Blue Pawn */}
                <div
                  className={`preview-token preview-token--blue is-active-on-track ${
                    previewAction === 'strike' ? 'is-knocked' : ''
                  }`}
                  style={{
                    transform: tokenTransform(blueRivalPos),
                    '--drop-i': 4,
                  } as React.CSSProperties}
                >
                  <div className="token-body">
                    <span className="token-cap" />
                  </div>
                  <div className="token-shields">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className={`shield-pip ${i < blueShields ? 'is-full' : 'is-lost'}`} />
                    ))}
                  </div>
                </div>

                {callout && (
                  <div
                    key={callout.key}
                    className={`preview-callout preview-callout--${callout.tone}`}
                    style={{ left: `${calloutPos.x}%`, top: `${calloutPos.y}%` }}
                  >
                    {callout.text}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Real Draw Deck + Discard Stack + Fanned Hand laid onto the felt */}
          <div className="table-cards-dock" key={dealNonce}>
            <button
              type="button"
              className="table-draw-deck"
              title="Re-deal preview hand"
              aria-label="Re-deal preview hand"
              onClick={resetPreview}
            >
              <span className="deck-layer deck-layer--1" aria-hidden="true" />
              <div className="uno-card uno-card--back">
                <span className="uno-back-oval">UNO</span>
              </div>
            </button>

            <div className="table-discard-slot" aria-hidden="true">
              <div className="table-discard-under">
                <UnoCard card={INITIAL_DISCARD} compact />
              </div>
              {playedCard && (
                <div key={playedCard.id} className="table-discard-top">
                  <UnoCard card={playedCard} compact />
                </div>
              )}
            </div>

            <div className="table-preview-hand" role="group" aria-label="Try playing a card on the preview board">
              {PREVIEW_HAND.map((card, idx) => {
                const angles = [-10, -3, 4, 11];
                const offsets = [6, 1, 1, 7];
                const isPlayed = playedCard?.id === card.id;
                const isTelegraphed = hoveredCard?.id === card.id;
                return (
                  <div
                    key={card.id}
                    className={`table-hand-slot ${isPlayed ? 'is-spent' : ''} ${
                      isTelegraphed ? 'is-telegraphed' : ''
                    }`}
                    style={{ '--deal-idx': idx } as React.CSSProperties}
                    onMouseEnter={() => {
                      userInteractedRef.current = true;
                      if (!isPlayed) setHoveredCard(card);
                    }}
                    onMouseLeave={() => {
                      setHoveredCard((cur) => (cur?.id === card.id ? null : cur));
                    }}
                  >
                    <UnoCard
                      card={card}
                      compact
                      clickable
                      playable={!isPlayed}
                      dimmed={isPlayed}
                      fanAngle={angles[idx]}
                      fanOffsetY={offsets[idx]}
                      onClick={() => handlePreviewCardClick(card)}
                    />
                  </div>
                );
              })}
            </div>

            {playedCard && (
              <button
                type="button"
                className="table-preview-reset"
                aria-label="Reset preview hand"
                title="Reset preview"
                onClick={resetPreview}
              >
                <RotateCcw className="table-reset-icon" aria-hidden="true" />
              </button>
            )}
            <span className="mobile-preview-badge">Tap card</span>
          </div>
          <p className="table-preview-hint">Tap a card to play a move on the board (preview shows one corner)</p>
        </div>

        {/* Right Desktop / Bottom Console Mobile: Unboxed Title + Clean Play Controls */}
        <div className="table-controls">
          <header className="table-brand">
            <div className="brand-kicker">Ludo &times; Uno &middot; 2–4 Players</div>
            <h1 className="table-title">Fourfold</h1>
          </header>

          <div className="player-tray">
            <div className="tray-mode-tabs" role="tablist" aria-label="Play mode">
              <button
                type="button"
                role="tab"
                aria-selected={trayMode === 'host'}
                className={`tray-tab-btn ${trayMode === 'host' ? 'is-active' : ''}`}
                onClick={() => setTrayMode('host')}
              >
                Host Table
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={trayMode === 'join'}
                className={`tray-tab-btn ${trayMode === 'join' ? 'is-active' : ''}`}
                onClick={() => setTrayMode('join')}
              >
                Join Room
              </button>
            </div>

            <div className="field-group">
              <label htmlFor="input-player-name" className="field-label">
                Your name
              </label>
              <input
                id="input-player-name"
                type="text"
                className="text-input tray-name-input"
                maxLength={18}
                placeholder="e.g. Alex"
                autoComplete="nickname"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
              />
              <div className="field-meta-row">
                <span className="field-hint">
                  {playerName.trim()
                    ? 'Shown to everyone at the table.'
                    : 'Leave blank to play as Player 1.'}
                </span>
                <span className="field-counter tabular-num" aria-hidden="true">
                  {playerName.length}/18
                </span>
              </div>
            </div>

            {trayMode === 'host' ? (
              <button
                type="button"
                className="btn btn--primary btn--full tray-create-btn"
                onClick={() => onCreateRoom(playerName.trim() || 'Player 1')}
              >
                Create Room
              </button>
            ) : (
              <form
                className="tray-join-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleaned = roomCode.trim().toUpperCase();
                  if (cleaned.length !== 4) return;
                  onJoinRoom(cleaned, playerName.trim() || 'Player');
                }}
              >
                <label htmlFor="input-room-code" className="field-label">
                  4-letter room code
                </label>
                <div className="tray-join-row">
                  <div className={`code-tiles ${codeFocused ? 'is-focused' : ''}`}>
                    {codeChars.map((ch, i) => (
                      <span
                        key={i}
                        aria-hidden="true"
                        className={`code-tile ${ch ? 'is-filled' : ''} ${
                          codeFocused && i === Math.min(roomCode.length, 3) ? 'is-caret' : ''
                        }`}
                      >
                        {ch}
                      </span>
                    ))}
                    <input
                      id="input-room-code"
                      name="fourfold-room-code"
                      type="text"
                      className="code-tiles-input"
                      maxLength={80}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore="true"
                      aria-label="4-letter room code"
                      value={roomCode}
                      onFocus={() => setCodeFocused(true)}
                      onBlur={() => setCodeFocused(false)}
                      onChange={(e) => handleCodeChange(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn--primary tray-join-btn"
                    disabled={roomCode.trim().length !== 4}
                  >
                    Join
                  </button>
                </div>
                {joinError && (
                  <div className="join-error-banner" role="alert">
                    <p>{joinError.message}</p>
                    <div className="join-error-actions">
                      {joinError.code === 'ROOM_NOT_FOUND' && (
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() =>
                            onCreateRoom(playerName.trim() || 'Player 1', joinError.roomCode)
                          }
                        >
                          Create room {joinError.roomCode} instead
                        </button>
                      )}
                      {joinError.code === 'ROOM_EXISTS' && (
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() =>
                            onJoinRoom(joinError.roomCode, playerName.trim() || 'Player')
                          }
                        >
                          Join room {joinError.roomCode} instead
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={onClearJoinError}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}

            {reconnectCode && (
              <div className="reconnect-banner">
                <div className="reconnect-info">
                  <strong>Active table ready</strong>
                  <span className="tabular-num">Room {reconnectCode}</span>
                </div>
                <div className="reconnect-btns">
                  <button type="button" className="btn btn--primary btn--sm" onClick={onReconnect}>
                    Rejoin
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={onDismissReconnect}
                  >
                    Forget
                  </button>
                </div>
              </div>
            )}

            {connectionStatus === 'no_server' && (
              <div className="server-setup-banner" role="status">
                <strong>Game server not connected</strong>
                <span>
                  Deploy <code>fourfold-server</code> and set <code>VITE_WS_URL</code> to enable online tables.
                </span>
              </div>
            )}
          </div>
        </div>
      </main>
    </section>
  );
}
