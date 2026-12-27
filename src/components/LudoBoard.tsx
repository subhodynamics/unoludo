import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ALL_SAFE_INDICES,
  FINISH_MODES,
  FINISH_PROGRESS,
  HAND_CLEAR_ADVANCE_STEPS,
  MAX_OUTER_PROGRESS,
  OUTER_TRACK,
  PLAYERS,
  STAR_SAFE_INDICES,
  START_TRACK_INDICES,
} from '../shared/constants';
import type { GameSnapshot, PlayerColor, RoomState, Token } from '../types';

interface LudoBoardProps {
  roomState: RoomState;
  autoRotate: boolean;
  reduceMotion?: boolean;
  onTokenClick: (tokenId: string) => void;
  onOpponentTokenMove?: () => void;
}

interface BoardCallout {
  id: number;
  leftPct: number;
  topPct: number;
  text: string;
  tone: 'hit' | 'home' | 'deploy';
}

function SuitEmblem({ color }: { color: PlayerColor }) {
  if (color === 'red') {
    return (
      <svg className="suit-svg" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 2.5L13.5 12.5H2.5L8 2.5z" fill="currentColor" opacity="0.88" />
      </svg>
    );
  }
  if (color === 'blue') {
    return (
      <svg className="suit-svg" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 2L14 8L8 14L2 8L8 2z" fill="currentColor" opacity="0.88" />
      </svg>
    );
  }
  if (color === 'yellow') {
    return (
      <svg className="suit-svg" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.8z"
          fill="currentColor"
          opacity="0.85"
        />
      </svg>
    );
  }
  return (
    <svg className="suit-svg" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" strokeWidth="2.4" opacity="0.9" />
    </svg>
  );
}

const SEAT_ROTATION_DEG: Record<number, number> = {
  0: 270, // Red Top-Left -> Bottom-Left
  1: 180, // Blue Top-Right -> Bottom-Left
  2: 90,  // Yellow Bottom-Right -> Bottom-Left
  3: 0,   // Green already Bottom-Left
};

const START_ARROW_DEG: Record<PlayerColor, number> = {
  red: 0,
  blue: 90,
  yellow: 180,
  green: 270,
};

const HOME_COL_DEG: Record<PlayerColor, number> = {
  red: 0,
  blue: 90,
  yellow: 180,
  green: 270,
};

const LABEL_ANCHOR_BY_ROT: Record<number, { left: string; top: string }> = {
  0: { left: '50%', top: '93%' },
  90: { left: '93%', top: '50%' },
  180: { left: '50%', top: '7%' },
  270: { left: '7%', top: '50%' },
};

const BASE_AREAS: { color: PlayerColor; area: string }[] = [
  { color: 'red', area: '1 / 1 / 7 / 7' },
  { color: 'blue', area: '1 / 10 / 7 / 16' },
  { color: 'yellow', area: '10 / 10 / 16 / 16' },
  { color: 'green', area: '10 / 1 / 16 / 7' },
];

