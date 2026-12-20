import { useRef } from 'react';
import { Trophy } from 'lucide-react';
import { COLORS, COMBO_THRESHOLD } from '../shared/constants';
import { useModalFocus } from '../hooks/useModalFocus';
import type { LeaderboardEntry, PlayerColor, RoomState } from '../types';
import { ConfettiBurst } from './ConfettiBurst';

interface WildModalProps {
  roomState: RoomState;
  onChooseColor: (color: PlayerColor) => void;
  onCancel: () => void;
}

export function WildColorModal({ roomState, onChooseColor, onCancel }: WildModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const g = roomState.game;
  const active = Boolean(
    g && g.currentPlayerIndex === roomState.mySeat && g.phase === 'choose_color' && g.pendingPlay
  );
  useModalFocus(cardRef, active);

  if (!active || !g || !g.pendingPlay) {
    return null;
  }

  const me = g.players[roomState.mySeat];
  const hasBase = me.tokens.some((t) => t.status === 'base');

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wild-modal-title">
      <div ref={cardRef} tabIndex={-1} className="modal-card modal-card--sm">
        <div className="modal-header">
          <h2 id="wild-modal-title">Pick the next color</h2>
          {g.pendingPlay.canCancel && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
        <p className="modal-sub">
          Choose which color everyone has to match next.
        </p>
        <div className="wild-color-grid">
          {COLORS.map((color) => {
            const cName = color.charAt(0).toUpperCase() + color.slice(1);
            const deploys =
              g.gameMode === 'simple'
                ? color === me.color && hasBase
                : (() => {
                    const sharedTriggers =
                      g.comboStreak.count > 0 && color !== g.comboStreak.color
                        ? g.comboStreak.count + 1 >= COMBO_THRESHOLD
                        : g.comboStreak.color === color && g.comboStreak.count + 1 >= COMBO_THRESHOLD;
                    const ownTriggers =
                      color === me.color && me.ownColorCombo + 1 >= COMBO_THRESHOLD;
                    return (sharedTriggers || ownTriggers) && hasBase;
                  })();

            return (
              <button
                key={color}
                type="button"
                className={`wild-choice-btn wild-choice-btn--${color}`}
                onClick={() => onChooseColor(color)}
              >
                <span className="wild-choice-swatch" aria-hidden="true" />
                <span className="wild-choice-label">{cName}</span>
                {deploys && <span className="wild-deploy-tag">Brings a piece out!</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface HandClearModalProps {
  roomState: RoomState;
  onChoose: (
    choice: 'kill_leads' | 'deploy' | 'advance' | 'shield_strike' | 'shield' | 'strike',
    tokenId?: string
  ) => void;
}

export function HandClearModal({ roomState, onChoose }: HandClearModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const g = roomState.game;
  const hc = g?.pendingHandClear;
  const active = Boolean(
    g &&
      g.phase === 'hand_clear_bonus' &&
      hc &&
      hc.playerId === roomState.mySeat &&
      hc.step !== 'choose_advance'
  );
  useModalFocus(cardRef, active);

  if (!active || !g || !hc) {
    return null;
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hand-clear-title"
    >
      <div ref={cardRef} tabIndex={-1} className="modal-card modal-card--sm">
        <div className="modal-header">
          <h2 id="hand-clear-title">Hand Cleared!</h2>
        </div>
        <p className="modal-sub">
          You finished all your cards! Pick 1 reward before drawing 5 fresh cards.
        </p>

        <div className="hand-clear-grid">
          <button
            type="button"
            className="hand-clear-btn hand-clear-btn--shield"
            disabled={!hc.hasStrikeTargets && (hc.canDeploy || hc.movableTokenIds.length > 0)}
            onClick={() => onChoose('kill_leads')}
          >
            <span className="hand-clear-btn-title">Kill Opponents&apos; Lead Pieces</span>
            <span className="hand-clear-btn-sub">
              {hc.hasStrikeTargets
                ? 'Send every opponent\u2019s lead non-safe piece straight back to base'
                : 'All opponent pieces are in safe zones or base'}
            </span>
          </button>

          <button
            type="button"
            className="hand-clear-btn hand-clear-btn--advance"
            disabled={!hc.canDeploy && hc.movableTokenIds.length === 0}
            onClick={() => onChoose('deploy')}
          >
            <span className="hand-clear-btn-title">
              {hc.canDeploy ? 'Bring 1 Piece Out' : 'Advance 1 Piece (+5)'}
            </span>
            <span className="hand-clear-btn-sub">
              {hc.canDeploy
                ? 'Move 1 piece out of base onto your start square right away'
                : hc.movableTokenIds.length > 0
                ? 'All pieces are already out \u2014 move 1 active piece 5 spaces instead'
                : 'No pieces waiting in base to bring out'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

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
