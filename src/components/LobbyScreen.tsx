import { useState } from 'react';
import { ChevronDown, MessageSquare, Moon, Sun, Trophy } from 'lucide-react';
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

  const isHost = roomState.mySeat === roomState.hostSeat;
  const occupiedCount = roomState.seats.filter((s) => s.occupied).length;
  const canStart = occupiedCount >= 2;
  const anyEmpty = roomState.seats.some((s) => !s.occupied);

  return (
    <section className="screen screen--lobby">
      <div className="lobby-card">
        <header className="lobby-header">
          <div className="lobby-title-block">
            <div className="lobby-emblem" aria-hidden="true">
              <span className="lobby-emblem-pawn lobby-emblem-pawn--red" />
              <span className="lobby-emblem-pawn lobby-emblem-pawn--blue" />
              <span className="lobby-emblem-pawn lobby-emblem-pawn--yellow" />
              <span className="lobby-emblem-pawn lobby-emblem-pawn--green" />
            </div>
            <div>
              <h1 className="lobby-title">Game Room</h1>
              <p className="lobby-sub">
                Pick any open color, or share the link to invite friends.
              </p>
            </div>
          </div>

          <div className="room-code-box">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              title="Leaderboard"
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
            <button
              type="button"
              className="room-badge"
              title="Tap to copy invite link"
              onClick={onCopyInvite}
            >
              <span className="room-badge-label">Room</span>
              <span className="room-badge-code tabular-num">{roomState.roomCode}</span>
            </button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={onCopyInvite}>
              Copy Link
            </button>
          </div>
        </header>

        <div className="lobby-seats lobby-seats--table">
          {[roomState.seats[0], roomState.seats[1], roomState.seats[3], roomState.seats[2]].map(
            (seat) => {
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
                    <span className="seat-color-name">{seat.color.toUpperCase()}</span>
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
                      {seat.occupied ? seat.name : 'Empty seat'}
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
                        {seat.isBot ? 'Remove Bot' : 'Add Bot'}
                      </button>
                    )}
                  </div>
                </div>
              );
            }
          )}
        </div>

        <div className="lobby-controls">
          <div className="lobby-settings">
            <div className="setting-item">
              <label htmlFor="select-game-mode" className="setting-label">
                Game Mode
              </label>
              <div className="select-wrap">
                <select
                  id="select-game-mode"
                  className="select-input"
                  disabled={!isHost}
                  value={roomState.settings.gameMode || 'simple'}
                  onChange={(e) =>
                    onUpdateSettings({ gameMode: e.target.value as GameMode })
                  }
                >
                  <option value="simple">Simple (Recommended)</option>
                  <option value="hybrid">Classic Hybrid (Shields &amp; Combos)</option>
                </select>
                <ChevronDown className="select-chevron" aria-hidden="true" />
              </div>
            </div>

            <div className="setting-item">
              <label htmlFor="select-finish-mode" className="setting-label">
                Finish Rule
              </label>
              <div className="select-wrap">
                <select
                  id="select-finish-mode"
                  className="select-input"
                  disabled={!isHost}
                  value={roomState.settings.finishMode}
                  onChange={(e) =>
                    onUpdateSettings({ finishMode: e.target.value as FinishMode })
                  }
                >
                  <option value="bounce">Bounce back near finish</option>
                  <option value="forgiving">Any roll finishes</option>
                  <option value="exact">Exact roll to finish</option>
                </select>
                <ChevronDown className="select-chevron" aria-hidden="true" />
              </div>
            </div>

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
              <span>30-second turn limit</span>
            </label>
          </div>

          <p className="mode-hint-line">
            {(roomState.settings.gameMode || 'simple') === 'simple'
              ? 'One-hit captures. Play your own color or a 0 to bring a piece out.'
              : 'Three lives per piece, 3-card color combos, 0 swaps, and Reverse moves pieces backward.'}
          </p>

          <div className="lobby-actions">
            <button type="button" className="btn btn--ghost" onClick={onLeave}>
              Leave
            </button>
            {isHost && (
              <div className="lobby-host-btns">
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={!anyEmpty}
                  onClick={onFillBots}
                >
                  Add Bots to Empty Seats
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!canStart}
                  onClick={onStartGame}
                >
                  {canStart
                    ? `Start Game (${occupiedCount} players)`
                    : 'Wait for 1 more player'}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="lobby-chat-section">
          <button
            type="button"
            className={`lobby-chat-toggle ${chatOpen ? 'is-open' : ''}`}
            aria-expanded={chatOpen}
            aria-controls="lobby-chat-panel"
            onClick={() => setChatOpen((prev) => !prev)}
          >
            <span className="lobby-chat-toggle-left">
              <MessageSquare className="btn-icon" aria-hidden="true" />
              <span>Table Chat</span>
              <span className="lobby-chat-count tabular-num">{chatMessages.length}</span>
            </span>
            <ChevronDown className="lobby-chat-chevron" aria-hidden="true" />
          </button>

          {chatOpen && (
            <div id="lobby-chat-panel" className="lobby-chat-tray">
              <ChatBox
                messages={chatMessages}
                mySeat={roomState.mySeat}
                compact
                onSend={onSendChat}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
