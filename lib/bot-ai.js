/**
 * Humanized strategic Bot AI with distinct play personalities, threat awareness,
 * wild-card conservation, and natural reaction profiles.
 */
(function (root) {
  'use strict';

  const C =
    typeof require === 'function' ? require('../js/constants.js') : root.LudoUnoConstants;
  const E =
    typeof require === 'function' ? require('../js/engine.js') : root.LudoUnoEngine;

  const BOT_ARCHETYPES = {
    aggressive: {
      id: 'aggressive',
      aggression: 1.35,
      caution: 0.72,
      wildSaveBias: 0.85,
      swapBias: 1.05,
      jitter: 3.5,
      unoPreArmChance: 0.35,
      unoRememberChance: 0.72,
      unoReactionMinMs: 1400,
      unoReactionMaxMs: 2900,
      catchChance: 0.78,
      catchDelayMinMs: 1700,
      catchDelayMaxMs: 3200,
      thinkMinMs: 650,
      thinkMaxMs: 1150,
      subStepMinMs: 420,
      subStepMaxMs: 700,
      chatRate: 0.24,
    },
    tactician: {
      id: 'tactician',
      aggression: 1.05,
      caution: 1.38,
      wildSaveBias: 1.35,
      swapBias: 1.0,
      jitter: 1.8,
      unoPreArmChance: 0.7,
      unoRememberChance: 0.9,
      unoReactionMinMs: 1100,
      unoReactionMaxMs: 2200,
      catchChance: 0.82,
      catchDelayMinMs: 1500,
      catchDelayMaxMs: 2800,
      thinkMinMs: 850,
      thinkMaxMs: 1450,
      subStepMinMs: 460,
      subStepMaxMs: 780,
      chatRate: 0.15,
    },
    playful: {
      id: 'playful',
      aggression: 1.15,
      caution: 0.88,
      wildSaveBias: 0.95,
      swapBias: 1.4,
      jitter: 4.5,
      unoPreArmChance: 0.3,
      unoRememberChance: 0.65,
      unoReactionMinMs: 1500,
      unoReactionMaxMs: 3300,
      catchChance: 0.55,
      catchDelayMinMs: 2100,
      catchDelayMaxMs: 3900,
      thinkMinMs: 700,
      thinkMaxMs: 1300,
      subStepMinMs: 440,
      subStepMaxMs: 760,
      chatRate: 0.28,
    },
    steady: {
      id: 'steady',
      aggression: 0.9,
      caution: 1.25,
      wildSaveBias: 1.2,
      swapBias: 0.95,
      jitter: 2.2,
      unoPreArmChance: 0.6,
      unoRememberChance: 0.82,
      unoReactionMinMs: 1300,
      unoReactionMaxMs: 2600,
      catchChance: 0.62,
      catchDelayMinMs: 2000,
      catchDelayMaxMs: 3500,
      thinkMinMs: 800,
      thinkMaxMs: 1350,
      subStepMinMs: 450,
      subStepMaxMs: 740,
      chatRate: 0.16,
    },
  };

  const BOT_PERSONA_POOL = [
    { name: 'Kai', archetype: 'aggressive' },
    { name: 'Milo', archetype: 'tactician' },
    { name: 'Zoe', archetype: 'playful' },
    { name: 'Nora', archetype: 'steady' },
    { name: 'Rhea', archetype: 'aggressive' },
    { name: 'Sora', archetype: 'tactician' },
    { name: 'Pip', archetype: 'playful' },
    { name: 'Leo', archetype: 'steady' },
  ];

  function resolveProfile(opts) {
    if (opts && opts.archetype && BOT_ARCHETYPES[opts.archetype]) {
      return BOT_ARCHETYPES[opts.archetype];
    }
    if (opts && typeof opts.aggression === 'number') {
      return opts;
    }
    return BOT_ARCHETYPES.steady;
  }

  function assignBotIdentity(existingNames, fallbackName) {
    const taken = new Set(
      (existingNames || []).map((n) => String(n || '').trim().toLowerCase()).filter(Boolean)
    );
    const available = BOT_PERSONA_POOL.filter((p) => !taken.has(p.name.toLowerCase()));
    if (available.length > 0) {
      const pick = available[Math.floor(Math.random() * available.length)];
      return { name: pick.name, archetype: pick.archetype };
    }
    const archetypes = Object.keys(BOT_ARCHETYPES);
    return {
      name: fallbackName || 'Bot',
      archetype: archetypes[Math.floor(Math.random() * archetypes.length)],
    };
  }

  function randomBetween(min, max) {
    return Math.round(min + Math.random() * Math.max(0, max - min));
  }

  function getPersonalityJitter(profile, opts) {
    if (opts && opts.deterministic) return 0;
    const j = profile.jitter || 0;
    return j > 0 ? (Math.random() * 2 - 1) * j : 0;
  }

  function getLeaderInfo(state, myId) {
    let leaderId = null;
    let bestLeadScore = -1;
    let minCardsOppId = null;
    let minCards = Infinity;

    for (const p of state.players) {
      if (!p || p.occupied === false || p.id === myId) continue;
      let boardScore = 0;
      for (const t of p.tokens) {
        if (t.status === 'finished') boardScore += 80;
        else if (t.status === 'active') boardScore += 12 + t.progress;
      }
      if (p.hand.length <= 2) boardScore += (3 - p.hand.length) * 35;
      if (boardScore > bestLeadScore) {
        bestLeadScore = boardScore;
        leaderId = p.id;
      }
      if (p.hand.length < minCards) {
        minCards = p.hand.length;
        minCardsOppId = p.id;
      }
    }

    return { leaderId, bestLeadScore, minCardsOppId, minCards };
  }

  function getNextTurnPlayer(state, fromId) {
    const dir = state.turnDirection === -1 ? -1 : 1;
    for (let step = 1; step <= 4; step++) {
      const idx = (fromId + dir * step + 4) % 4;
      const p = state.players[idx];
      if (p && p.occupied !== false) return p;
    }
    return null;
  }

  function isTrackSquareThreatened(state, myId, trackIdx) {
    if (trackIdx === null || E.isTrackIndexSafe(trackIdx)) return false;
    const reversed = (state.reverseMoveTurnsLeft || 0) > 0;
    for (const opp of state.players) {
      if (!opp || opp.occupied === false || opp.id === myId) continue;
      for (const t of opp.tokens) {
        if (t.status !== 'active' || t.progress > C.MAX_OUTER_PROGRESS) continue;
        const oppIdx = E.getGlobalTrackIndex(opp.startTrackIndex, t.progress);
        if (oppIdx === null) continue;
        const forwardDist = (trackIdx - oppIdx + 52) % 52;
        const backwardDist = (oppIdx - trackIdx + 52) % 52;
        const dist = reversed ? backwardDist : forwardDist;
        if (dist >= 1 && dist <= 9) {
          return true;
        }
      }
    }
    return false;
  }

  function getHitsAtTrackIndex(state, myId, trackIdx) {
    if (trackIdx === null || E.isTrackIndexSafe(trackIdx)) return [];
    const hits = [];
    for (const opp of state.players) {
      if (!opp || opp.occupied === false || opp.id === myId) continue;
      for (const t of opp.tokens) {
        if (t.status !== 'active' || t.progress > C.MAX_OUTER_PROGRESS) continue;
        if (E.getGlobalTrackIndex(opp.startTrackIndex, t.progress) === trackIdx) {
          hits.push({ opp, token: t });
        }
      }
    }
    return hits;
  }

  function pickBestWildColor(state, player, opts) {
    const profile = resolveProfile(opts);

    // 1. Prefer a color that immediately completes a 3-color combo to deploy a Base token
    for (const color of C.COLORS) {
      const fakeCard = { color: 'wild' };
      if (E.wouldColorTriggerCombo(state, player, fakeCard, color)) {
        return color;
      }
    }

    // 2. Score colors held in hand, favoring own color in Hybrid mode & avoiding colors low-hand rivals like
    const counts = { red: 0, blue: 0, yellow: 0, green: 0 };
    counts[player.color] += state.gameMode === 'hybrid' ? 0.9 : 0.45;
    for (const card of player.hand) {
      if (counts[card.color] !== undefined) {
        counts[card.color] += card.type === 'number' ? 1.0 : 1.15;
      }
    }

    // Subtle disruption: if next player has <= 2 cards, slightly disfavor current active color
    const nextOpp = getNextTurnPlayer(state, player.id);
    if (nextOpp && nextOpp.hand.length <= 2 && state.activeColor && counts[state.activeColor] !== undefined) {
      counts[state.activeColor] -= 0.4 * profile.aggression;
    }

    let bestColor = player.color;
    let bestScore = -Infinity;
    for (const color of C.COLORS) {
      const sc = counts[color] + (opts && opts.deterministic ? 0 : Math.random() * 0.15);
      if (sc > bestScore) {
        bestScore = sc;
        bestColor = color;
      }
    }
    return bestColor;
  }

  function chooseBotCard(state, player, opts) {
    const playable = E.getPlayableCards(state, player.id);
    if (playable.length === 0) return null;
    if (playable.length === 1) return playable[0];

    const profile = resolveProfile(opts);
    const { leaderId, minCards } = getLeaderInfo(state, player.id);
    const nextOpp = getNextTurnPlayer(state, player.id);
    const hasNonWildOption = playable.some((c) => c.color !== 'wild');
    const needToDumpHand = player.hand.length >= C.OVERLOAD_LIMIT - 1;

    let best = playable[0];
    let bestScore = -Infinity;

    for (const card of playable) {
      let score = getPersonalityJitter(profile, opts);

      // Combo trigger bonus (deploying a piece from base is huge)
      if (card.color !== 'wild' && E.wouldColorTriggerCombo(state, player, card, card.color)) {
        score += 46;
      }
      if (card.color === player.color) {
        score += state.gameMode === 'hybrid' ? 11 : 9;
      }

      if (card.type === 'number') {
        if (card.num === 0) {
          const { ownOuterTokens, opponentTargets } = E.getValidZeroSwapPairs(state, player.id);
          if (ownOuterTokens.length > 0 && opponentTargets.length > 0) {
            const worstOwn = Math.min(...ownOuterTokens.map((t) => t.progress));
            const bestOpp = Math.max(...opponentTargets.map((t) => t.progress));
            const gain = bestOpp - worstOwn;
            if (gain >= 10) {
              score += (26 + Math.min(20, gain * 0.45)) * (profile.swapBias || 1);
            } else if (gain > 0) {
              score += 12 * (profile.swapBias || 1);
            } else {
              // Swapping would lose ground — avoid unless forced!
              score -= 14;
            }
          } else {
            score += 3;
          }
        } else {
          const movable = E.getMovableTokens(state, player.id, card.num);
          if (movable.length > 0) {
            score += 13 + card.num * 1.1;
            let bestMoveBonus = 0;
            for (const m of movable) {
              let moveBonus = 0;
              if (m.targetProgress === C.FINISH_PROGRESS) moveBonus += 68;
              else if (m.targetProgress > C.MAX_OUTER_PROGRESS) moveBonus += 18;
              if (m.targetProgress <= C.MAX_OUTER_PROGRESS) {
                const destIdx = E.getGlobalTrackIndex(player.startTrackIndex, m.targetProgress);
                const hits = getHitsAtTrackIndex(state, player.id, destIdx);
                if (hits.length > 0) {
                  const hitsLeader = hits.some((h) => h.opp.id === leaderId);
                  moveBonus += (hitsLeader ? 42 : 30) * profile.aggression;
                } else if (E.isTrackIndexSafe(destIdx)) {
                  moveBonus += 8 * profile.caution;
                }
              }
              if (moveBonus > bestMoveBonus) bestMoveBonus = moveBonus;
            }
            score += bestMoveBonus;
          } else {
            score -= 6;
          }
        }
      } else if (card.type === 'draw2') {
        const nextThreat = nextOpp && nextOpp.hand.length <= 2 ? 18 : 0;
        const stackBonus = (state.pendingDrawCount || 0) > 0 ? 25 : 0;
        score += (23 + nextThreat) * profile.aggression + stackBonus;
      } else if (card.type === 'skip') {
        const nextThreat = nextOpp && (nextOpp.hand.length <= 2 || nextOpp.id === leaderId) ? 16 : 0;
        score += (19 + nextThreat) * profile.aggression;
      } else if (card.type === 'reverse') {
        score += 16 * (profile.swapBias || 1);
      } else if (card.type === 'wild4') {
        const emergency =
          (state.pendingDrawCount || 0) > 0 ||
          minCards <= 2 ||
          player.hand.length <= 2 ||
          needToDumpHand;
        if (hasNonWildOption && !emergency) {
          // Real players hold Wild +4 as defense/trump unless desperate or attacking
          score += 12 - 14 * profile.wildSaveBias;
        } else {
          score += 34 * profile.aggression;
        }
      } else if (card.type === 'wild') {
        const triggersCombo = C.COLORS.some((col) =>
          E.wouldColorTriggerCombo(state, player, card, col)
        );
        if (triggersCombo) {
          score += 36;
        } else if (hasNonWildOption && player.hand.length > 2 && !(state.pendingDrawCount > 0)) {
          score += 8 - 12 * profile.wildSaveBias;
        } else {
          score += 18;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
    }

    return best;
  }

  function chooseBotMoveToken(state, playerId, steps, opts) {
    const player = state.players[playerId];
    const movable = E.getMovableTokens(state, playerId, steps);
    if (movable.length === 0) return null;
    if (movable.length === 1) return movable[0].token;

    const profile = resolveProfile(opts);
    const { leaderId } = getLeaderInfo(state, playerId);

    let best = movable[0].token;
    let bestScore = -Infinity;

    for (const m of movable) {
      let score = m.targetProgress * 0.72 + getPersonalityJitter(profile, opts);
      const currSafe = E.isTokenOnSafeSquare(m.token);

      if (m.targetProgress === C.FINISH_PROGRESS) score += 220;
      else if (m.targetProgress > C.MAX_OUTER_PROGRESS) score += 42 * profile.caution;

      if (m.targetProgress <= C.MAX_OUTER_PROGRESS) {
        const destIdx = E.getGlobalTrackIndex(player.startTrackIndex, m.targetProgress);
        const hits = getHitsAtTrackIndex(state, playerId, destIdx);
        if (hits.length > 0) {
          const hitsLeader = hits.some((h) => h.opp.id === leaderId);
          score += (hitsLeader ? 105 : 82) * profile.aggression;
        } else if (E.isTrackIndexSafe(destIdx)) {
          score += 22 * profile.caution;
        } else if (isTrackSquareThreatened(state, playerId, destIdx)) {
          score -= 18 * profile.caution;
        }
      }

      // Bonus for escaping an unsafe square where an opponent is lurking behind
      if (!currSafe && m.token.progress <= C.MAX_OUTER_PROGRESS) {
        const currIdx = E.getGlobalTrackIndex(player.startTrackIndex, m.token.progress);
        if (isTrackSquareThreatened(state, playerId, currIdx)) {
          score += 16 * profile.caution;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        best = m.token;
      }
    }
    return best;
  }

  function chooseBotZeroSwap(state, playerId, opts) {
    const { ownOuterTokens, opponentTargets } = E.getValidZeroSwapPairs(state, playerId);
    if (ownOuterTokens.length === 0 || opponentTargets.length === 0) return null;

    const { leaderId } = getLeaderInfo(state, playerId);
    const ownSorted = ownOuterTokens.slice().sort((a, b) => a.progress - b.progress);
    const oppSorted = opponentTargets.slice().sort((a, b) => {
      const aLeader = a.playerId === leaderId ? 8 : 0;
      const bLeader = b.playerId === leaderId ? 8 : 0;
      return b.progress + bLeader - (a.progress + aLeader);
    });
    return { ownToken: ownSorted[0], oppToken: oppSorted[0] };
  }

  function chooseBotWild4Target(state, playerId, opts) {
    const targets = E.getValidWild4DamageTargets(state, playerId);
    if (targets.length === 0) return null;
    const { leaderId } = getLeaderInfo(state, playerId);
    // Prefer lowest shields (knockback!), then leader priority & highest progress
    const sorted = targets.slice().sort((a, b) => {
      if (a.shields !== b.shields) return a.shields - b.shields;
      const aLead = a.playerId === leaderId ? 6 : 0;
      const bLead = b.playerId === leaderId ? 6 : 0;
      return b.progress + bLead - (a.progress + aLead);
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

  function chooseBotHandClearBonus(state, playerId, opts) {
    const hcOpts = E.getHandClearOptions(state, playerId);
    // If advancing a piece can immediately reach Finish, take it!
    if (hcOpts.movableTokenIds.length > 0) {
      const player = state.players[playerId];
      for (const tokId of hcOpts.movableTokenIds) {
        const tok = player.tokens.find((t) => t.id === tokId);
        if (tok && tok.progress + C.HAND_CLEAR_ADVANCE_STEPS === C.FINISH_PROGRESS) {
          return { choice: 'advance', tokenId: tok.id };
        }
      }
    }
    if (hcOpts.hasStrikeTargets) {
      return { choice: 'kill_leads', tokenId: undefined };
    }
    if (hcOpts.canDeploy) {
      return { choice: 'deploy', tokenId: undefined };
    }
    if (hcOpts.movableTokenIds.length > 0) {
      const tok = chooseBotMoveToken(state, playerId, C.HAND_CLEAR_ADVANCE_STEPS, opts);
      if (tok) return { choice: 'advance', tokenId: tok.id };
    }
    return { choice: 'kill_leads', tokenId: undefined };
  }

  const botExports = {
    BOT_ARCHETYPES,
    resolveProfile,
    assignBotIdentity,
    randomBetween,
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
