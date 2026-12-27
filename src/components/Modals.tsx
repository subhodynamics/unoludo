import { useRef } from 'react';
import { COLORS, COMBO_THRESHOLD } from '../shared/constants';
import { useModalFocus } from '../hooks/useModalFocus';
import type { PlayerColor, RoomState } from '../types';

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
  const isWild4 = g.pendingPlay.card.type === 'wild4';
  const currentStack = g.pendingDrawCount || 0;
  const totalAfterCard = currentStack + (isWild4 ? 4 : 0);

  let subtitle = 'Pick the color everyone has to match next.';
  if (currentStack > 0) {
    subtitle = `Pick the next color and pass +${totalAfterCard} along.`;
  } else if (isWild4) {
    subtitle = 'Pick the next color. Next player draws 4 unless they stack.';
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wild-modal-title">
      <div ref={cardRef} tabIndex={-1} className="modal-card modal-card--sm">
        <div className="modal-header">
          <h2 id="wild-modal-title">Pick a color</h2>
          {g.pendingPlay.canCancel && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
        <p className="modal-sub">{subtitle}</p>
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
                {deploys && <span className="wild-deploy-tag">Brings 1 out</span>}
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
          <h2 id="hand-clear-title">Empty hand!</h2>
        </div>
        <p className="modal-sub">
          Pick one reward before you draw 5 new cards.
        </p>

        <div className="hand-clear-grid">
          <button
            type="button"
            className="hand-clear-btn hand-clear-btn--shield"
            disabled={!hc.hasStrikeTargets && (hc.canDeploy || hc.movableTokenIds.length > 0)}
            onClick={() => onChoose('kill_leads')}
          >
            <span className="hand-clear-btn-title">Knock rivals&apos; lead pieces</span>
            <span className="hand-clear-btn-sub">
              {hc.hasStrikeTargets
                ? 'Send each rival\u2019s furthest piece back to base. Safe stars and home lanes stay untouched.'
                : 'Every rival piece is safe on a star, home lane, or base.'}
            </span>
          </button>

          <button
            type="button"
            className="hand-clear-btn hand-clear-btn--advance"
            disabled={!hc.canDeploy && hc.movableTokenIds.length === 0}
            onClick={() => onChoose('deploy')}
          >
            <span className="hand-clear-btn-title">
              {hc.canDeploy ? 'Bring 1 piece out' : 'Move 1 piece (+5)'}
            </span>
            <span className="hand-clear-btn-sub">
              {hc.canDeploy
                ? 'Put a piece from your base onto your start square.'
                : hc.movableTokenIds.length > 0
                ? 'All 4 are already out. Pick one on the board to move 5 spaces.'
                : 'No pieces left in base or able to move.'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