const STATIC_TRACK_CELLS = (
  <>
    {OUTER_TRACK.map(([row, col], trackIdx) => {
      const startColor = START_TRACK_INDICES[trackIdx];
      const isStar = STAR_SAFE_INDICES.includes(trackIdx);
      return (
        <div
          key={`track-${trackIdx}`}
          className={[
            'track-cell',
            startColor ? `track-cell--start track-cell--${startColor}` : '',
            isStar ? 'track-cell--safe' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{ gridRow: row + 1, gridColumn: col + 1 }}
          title={
            startColor
              ? `${startColor.toUpperCase()} Start (Safe)`
              : isStar
              ? 'Safe Square (No damage or swaps)'
              : undefined
          }
        >
          {startColor && (
            <svg
              className="cell-icon cell-icon--arrow"
              viewBox="0 0 24 24"
              style={{ transform: `rotate(${START_ARROW_DEG[startColor]}deg)` }}
              aria-hidden="true"
            >
              <path
                d="M5 12h12m0 0l-4-4m4 4l-4 4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
          {isStar && (
            <svg className="cell-icon cell-icon--star counter-rotate" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 2.8l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.7l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 2.8z"
                fill="currentColor"
                opacity="0.24"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </div>
      );
    })}

    {PLAYERS.map((p) =>
      p.homeColumn.map(([row, col], idx) => (
        <div
          key={`hc-${p.color}-${idx}`}
          className={`track-cell home-col-cell home-col-cell--${p.color}`}
          style={{ gridRow: row + 1, gridColumn: col + 1 }}
          title={`${p.name} Home Column ${idx + 1}/6`}
        >
          {idx === 0 && (
            <svg
              className="cell-icon cell-icon--home-chevron"
              viewBox="0 0 24 24"
              style={{ transform: `rotate(${HOME_COL_DEG[p.color]}deg)` }}
              aria-hidden="true"
            >
              <path
                d="M9 6l6 6-6 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </div>
      ))
    )}
  </>
);

function getTokenCoords(token: Token): { row: number; col: number; groupKey: string } {
  const cfg = PLAYERS[token.playerId];
  if (token.status === 'base') {
    const [row, col] = cfg.baseSlots[token.slotIndex];
    return { row, col, groupKey: `base-${token.id}` };
  }
  if (token.status === 'finished') {
    const [row, col] = cfg.finishPos;
    return { row, col, groupKey: `finish-${token.color}` };
  }
  if (token.progress > MAX_OUTER_PROGRESS) {
    const homeIdx = Math.min(4, Math.max(0, token.progress - 51));
    const [row, col] = cfg.homeColumn[homeIdx];
    return { row, col, groupKey: `home-${token.color}-${homeIdx}` };
  }
  const trackIdx = (cfg.startTrackIndex + token.progress) % 52;
  const [row, col] = OUTER_TRACK[trackIdx];
  return { row, col, groupKey: `track-${trackIdx}` };
}

function getProgressCoords(playerId: number, progress: number): { row: number; col: number } {
  const cfg = PLAYERS[playerId];
  if (progress >= FINISH_PROGRESS) {
    const [row, col] = cfg.finishPos;
    return { row, col };
  }
  if (progress > MAX_OUTER_PROGRESS) {
    const homeIdx = Math.min(4, Math.max(0, progress - 51));
    const [row, col] = cfg.homeColumn[homeIdx];
    return { row, col };
  }
  const trackIdx = (cfg.startTrackIndex + progress) % 52;
  const [row, col] = OUTER_TRACK[trackIdx];
  return { row, col };
}

function computeMoveTarget(
  game: GameSnapshot,
  token: Token,
  baseSteps: number
): { valid: boolean; targetProgress: number; bounced: boolean } {
  if (token.status !== 'active') return { valid: false, targetProgress: token.progress, bounced: false };
  const dir = game.reverseMoveTurnsLeft > 0 ? -1 : 1;
  const rawTarget = token.progress + baseSteps * dir;
  if (dir < 0) {
    return { valid: true, targetProgress: Math.max(0, rawTarget), bounced: false };
  }
  if (rawTarget <= FINISH_PROGRESS) {
    return { valid: true, targetProgress: rawTarget, bounced: false };
  }
  const overshoot = rawTarget - FINISH_PROGRESS;
  if (game.finishMode === FINISH_MODES.FORGIVING) {
    return { valid: true, targetProgress: FINISH_PROGRESS, bounced: false };
  }
  if (game.finishMode === FINISH_MODES.BOUNCE && overshoot <= 2) {
    return { valid: true, targetProgress: FINISH_PROGRESS - overshoot, bounced: true };
  }
  return { valid: false, targetProgress: token.progress, bounced: false };
}

export const LudoBoard = memo(function LudoBoard({
  roomState,
  autoRotate,
  reduceMotion = false,
  onTokenClick,
  onOpponentTokenMove,
}: LudoBoardProps) {
  const [hoveredTokenId, setHoveredTokenId] = useState<string | null>(null);
  const [landingIds, setLandingIds] = useState<Set<string>>(new Set());
  const [hitIds, setHitIds] = useState<Set<string>>(new Set());
  const [callouts, setCallouts] = useState<BoardCallout[]>([]);
  const prevTokenMapRef = useRef<Map<string, { progress: number; status: string; shields: number }>>(
    new Map()
  );
  const landingTimerRef = useRef<number | null>(null);
  const onOpponentTokenMoveRef = useRef(onOpponentTokenMove);
  onOpponentTokenMoveRef.current = onOpponentTokenMove;
  const calloutSeqRef = useRef(1);
  const game = roomState.game;

  const rotationDeg =
    autoRotate && SEAT_ROTATION_DEG[roomState.mySeat] !== undefined
      ? SEAT_ROTATION_DEG[roomState.mySeat]
      : 0;

  const selectableInfo = useMemo(() => {
    const map = new Map<string, string>();
    if (!game) return map;

    // Overload shield selection (can trigger on non-active attacker during Bluff Challenge)
    if (
      game.phase === 'overload_shield' &&
      game.pendingOverload &&
      game.pendingOverload.playerId === roomState.mySeat
    ) {
      for (const tokId of game.pendingOverload.tokenIds) {
        map.set(tokId, 'LOSE -1');
      }
      return map;
    }

    // Hand Clear Advance (+5) piece selection
    if (
      game.phase === 'hand_clear_bonus' &&
      game.pendingHandClear &&
      game.pendingHandClear.playerId === roomState.mySeat &&
      game.pendingHandClear.step === 'choose_advance'
    ) {
      for (const tokId of game.pendingHandClear.movableTokenIds) {
        map.set(tokId, `+${HAND_CLEAR_ADVANCE_STEPS}`);
      }
      return map;
    }

    if (game.phase !== 'choose_action' || !game.pendingPlay) return map;
    if (game.currentPlayerIndex !== roomState.mySeat) return map;

    const pending = game.pendingPlay;
    if (
      (pending.step === 'move_token' || pending.step === 'wild_move_optional') &&
      pending.steps
    ) {
      const me = game.players[roomState.mySeat];
      for (const t of me.tokens) {
        const calc = computeMoveTarget(game, t, pending.steps);
        if (!calc.valid) continue;
        let badge = `+${pending.steps}`;
        if (calc.targetProgress === FINISH_PROGRESS) {
          badge = 'WIN!';
        } else if (calc.targetProgress <= MAX_OUTER_PROGRESS) {
          const destIdx = (PLAYERS[t.playerId].startTrackIndex + calc.targetProgress) % 52;
          if (!ALL_SAFE_INDICES.has(destIdx)) {
            const hits = game.players.some(
              (opp) =>
                opp.id !== t.playerId &&
                opp.tokens.some(
                  (ot) =>
                    ot.status === 'active' &&
                    ot.progress <= MAX_OUTER_PROGRESS &&
                    (PLAYERS[opp.id].startTrackIndex + ot.progress) % 52 === destIdx
                )
            );
            if (hits) badge = 'HIT!';
          }
        }
        map.set(t.id, badge);
      }
    } else if (pending.step === 'swap_select_own') {
      const me = game.players[roomState.mySeat];
      for (const t of me.tokens) {
        if (t.status === 'active' && t.progress <= MAX_OUTER_PROGRESS) map.set(t.id, 'SWAP');
      }
    } else if (pending.step === 'swap_select_opponent') {
      const me = game.players[roomState.mySeat];
      for (const t of me.tokens) {
        if (t.status === 'active' && t.progress <= MAX_OUTER_PROGRESS) map.set(t.id, 'MINE');
      }
      for (const opp of game.players) {
        if (opp.id === roomState.mySeat) continue;
        for (const t of opp.tokens) {
          if (t.status !== 'active' || t.progress > MAX_OUTER_PROGRESS) continue;
          const trackIdx = (PLAYERS[opp.id].startTrackIndex + t.progress) % 52;
          if (!ALL_SAFE_INDICES.has(trackIdx)) map.set(t.id, 'SWAP');
        }
      }
    } else if (pending.step === 'wild4_damage') {
      for (const opp of game.players) {
        if (opp.id === roomState.mySeat) continue;
        for (const t of opp.tokens) {
          if (t.status !== 'active' || t.progress > MAX_OUTER_PROGRESS) continue;
          const trackIdx = (PLAYERS[opp.id].startTrackIndex + t.progress) % 52;
          if (!ALL_SAFE_INDICES.has(trackIdx)) map.set(t.id, '-1');
        }
      }
    }
    return map;
  }, [game, roomState.mySeat]);

  const tokenPlacements = useMemo(() => {
    if (!game) return [];
    const groups = new Map<string, string[]>();
    const list: { token: Token; row: number; col: number; groupKey: string }[] = [];

    for (const p of game.players) {
      for (const t of p.tokens) {
        const coords = getTokenCoords(t);
        list.push({ token: t, ...coords });
        const arr = groups.get(coords.groupKey) || [];
        arr.push(t.id);
        groups.set(coords.groupKey, arr);
      }
    }

    return list.map(({ token, row, col, groupKey }) => {
      const group = groups.get(groupKey) || [token.id];
      const idx = group.indexOf(token.id);
      const len = group.length;

      let ox = 0;
      let oy = 0;
      let scale = 1;

      if (len === 2) {
        ox = idx === 0 ? -0.17 : 0.17;
        oy = idx === 0 ? -0.14 : 0.14;
        scale = 0.8;
      } else if (len === 3) {
        const pts = [
          [-0.18, -0.15],
          [0.18, -0.15],
          [0, 0.18],
        ];
        [ox, oy] = pts[idx];
        scale = 0.72;
      } else if (len >= 4) {
        const pts = [
          [-0.18, -0.18],
          [0.18, -0.18],
          [-0.18, 0.18],
          [0.18, 0.18],
        ];
        const pt = pts[idx % 4];
        ox = pt[0];
        oy = pt[1];
        scale = 0.68;
      }

      const leftPct = ((col + 0.5 + ox) / 15) * 100;
      const topPct = ((row + 0.5 + oy) / 15) * 100;
      return {
        token,
        txPct: (leftPct / 5.6) * 100,
        tyPct: (topPct / 5.6) * 100,
        scale,
      };
    });
  }, [game]);

  // Trigger tactile landing squash-stretch, hit flashes, and floating callouts on token state changes
  useEffect(() => {
    if (!game) return;
    const prevMap = prevTokenMapRef.current;
    const nextLanded: string[] = [];
    const nextStepLanded: string[] = [];
    const nextHit: string[] = [];
    const spawnedCallouts: BoardCallout[] = [];
    let opponentMoved = false;

    for (const p of game.players) {
      for (const t of p.tokens) {
        const prev = prevMap.get(t.id);
        if (prev) {
          const coords = getTokenCoords(t);
          const leftPct = ((coords.col + 0.5) / 15) * 100;
          const topPct = ((coords.row + 0.5) / 15) * 100;

          const isBonusHit = Boolean(game.lastMove?.summary?.includes('Play again!'));

          if (prev.status === 'active' && t.status === 'base') {
            nextHit.push(t.id);
            spawnedCallouts.push({
              id: calloutSeqRef.current++,
              leftPct,
              topPct,
              text: isBonusHit ? 'Hit! Play again' : 'Back to base!',
              tone: 'hit',
            });
          } else if (t.shields < prev.shields) {
            nextHit.push(t.id);
            spawnedCallouts.push({
              id: calloutSeqRef.current++,
              leftPct,
              topPct,
              text: isBonusHit ? '-1 · Play again!' : '-1 shield',
              tone: 'hit',
            });
          } else if (prev.status !== 'finished' && t.status === 'finished') {
            nextLanded.push(t.id);
            spawnedCallouts.push({
              id: calloutSeqRef.current++,
              leftPct,
              topPct,
              text: 'Home ✓',
              tone: 'home',
            });
          } else if (prev.status === 'base' && t.status === 'active') {
            nextLanded.push(t.id);
            spawnedCallouts.push({
              id: calloutSeqRef.current++,
              leftPct,
              topPct,
              text: 'Out!',
              tone: 'deploy',
            });
          } else if (prev.status === 'active' && t.status === 'active' && prev.progress !== t.progress) {
            nextStepLanded.push(t.id);
            if (p.id !== roomState.mySeat) {
              opponentMoved = true;
            }
          }
        }
        prevMap.set(t.id, { progress: t.progress, status: t.status, shields: t.shields });
      }
    }

    if (opponentMoved && nextHit.length === 0 && nextLanded.length === 0) {
      onOpponentTokenMoveRef.current?.();
    }

    const timers: number[] = [];
    if (nextLanded.length > 0 && !reduceMotion) {
      if (landingTimerRef.current !== null) window.clearTimeout(landingTimerRef.current);
      setLandingIds(new Set(nextLanded));
      landingTimerRef.current = window.setTimeout(() => setLandingIds(new Set()), 280);
    } else if (nextStepLanded.length > 0 && !reduceMotion) {
      if (landingTimerRef.current !== null) window.clearTimeout(landingTimerRef.current);
      // Trigger squash-stretch right as the 240ms glide reaches the destination square
      landingTimerRef.current = window.setTimeout(() => {
        setLandingIds(new Set(nextStepLanded));
        landingTimerRef.current = window.setTimeout(() => setLandingIds(new Set()), 240);
      }, 170);
    }
    if (nextHit.length > 0 && !reduceMotion) {
      setHitIds(new Set(nextHit));
      timers.push(window.setTimeout(() => setHitIds(new Set()), 360));
    }
    if (spawnedCallouts.length > 0) {
      setCallouts((prev) => [...prev, ...spawnedCallouts]);
      const ids = new Set(spawnedCallouts.map((c) => c.id));
      timers.push(
        window.setTimeout(() => {
          setCallouts((prev) => prev.filter((c) => !ids.has(c.id)));
        }, 950)
      );
    }
    if (timers.length > 0) {
      return () => {
        for (const t of timers) window.clearTimeout(t);
      };
    }
  }, [game, reduceMotion]);

  const preview = useMemo(() => {
    if (!hoveredTokenId || !game || !selectableInfo.has(hoveredTokenId)) {
      return null;
    }

    // Preview +5 Hand Clear Advance
    if (
      game.phase === 'hand_clear_bonus' &&
      game.pendingHandClear &&
      game.pendingHandClear.playerId === roomState.mySeat &&
      game.pendingHandClear.step === 'choose_advance'
    ) {
      const me = game.players[roomState.mySeat];
      const tok = me?.tokens.find((t) => t.id === hoveredTokenId);
      if (!tok) return null;
      const calc = computeMoveTarget(game, tok, HAND_CLEAR_ADVANCE_STEPS);
      if (!calc.valid) return null;
      const from = getTokenCoords(tok);
      const to = getProgressCoords(tok.playerId, calc.targetProgress);
      return {
        line: { fromCol: from.col, fromRow: from.row, toCol: to.col, toRow: to.row, color: tok.color, dashed: false },
        ghost: { col: to.col, row: to.row, color: tok.color, tag: calc.bounced ? 'Bounce' : `+${HAND_CLEAR_ADVANCE_STEPS}` },
      };
    }

    if (game.phase !== 'choose_action' || !game.pendingPlay) {
      return null;
    }
    if (game.currentPlayerIndex !== roomState.mySeat) {
      return null;
    }

    let hoveredToken: Token | null = null;
    for (const p of game.players) {
      const found = p.tokens.find((t) => t.id === hoveredTokenId);
      if (found) {
        hoveredToken = found;
        break;
      }
    }
    if (!hoveredToken) return null;

    const pending = game.pendingPlay;
    if ((pending.step === 'move_token' || pending.step === 'wild_move_optional') && pending.steps) {
      const calc = computeMoveTarget(game, hoveredToken, pending.steps);
      if (!calc.valid) return null;
      const from = getTokenCoords(hoveredToken);
      const to = getProgressCoords(hoveredToken.playerId, calc.targetProgress);
      return {
        line: { fromCol: from.col, fromRow: from.row, toCol: to.col, toRow: to.row, color: hoveredToken.color, dashed: false },
        ghost: { col: to.col, row: to.row, color: hoveredToken.color, tag: calc.bounced ? 'Bounce' : '' },
      };
    }

    if (pending.step === 'swap_select_opponent' && pending.ownTokenId && hoveredToken.playerId !== roomState.mySeat) {
      const ownTok = game.players[roomState.mySeat].tokens.find((t) => t.id === pending.ownTokenId);
      if (!ownTok) return null;
      const from = getTokenCoords(ownTok);
      const to = getTokenCoords(hoveredToken);
      return {
        line: { fromCol: from.col, fromRow: from.row, toCol: to.col, toRow: to.row, color: ownTok.color, dashed: true },
        ghost: { col: to.col, row: to.row, color: ownTok.color, tag: 'Swap' },
      };
    }

    if (pending.step === 'wild4_damage' && hoveredToken.playerId !== roomState.mySeat) {
      const to = getTokenCoords(hoveredToken);
      return {
        line: null,
        ghost: { col: to.col, row: to.row, color: 'danger', tag: '-1' },
      };
    }

    return null;
  }, [hoveredTokenId, game, roomState.mySeat, selectableInfo]);

  const selectedOwnId = game?.pendingPlay?.ownTokenId ?? null;
  const isSimpleMode = game?.gameMode === 'simple';

  return (
    <div className="board-container">
      <div
        className="board-rotator"
        style={
          {
            transform: `rotate(${rotationDeg}deg)`,
            '--counter-rot': `${-rotationDeg}deg`,
          } as React.CSSProperties
        }
      >
        <div className="board-grid">
          {BASE_AREAS.map((b) => {
            const seat = roomState.seats.find((s) => s.color === b.color);
            const activeTurnColor =
              game && game.phase !== 'gameover'
                ? game.players[game.currentPlayerIndex]?.color
                : null;
            const isTurnCorner = activeTurnColor === b.color;
            const labelAnchor = LABEL_ANCHOR_BY_ROT[rotationDeg] || LABEL_ANCHOR_BY_ROT[0];
            return (
              <div
                key={b.color}
                className={`home-base home-base--${b.color} ${
                  isTurnCorner ? 'is-turn-active' : ''
                }`}
                style={{ gridArea: b.area }}
              >
                <div className="home-yard">
                  {[0, 1, 2, 3].map((pad) => (
                    <div key={pad} className={`base-pad base-pad--${b.color}`} />
                  ))}
                </div>
                {seat?.occupied && (
                  <div className="home-base-label counter-rotate" style={labelAnchor}>
                    {seat.name}
                  </div>
                )}
              </div>
            );
          })}

          {STATIC_TRACK_CELLS}

          <div className="finish-center" style={{ gridArea: '7 / 7 / 10 / 10' }}>
            <svg className="finish-svg" viewBox="0 0 100 100" aria-label="Finish Center">
              <polygon points="0,0 50,50 0,100" className="finish-tri--red" />
              <polygon points="0,0 100,0 50,50" className="finish-tri--blue" />
              <polygon points="100,0 100,100 50,50" className="finish-tri--yellow" />
              <polygon points="0,100 100,100 50,50" className="finish-tri--green" />
              <line x1="0" y1="0" x2="100" y2="100" className="finish-divider" strokeWidth="1.8" />
              <line x1="100" y1="0" x2="0" y2="100" className="finish-divider" strokeWidth="1.8" />
              <circle cx="50" cy="50" r="14" className="finish-center-dot" strokeWidth="1.8" />
              <g
                style={{
                  transformOrigin: '50px 50px',
                  transform: `rotate(${-rotationDeg}deg)`,
                  transition: 'transform 360ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <path
                  d="M44 54l2-7 4 3 4-3 2 7H44zm0 2h12"
                  fill="none"
                  className="finish-crown"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            </svg>
          </div>
        </div>

        {/* Preview SVG & Ghost Marker */}
        <svg className="board-preview-svg" viewBox="0 0 1500 1500" aria-hidden="true">
          {preview?.line && (
            <line
              x1={(preview.line.fromCol + 0.5) * 100}
              y1={(preview.line.fromRow + 0.5) * 100}
              x2={(preview.line.toCol + 0.5) * 100}
              y2={(preview.line.toRow + 0.5) * 100}
              className={`preview-path preview-path--${preview.line.color}`}
              strokeDasharray={preview.line.dashed ? '18 12' : undefined}
            />
          )}
        </svg>

        <div className="board-preview-layer" aria-hidden="true">
          {preview?.ghost && (
            <div
              className={`preview-ghost preview-ghost--${preview.ghost.color}`}
              style={{
                left: `${((preview.ghost.col + 0.5) / 15) * 100}%`,
                top: `${((preview.ghost.row + 0.5) / 15) * 100}%`,
              }}
            >
              {preview.ghost.tag && (
                <span className="counter-rotate preview-tag">{preview.ghost.tag}</span>
              )}
            </div>
          )}
        </div>

        {/* Tokens */}
        <div className="board-tokens-layer">
          {tokenPlacements.map(({ token, txPct, tyPct, scale }) => {
            const actionBadge = selectableInfo.get(token.id);
            const isSelectable = Boolean(actionBadge);
            const isSelectedOwn = selectedOwnId === token.id;
            const isLanding = landingIds.has(token.id);
            const isHit = hitIds.has(token.id);
            return (
              <button
                key={token.id}
                type="button"
                disabled={!isSelectable}
                aria-label={`${token.color} token (${token.status}, ${token.shields} shields)`}
                className={[
                  'board-token',
                  `board-token--${token.color}`,
                  isSelectable ? 'is-selectable' : '',
                  isSelectedOwn ? 'is-selected-own' : '',
                  isLanding ? 'is-landing' : '',
                  isHit ? 'is-hit' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  transform: `translate3d(calc(${txPct.toFixed(2)}% - 50%), calc(${tyPct.toFixed(2)}% - 50%), 0) scale(${scale})`,
                }}
                onClick={() => {
                  if (isSelectable) {
                    setHoveredTokenId(null);
                    onTokenClick(token.id);
                  }
                }}
                onMouseEnter={() => {
                  if (isSelectable) setHoveredTokenId(token.id);
                }}
                onMouseLeave={() => {
                  if (hoveredTokenId === token.id) setHoveredTokenId(null);
                }}
              >
                {actionBadge && (
                  <span className="token-action-badge counter-rotate">{actionBadge}</span>
                )}
                <span className="token-body counter-rotate">
                  <span className="token-cap" aria-hidden="true" />
                  <span className="token-core">
                    {token.status === 'finished' ? (
                      '✓'
                    ) : isSimpleMode ? (
                      <SuitEmblem color={token.color} />
                    ) : (
                      token.shields
                    )}
                  </span>
                  {!isSimpleMode && (
                    <span className="token-shields" aria-hidden="true">
                      {[0, 1, 2].map((i) => (
                        <span
                          key={i}
                          className={`shield-pip ${i < token.shields ? 'is-full' : 'is-lost'}`}
                        />
                      ))}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {/* Floating Combat / Deploy / Home Callouts */}
        <div className="board-callout-layer" aria-hidden="true">
          {callouts.map((c) => (
            <span
              key={c.id}
              className={`board-pop-callout board-pop-callout--${c.tone} counter-rotate`}
              style={{ left: `${c.leftPct}%`, top: `${c.topPct}%` }}
            >
              {c.text}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
});
