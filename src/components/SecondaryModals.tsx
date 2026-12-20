import { useRef } from 'react';
import { Trophy } from 'lucide-react';
import { useModalFocus } from '../hooks/useModalFocus';
import type { LeaderboardEntry, RoomState } from '../types';
import { ConfettiBurst } from './ConfettiBurst';

interface RulesModalProps {
  open: boolean;
  reduceMotion?: boolean;
  onToggleReduceMotion?: () => void;
  onClose: () => void;
}

export function RulesModal({
  open,
  reduceMotion,
  onToggleReduceMotion,
  onClose,
}: RulesModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  useModalFocus(cardRef, open);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={cardRef} tabIndex={-1} className="modal-card modal-card--lg">
        <div className="modal-header">
          <h2 id="rules-modal-title">How to Play</h2>
          <div className="modal-header-actions">
            {onToggleReduceMotion && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                aria-pressed={Boolean(reduceMotion)}
                onClick={onToggleReduceMotion}
              >
                Animations: {reduceMotion ? 'Reduced' : 'On'}
              </button>
            )}
            <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <p className="modal-sub">
          Guide all 4 of your pieces into the center home triangle first to win.
        </p>
        <div className="rules-grid">
          <section className="rule-block rule-block--red">
            <h3>
              <span className="rule-pip rule-pip--red" aria-hidden="true" />
              Turn Flow &amp; Stacking
            </h3>
            <ul>
              <li>Start with 5 cards, 1 piece on the board, and 3 in base.</li>
              <li>Match the top discard by color, number, or symbol—or play Wild / Wild +4 anytime.</li>
              <li>Stack draws: +2 accepts +2 (+2), Wild (+0), or Wild +4 (+4). Wild +4 accepts Wild (+0) or Wild +4 (+4).</li>
            </ul>
          </section>
          <section className="rule-block rule-block--blue">
            <h3>
              <span className="rule-pip rule-pip--blue" aria-hidden="true" />
              Overload &amp; Hand Clear
            </h3>
            <ul>
              <li>Overload (&gt;8 cards): end with 9+ cards and lose 1 shield on an active piece, or burn 2 cards if none are out.</li>
              <li>Empty hand (0 cards): win immediately if 4 pieces are home; otherwise kill all opponents&apos; lead outer-track pieces or bring 1 piece out, then draw 5 cards.</li>
            </ul>
          </section>
          <section className="rule-block rule-block--green">
            <h3>
              <span className="rule-pip rule-pip--green" aria-hidden="true" />
              UNO! &amp; CAUGHT!
            </h3>
            <ul>
              <li>Pre-arm UNO in the top bar at 2 cards, or tap it within 5 seconds of dropping to 1 card.</li>
              <li>Any opponent can tap CAUGHT! before the next play—forcing +2 penalty cards and skipping your next Hand Clear bonus.</li>
            </ul>
          </section>
          <section className="rule-block rule-block--yellow">
            <h3>
              <span className="rule-pip rule-pip--yellow" aria-hidden="true" />
              Simple vs. Classic Hybrid
            </h3>
            <ul>
              <li>Simple (Default): Play your color or 0 to deploy; landing on rivals sends them home; star squares and home lanes are safe.</li>
              <li>Classic Hybrid: Build a 3-card color streak to deploy; pieces carry 3 shields; 0 swaps on the outer track; Reverse reverses movement for 1 round.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

interface GameOverModalProps {
  roomState: RoomState;
  onRematch: () => void;
  onLeave: () => void;
  onOpenLeaderboard: () => void;
}

