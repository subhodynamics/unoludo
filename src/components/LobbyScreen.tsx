import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Copy, MessageSquare, Moon, Sun, Trophy, X } from 'lucide-react';
import { useModalFocus } from '../hooks/useModalFocus';
import type { ThemeMode } from '../hooks/useTheme';
import type { ChatMessage, FinishMode, GameMode, RoomState } from '../types';
import { ChatBox } from './ChatBox';

interface LobbyScreenProps {
  roomState: RoomState;
  theme: ThemeMode;
  chatMessages: ChatMessage[];
  onToggleTheme: () => void;
  onSendChat: (text: string) => void;
  onCopyInvite: () => void;
  onSwitchSeat: (seatIndex: number) => void;
  onToggleBot: (seatIndex: number) => void;
  onFillBots: () => void;
  onUpdateSettings: (patch: {
    gameMode?: GameMode;
    finishMode?: FinishMode;
    turnTimerEnabled?: boolean;
  }) => void;
  onStartGame: () => void;
  onLeave: () => void;
  onOpenLeaderboard: () => void;
}

export function LobbyScreen({
  roomState,
  theme,
  chatMessages,
  onToggleTheme,
  onSendChat,
  onCopyInvite,
  onSwitchSeat,
  onToggleBot,
  onFillBots,
  onUpdateSettings,
  onStartGame,
  onLeave,
  onOpenLeaderboard,
}: LobbyScreenProps) {
  const [chatOpen, setChatOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  useModalFocus(drawerRef, chatOpen);

  useEffect(() => {
    if (!chatOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        setChatOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chatOpen]);

  const isHost = roomState.mySeat === roomState.hostSeat;
  const occupiedCount = roomState.seats.filter((s) => s.occupied).length;
  const canStart = occupiedCount >= 2;
  const anyEmpty = roomState.seats.some((s) => !s.occupied);

  return (
    <section className="screen screen--lobby-table">
      {/* Top Bar: Leave | Copy Room Code | Chat & Utilities */}
      <header className="lobby-topbar">
        <button type="button" className="btn btn--ghost btn--sm lobby-back-btn" onClick={onLeave}>
          <ArrowLeft className="btn-icon" aria-hidden="true" />
          <span>Leave</span>
        </button>

        <button
          type="button"
          className="room-invite-pill"
          title="Tap to copy room invite link"
          onClick={onCopyInvite}
        >
          <span className="room-invite-label">ROOM</span>
          <span className="room-invite-code tabular-num">{roomState.roomCode}</span>
          <Copy className="room-invite-icon" aria-hidden="true" />
        </button>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm lobby-chat-btn"
            aria-label={`Table chat (${chatMessages.length})`}
            onClick={() => setChatOpen(true)}
          >
            <MessageSquare className="btn-icon" aria-hidden="true" />
            {chatMessages.length > 0 && (
              <span className="lobby-chat-pill tabular-num">{chatMessages.length}</span>
            )}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            aria-label="Open leaderboard"
            onClick={onOpenLeaderboard}
          >
            <Trophy className="btn-icon" aria-hidden="true" />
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
      </header>

      {/* Main Centered Tabletop Room */}
      <main className="lobby-stage">
        <div className="lobby-heading-row">
          <h1 className="lobby-heading">Choose Seats</h1>
          <span className="lobby-count-pill tabular-num">{occupiedCount} / 4 seated</span>
        </div>

        {/* 2x2 Board-Corner Seat Pods */}
        <div className="lobby-seats lobby-seats--table">
          {[
            { seat: roomState.seats[0], corner: 'Top-Left' },
            { seat: roomState.seats[1], corner: 'Top-Right' },
            { seat: roomState.seats[3], corner: 'Bottom-Left' },
            { seat: roomState.seats[2], corner: 'Bottom-Right' },
          ].map(({ seat, corner }) => {
              const statusTag = !seat.occupied
                ? 'Open'
                : seat.isBot
                ? 'Bot'
                : seat.seatIndex === roomState.hostSeat
                ? 'Host'
                : seat.online
                ? 'Ready'
                : 'Away';

              const canSwitch =
                seat.seatIndex !== roomState.mySeat && (!seat.occupied || seat.isBot);
              const canToggleBot =
                isHost && seat.seatIndex !== roomState.hostSeat && (!seat.occupied || seat.isBot);

              return (
                <div
                  key={seat.seatIndex}
                  className={`seat-card seat-card--${seat.color} ${
                    seat.occupied ? 'is-occupied' : 'is-open'
                  } ${seat.seatIndex === roomState.mySeat ? 'is-me' : ''}`}
                >
                  <div className="seat-top">
                    <span
                      className={`lobby-seat-pawn lobby-seat-pawn--${seat.color}`}
                      aria-hidden="true"
                    >
                      <span className="lobby-seat-pawn-cap" />
                    </span>
                    <div className="seat-label-stack">
                      <span className="seat-color-name">{seat.color.toUpperCase()}</span>
                      <span className="seat-corner-tag">{corner}</span>
                    </div>
                    <span
                      className={`seat-status-pill ${
                        seat.occupied && seat.online ? 'is-online' : ''
                      }`}
                    >
                      {statusTag}
                    </span>
                  </div>

                  <div className="seat-name">
                    <span className="seat-player-name">
                      {seat.occupied ? seat.name : 'Open seat'}
                    </span>
                    {seat.seatIndex === roomState.mySeat && (
                      <span className="seat-you-tag">You</span>
                    )}
                  </div>

                  <div className="seat-actions">
                    {canSwitch && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--xs"
                        onClick={() => onSwitchSeat(seat.seatIndex)}
                      >
                        Sit here
                      </button>
                    )}
                    {canToggleBot && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--xs"
                        onClick={() => onToggleBot(seat.seatIndex)}
                      >
                        {seat.isBot ? 'Remove' : '+ Bot'}
                      </button>
                    )}
                  </div>
                </div>
              );
            }
          )}
        </div>

        {/* Tabletop Rule Controls */}
        <div className="lobby-rules-tray">
          <div className="lobby-settings">
            <div className="setting-item">
              <span id="label-game-mode" className="setting-label">
                Mode
              </span>
              <div
                className={`segmented-control ${!isHost ? 'is-readonly' : ''}`}
                role="radiogroup"
                aria-labelledby="label-game-mode"
              >
                {(
                  [
                    { value: 'simple', label: 'Simple' },
                    { value: 'hybrid', label: 'Classic Hybrid' },
                  ] as const
                ).map((opt) => {
                  const active = (roomState.settings.gameMode || 'simple') === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={!isHost}
                      className={`segment-btn ${active ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ gameMode: opt.value })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="setting-item">
              <span id="label-finish-mode" className="setting-label">
                Finish
              </span>
              <div
                className={`segmented-control ${!isHost ? 'is-readonly' : ''}`}
                role="radiogroup"
                aria-labelledby="label-finish-mode"
              >
                {(
                  [
                    { value: 'bounce', label: 'Bounce' },
                    { value: 'forgiving', label: 'Any Roll' },
                    { value: 'exact', label: 'Exact' },
                  ] as const
                ).map((opt) => {
                  const active = roomState.settings.finishMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={!isHost}
                      className={`segment-btn ${active ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ finishMode: opt.value })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lobby-rules-footer">
              <p className="mode-hint-line">
                {(roomState.settings.gameMode || 'simple') === 'simple'
                  ? '1-hit knockouts · Your color or 0 deploys'
                  : '3 lives per piece · 3-card combos · 0 swaps'}
              </p>

              <label className={`toggle-item ${!isHost ? 'is-disabled' : ''}`}>
                <input
                  type="checkbox"
                  className="toggle-switch"
                  disabled={!isHost}
                  checked={Boolean(roomState.settings.turnTimerEnabled)}
                  onChange={(e) =>
                    onUpdateSettings({ turnTimerEnabled: e.target.checked })
                  }
                />
                <span>30s timer</span>
              </label>
            </div>
          </div>
        </div>

        {/* Sticky Bottom Action Bar */}
        <div className="lobby-dock">
          {isHost ? (
            <div className="lobby-host-btns">
              <button
                type="button"
                className="btn btn--primary lobby-start-btn"
                disabled={!canStart}
                onClick={onStartGame}
              >
                {canStart
                  ? `Start Match (${occupiedCount})`
                  : 'Need 2+ players'}
              </button>
              {anyEmpty && (
                <button
                  type="button"
                  className="btn btn--secondary lobby-bots-btn"
                  onClick={onFillBots}
                >
                  Fill Bots
                </button>
              )}
            </div>
          ) : (
            <div className="lobby-guest-wait" role="status">
              Waiting for host to start the match…
            </div>
          )}
        </div>
      </main>

      {/* Table Chat Sheet Drawer (Never pushes Start Match off-screen) */}
      {chatOpen && (
        <div className="drawer-backdrop" onClick={() => setChatOpen(false)}>
          <aside
            ref={drawerRef}
            className="table-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Lobby Table Chat"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <span className="lobby-drawer-title">Table Chat · {roomState.roomCode}</span>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                aria-label="Close chat"
                onClick={() => setChatOpen(false)}
              >
                <X className="btn-icon" aria-hidden="true" />
              </button>
            </div>
            <ChatBox
              messages={chatMessages}
              mySeat={roomState.mySeat}
              onSend={onSendChat}
            />
          </aside>
        </div>
      )}
    </section>
  );
}
