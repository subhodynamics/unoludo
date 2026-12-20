import React, { useEffect, useState } from 'react';
import { Bot, Moon, Sun, Trophy } from 'lucide-react';
import type { ConnectionStatus } from '../hooks/useSocketGame';
import type { ThemeMode } from '../hooks/useTheme';

interface LandingScreenProps {
  connected: boolean;
  connectionStatus?: ConnectionStatus;
  theme: ThemeMode;
  initialName: string;
  reconnectCode?: string;
  onToggleTheme: () => void;
  onPlaySolo: (playerName: string) => void;
  onCreateRoom: (playerName: string) => void;
  onJoinRoom: (roomCode: string, playerName: string) => void;
  onReconnect: () => void;
  onDismissReconnect: () => void;
  onOpenRules: () => void;
  onOpenLeaderboard: () => void;
}

export function LandingScreen({
  connected,
  connectionStatus,
  theme,
  initialName,
  reconnectCode,
  onToggleTheme,
  onPlaySolo,
  onCreateRoom,
  onJoinRoom,
  onReconnect,
  onDismissReconnect,
  onOpenRules,
  onOpenLeaderboard,
}: LandingScreenProps) {
  const [playerName, setPlayerName] = useState(initialName);
  const [slowWake, setSlowWake] = useState(false);
  const [roomCode, setRoomCode] = useState(() => {
    const param = new URLSearchParams(window.location.search).get('room') || '';
    return param.trim().toUpperCase().slice(0, 4);
  });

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

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomCode.trim().toUpperCase();
    if (cleaned.length !== 4) return;
    onJoinRoom(cleaned, playerName.trim() || 'Player');
  };

  return (
    <section className="screen screen--landing">
      <div className="landing-card">
        <div className="landing-hero-art" aria-hidden="true">
          <div className="hero-card-fan">
            <span className="mini-hero-card mini-hero-card--red">
              <span className="mini-hero-oval">
                <span className="mini-hero-glyph">5</span>
              </span>
            </span>
            <span className="mini-hero-card mini-hero-card--blue">
              <span className="mini-hero-oval">
                <span className="mini-hero-glyph">⇄</span>
              </span>
            </span>
            <span className="mini-hero-card mini-hero-card--yellow">
              <span className="mini-hero-oval">
                <span className="mini-hero-glyph">0</span>
              </span>
            </span>
            <span className="mini-hero-card mini-hero-card--green">
              <span className="mini-hero-oval">
                <span className="mini-hero-glyph">+2</span>
              </span>
            </span>
          </div>
          <div className="hero-pawn-cluster">
            <span className="hero-pawn hero-pawn--red">
              <span className="hero-pawn-cap" />
            </span>
            <span className="hero-pawn hero-pawn--blue">
              <span className="hero-pawn-cap" />
            </span>
            <span className="hero-pawn hero-pawn--yellow">
              <span className="hero-pawn-cap" />
            </span>
            <span className="hero-pawn hero-pawn--green">
              <span className="hero-pawn-cap" />
            </span>
          </div>
        </div>

        <header className="landing-header">
          <h1 className="landing-title">Fourfold</h1>
          <p className="landing-subtitle">
            Ludo meets Uno — play together on your own phones
          </p>
        </header>

        <div className="landing-body">
          <div className="field-group">
            <label htmlFor="input-player-name" className="field-label">
              Your name
            </label>
            <input
              id="input-player-name"
              type="text"
              className="text-input"
              maxLength={18}
              placeholder="e.g. Alex"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
            />
          </div>

          <div className="landing-actions">
            <div className="action-panel">
              <h2 className="panel-heading">Host a Table</h2>
              <p className="panel-copy">
                Start a room and share the 4-letter code with friends.
              </p>
              <button
                type="button"
                className="btn btn--primary btn--full"
                onClick={() => onCreateRoom(playerName.trim() || 'Player 1')}
              >
                Create Room
              </button>
            </div>

            <div className="action-divider" aria-hidden="true">
              <span>or</span>
            </div>

            <form className="action-panel" onSubmit={handleJoinSubmit}>
              <h2 className="panel-heading">Join a Table</h2>
              <p className="panel-copy">
                Enter the 4-letter room code from your host.
              </p>
              <div className="join-row">
                <input
                  type="text"
                  className="text-input text-input--code"
                  maxLength={4}
                  placeholder="ABCD"
                  aria-label="4-letter room code"
                  value={roomCode}
                  onChange={(e) =>
                    setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                  }
                />
                <button
                  type="submit"
                  className="btn btn--secondary"
                  disabled={roomCode.trim().length !== 4}
                >
                  Join
                </button>
              </div>
            </form>
          </div>

          <div className="solo-quick-row">
            <button
              type="button"
              className="btn btn--secondary btn--full solo-quick-btn"
              onClick={() => onPlaySolo(playerName.trim() || 'Player 1')}
            >
              <Bot className="btn-icon" aria-hidden="true" />
              <span>Play Solo vs Bots (Instant · 0ms Lag)</span>
            </button>
          </div>

          {reconnectCode && (
            <div className="reconnect-banner">
              <div className="reconnect-info">
                <strong>You&apos;re already in a game</strong>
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
                Vercel hosts the frontend only. Deploy <code>server.js</code> on Render/Railway and set{' '}
                <code>VITE_SOCKET_URL</code> in Vercel to enable online rooms.
              </span>
            </div>
          )}

          <footer className="landing-footer">
            <div className="footer-left-actions">
              <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenRules}>
                How to Play
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenLeaderboard}>
                <Trophy className="btn-icon" aria-hidden="true" />
                <span>Leaderboard</span>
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
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
            </div>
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
          </footer>
        </div>
      </div>
    </section>
  );
}