export function GameOverModal({
  roomState,
  onRematch,
  onLeave,
  onOpenLeaderboard,
}: GameOverModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const g = roomState.game;
  const active = Boolean(g && g.phase === 'gameover' && g.winnerId !== null);
  useModalFocus(cardRef, active);

  if (!active || !g || g.winnerId === null) return null;

  const winner = g.players[g.winnerId];
  const mins = Math.max(1, Math.round((Date.now() - g.startedAt) / 60000));
  const isHost = roomState.mySeat === roomState.hostSeat;

  const sorted = g.players
    .filter((p) => p.occupied !== false)
    .slice()
    .sort((a, b) => {
      const aFin = a.tokens.filter((t) => t.status === 'finished').length;
      const bFin = b.tokens.filter((t) => t.status === 'finished').length;
      if (aFin !== bFin) return bFin - aFin;
      const aProg = a.tokens.reduce((acc, t) => acc + Math.max(0, t.progress), 0);
      const bProg = b.tokens.reduce((acc, t) => acc + Math.max(0, t.progress), 0);
      return bProg - aProg;
    });

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="gameover-title">
      <ConfettiBurst active />
      <div ref={cardRef} tabIndex={-1} className="modal-card modal-card--md">
        <div className="gameover-hero">
          <div className={`gameover-crest gameover-crest--${winner.color}`} aria-hidden="true">
            <span className="gameover-crest-cap" />
          </div>
          <h2 id="gameover-title">{winner.name} wins!</h2>
          <p className="modal-sub tabular-num">
            Finished in {g.turnCount} {g.turnCount === 1 ? 'turn' : 'turns'} ({mins} min)
          </p>
        </div>

        <div className="standings-list">
          {sorted.map((p, rank) => {
            const fin = p.tokens.filter((t) => t.status === 'finished').length;
            const act = p.tokens.filter((t) => t.status === 'active').length;
            const base = p.tokens.filter((t) => t.status === 'base').length;
            const isWinner = p.id === winner.id;
            return (
              <div
                key={p.id}
                className={`standing-row ${isWinner ? 'is-winner' : ''}`}
              >
                <span className="standing-rank tabular-num">#{rank + 1}</span>
                <span className={`color-dot color-dot--${p.color}`} aria-hidden="true" />
                <span className="standing-name">{p.name}</span>
                <span className="standing-counts tabular-num">
                  {fin} home · {act} on board · {base} in base
                </span>
              </div>
            );
          })}
        </div>

        <div className="gameover-actions">
          <button type="button" className="btn btn--ghost" onClick={onOpenLeaderboard}>
            <Trophy className="btn-icon" aria-hidden="true" />
            <span>Leaderboard</span>
          </button>
          {isHost && (
            <button type="button" className="btn btn--primary" onClick={onRematch}>
              Play Again
            </button>
          )}
          <button type="button" className="btn btn--secondary" onClick={onLeave}>
            Leave Table
          </button>
        </div>
      </div>
    </div>
  );
}

interface LeaderboardModalProps {
  open: boolean;
  entries: LeaderboardEntry[];
  myName?: string;
  onClose: () => void;
}

export function LeaderboardModal({ open, entries, myName, onClose }: LeaderboardModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  useModalFocus(cardRef, open);

  if (!open) return null;

  const normalizedMe = myName ? myName.trim().toLowerCase() : '';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="leaderboard-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={cardRef} tabIndex={-1} className="modal-card modal-card--md">
        <div className="modal-header">
          <h2 id="leaderboard-modal-title" className="leaderboard-title">
            <Trophy className="btn-icon" aria-hidden="true" />
            <span>Leaderboard</span>
          </h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="modal-sub">
          Session standings across finished games on this table.
        </p>

        {entries.length === 0 ? (
          <div className="leaderboard-empty">
            No finished games yet. Win a match to claim #1!
          </div>
        ) : (
          <div className="leaderboard-list">
            {entries.map((entry, idx) => {
              const winPct =
                entry.games > 0 ? Math.round((entry.wins / entry.games) * 100) : 0;
              const isMe = normalizedMe && entry.key === normalizedMe;
              return (
                <div
                  key={entry.key}
                  className={`leaderboard-row ${idx === 0 ? 'is-top' : ''} ${
                    isMe ? 'is-me' : ''
                  }`}
                >
                  <span className="leaderboard-rank tabular-num">#{idx + 1}</span>
                  <span
                    className={`color-dot color-dot--${entry.color || 'red'}`}
                    aria-hidden="true"
                  />
                  <span className="leaderboard-name">
                    {entry.name}
                    {isMe ? ' (You)' : ''}
                  </span>
                  <span className="leaderboard-stats tabular-num">
                    <strong>{entry.wins}W</strong>
                    <span>{entry.games}G</span>
                    <span>{winPct}%</span>
                    {entry.catches > 0 && <span>{entry.catches} caught</span>}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
