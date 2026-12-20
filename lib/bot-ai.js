/**
 * Simple strategic Bot AI for testing solo or filling empty seats in a room.
 */
(function (root) {
  'use strict';

  const C =
    typeof require === 'function' ? require('../js/constants.js') : root.LudoUnoConstants;
  const E =
    typeof require === 'function' ? require('../js/engine.js') : root.LudoUnoEngine;

function pickBestWildColor(state, player) {
  // 1. Prefer a color that immediately completes a 3-color combo to deploy a Base token
  for (const color of C.COLORS) {
    const fakeCard = { color: 'wild' };
    if (E.wouldColorTriggerCombo(state, player, fakeCard, color)) {
      return color;
    }
  }
  // 2. Otherwise pick the color the bot holds the most of (favoring own color on ties)
  const counts = { red: 0, blue: 0, yellow: 0, green: 0 };
  counts[player.color] += 0.5;
  for (const card of player.hand) {
    if (counts[card.color] !== undefined) {
      counts[card.color] += 1;
    }
  }
  let bestColor = player.color;
  let bestScore = -1;
  for (const color of C.COLORS) {
    if (counts[color] > bestScore) {
      bestScore = counts[color];
      bestColor = color;
    }
  }
  return bestColor;
}

function chooseBotCard(state, player) {
  const playable = E.getPlayableCards(state, player.id);
  if (playable.length === 0) return null;

  // Score each playable card
  let best = playable[0];
  let bestScore = -Infinity;

  for (const card of playable) {
    let score = 0;

    // Combo trigger bonus
    if (card.color !== 'wild' && E.wouldColorTriggerCombo(state, player, card, card.color)) {
      score += 45;
    }
    if (card.color === player.color) {
      score += 10;
    }

    if (card.type === 'number') {
      if (card.num === 0) {
        const { ownOuterTokens, opponentTargets } = E.getValidZeroSwapPairs(state, player.id);
        if (ownOuterTokens.length > 0 && opponentTargets.length > 0) {
          score += 18;
        } else {
          score += 1;
        }
      } else {
        const movable = E.getMovableTokens(state, player.id, card.num);
        if (movable.length > 0) {
          score += 12 + card.num;
          // Check if any movable token reaches Finish or hits an opponent
          for (const m of movable) {
            if (m.targetProgress === C.FINISH_PROGRESS) score += 60;
            if (m.targetProgress <= C.MAX_OUTER_PROGRESS) {
              const destIdx = E.getGlobalTrackIndex(player.startTrackIndex, m.targetProgress);
              if (!E.isTrackIndexSafe(destIdx)) {
                const hitsOpp = state.players.some(
                  (opp) =>
                    opp.id !== player.id &&
                    opp.tokens.some(
                      (t) =>
                        t.status === 'active' &&
                        t.progress <= C.MAX_OUTER_PROGRESS &&
                        E.getGlobalTrackIndex(opp.startTrackIndex, t.progress) === destIdx
                    )
                );
                if (hitsOpp) score += 30;
              }
            }
          }
        } else {
          score -= 5;
        }
      }
    } else if (card.type === 'draw2') {
      score += 24;
    } else if (card.type === 'skip') {
      score += 20;
    } else if (card.type === 'reverse') {
      score += 16;
    } else if (card.type === 'wild4') {
      score += 28;
    } else if (card.type === 'wild') {
      score += 14;
    }

    if (score > bestScore) {
      bestScore = score;
      best = card;
    }
  }

  return best;
}

function chooseBotMoveToken(state, playerId, steps) {
  const player = state.players[playerId];
  const movable = E.getMovableTokens(state, playerId, steps);
  if (movable.length === 0) return null;

  let best = movable[0].token;
  let bestScore = -Infinity;

  for (const m of movable) {
    let score = m.targetProgress; // Prefer advancing lead token
    if (m.targetProgress === C.FINISH_PROGRESS) score += 200;
    if (m.targetProgress > C.MAX_OUTER_PROGRESS) score += 35; // Getting safely into Home Column

    if (m.targetProgress <= C.MAX_OUTER_PROGRESS) {
      const destIdx = E.getGlobalTrackIndex(player.startTrackIndex, m.targetProgress);
      if (E.isTrackIndexSafe(destIdx)) {
        score += 15;
      } else {
        const hitsOpp = state.players.some(
          (opp) =>
            opp.id !== playerId &&
            opp.tokens.some(
              (t) =>
                t.status === 'active' &&
                t.progress <= C.MAX_OUTER_PROGRESS &&
                E.getGlobalTrackIndex(opp.startTrackIndex, t.progress) === destIdx
            )
        );
        if (hitsOpp) score += 80;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = m.token;
    }
  }
  return best;
}

function chooseBotZeroSwap(state, playerId) {
  const { ownOuterTokens, opponentTargets } = E.getValidZeroSwapPairs(state, playerId);
  if (ownOuterTokens.length === 0 || opponentTargets.length === 0) return null;

  // Pick own lowest-progress token and opponent's highest-progress token
  const ownSorted = ownOuterTokens.slice().sort((a, b) => a.progress - b.progress);
  const oppSorted = opponentTargets.slice().sort((a, b) => b.progress - a.progress);
  return { ownToken: ownSorted[0], oppToken: oppSorted[0] };
}

function chooseBotWild4Target(state, playerId) {
  const targets = E.getValidWild4DamageTargets(state, playerId);
  if (targets.length === 0) return null;
  // Prefer lowest shields (knockback!), then highest progress
  const sorted = targets.slice().sort((a, b) => {
    if (a.shields !== b.shields) return a.shields - b.shields;
    return b.progress - a.progress;
  });
  return sorted[0];
}

function chooseBotOverloadToken(state, playerId) {
  const player = state.players[playerId];
  const active = E.getActiveBoardTokens(player);
  if (active.length === 0) return null;
  // Prefer highest shields, then lowest progress (least painful hit)
  const sorted = active.slice().sort((a, b) => {
    if (a.shields !== b.shields) return b.shields - a.shields;
    return a.progress - b.progress;
  });
  return sorted[0];
}

function chooseBotHandClearBonus(state, playerId) {
  const hcOpts = E.getHandClearOptions(state, playerId);
  if (hcOpts.hasStrikeTargets) {
    return { choice: 'kill_leads', tokenId: undefined };
  }
  if (hcOpts.canDeploy) {
    return { choice: 'deploy', tokenId: undefined };
  }
  if (hcOpts.movableTokenIds.length > 0) {
    const tok = chooseBotMoveToken(state, playerId, C.HAND_CLEAR_ADVANCE_STEPS);
    if (tok) return { choice: 'advance', tokenId: tok.id };
  }
  return { choice: 'kill_leads', tokenId: undefined };
}

  const botExports = {
    pickBestWildColor,
    chooseBotCard,
    chooseBotMoveToken,
    chooseBotZeroSwap,
    chooseBotWild4Target,
    chooseBotOverloadToken,
    chooseBotHandClearBonus,
  };

  root.LudoUnoBotAI = botExports;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = botExports;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
