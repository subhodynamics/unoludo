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
