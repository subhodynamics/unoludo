import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  HelpCircle,
  LogOut,
  MessageSquare,
  Moon,
  RefreshCw,
  ScrollText,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { OVERLOAD_LIMIT } from '../shared/constants';
import { useModalFocus } from '../hooks/useModalFocus';
import type { ThemeMode } from '../hooks/useTheme';
import type { Card, ChatMessage, PingEvent, RoomState } from '../types';
import {
  getSoundVolume,
  isSoundMuted,
  playCardDraw,
  playCardSnap,
  playCaughtSound,
  playChatPopSound,
  playHandClearSound,
  playOverloadSound,
  playPieceHit,
  playPieceMove,
  playPieceReward,
  playPingSound,
  playStackAlertSound,
  playUiTap,
  playUnoCallSound,
  playWinFanfare,
  playYourTurnChime,
  setSoundMuted,
  setSoundVolume,
} from '../utils/sound';
import { ChatBox } from './ChatBox';
import { LudoBoard } from './LudoBoard';
import { UnoCard } from './UnoCard';

interface GameWorkspaceProps {
  roomState: RoomState;
  theme: ThemeMode;
  reduceMotion?: boolean;
  chatMessages: ChatMessage[];
  lastPing?: PingEvent | null;
  autoRotate: boolean;
  clockOffsetMs: number;
  onToggleTheme: () => void;
  onToggleReduceMotion?: () => void;
  onSendChat: (text: string) => void;
  onSendPing?: () => void;
  onCopyInvite: () => void;
  onToggleRotate: () => void;
  onOpenRules: () => void;
  onLeave: () => void;
  onSelectCard: (cardId: number) => void;
  onTokenClick: (tokenId: string) => void;
  onDrawCard: () => void;
  onPassAfterDraw: () => void;
  onSkipWildMove: () => void;
  onCancelPending: () => void;
  onTakePendingDraw: () => void;
  onCallUno: () => void;
  onCatchUno: (targetId: number) => void;
  onHandClearDeploy: () => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

function describeTopMatch(topCard: Card | undefined, activeColor: string): string {
  const cName = activeColor.charAt(0).toUpperCase() + activeColor.slice(1);
  if (!topCard || topCard.color === 'wild') return `a ${cName} card`;
  if (topCard.type === 'number') {
    const article = topCard.label === '8' ? 'an' : 'a';
    return `a ${cName} card or ${article} ${topCard.label}`;
  }
  return `a ${cName} card or ${topCard.label}`;
}

function formatCardChip(card: Card): string {
  if (card.color === 'wild') {
    return card.type === 'wild4' ? 'Wild +4' : 'Wild';
  }
  const colorName = card.color.charAt(0).toUpperCase() + card.color.slice(1);
  return `${colorName} ${card.label}`;
}

function describeCardTitle(card: Card): string {
  if (card.color === 'wild') return card.type === 'wild4' ? 'Wild +4' : 'Wild';
  const colorName = card.color.charAt(0).toUpperCase() + card.color.slice(1);
  return `${colorName} ${card.label}`;
}

function describeCardEffect(card: Card, gameMode: string): string {
  const simple = gameMode === 'simple';
  switch (card.type) {
    case 'skip':
      return 'Skips the next player — they lose their turn.';
    case 'reverse':
      return simple
        ? 'Flips turn order (acts as Skip with 2 players).'
        : 'Flips turn order and pieces move backward for 1 round.';
    case 'draw2':
      return 'Next player draws 2 unless they stack +2, Wild, or Wild +4.';
    case 'wild':
      return 'Play anytime. Pick the next color; you may also move a piece 1 space.';
    case 'wild4':
      return simple
        ? 'Play anytime. Pick the next color; next player draws 4 unless they stack Wild or Wild +4.'
        : 'Play anytime. Pick the next color, knock 1 shield off a rival piece, and next player draws 4 unless they stack.';
    default:
      if (card.num === 0) {
        return simple
          ? 'Brings a piece out of base onto your start square.'
          : 'Swap one of your outer-track pieces with a rival piece.';
      }
      return simple
        ? `Move a piece ${card.num} spaces. Playing your own color also brings a piece out.`
        : `Move a piece ${card.num} spaces. Three matching colors in a row brings a piece out.`;
  }
}

const TurnCountdown = memo(function TurnCountdown({
  deadline,
  clockOffsetMs,
  active,
  className,
}: {
  deadline: number | null;
  clockOffsetMs: number;
  active: boolean;
  className: string;
}) {
  const [sec, setSec] = useState<number | null>(() => {
    if (!active || !deadline) return null;
    return Math.ceil(Math.max(0, deadline - (Date.now() + clockOffsetMs)) / 1000);
  });

  useEffect(() => {
    if (!active || !deadline) {
      setSec(null);
      return;
    }
    const update = () => {
      const rem = Math.ceil(Math.max(0, deadline - (Date.now() + clockOffsetMs)) / 1000);
      setSec((prev) => (prev === rem ? prev : rem));
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [deadline, clockOffsetMs, active]);

  if (sec === null) return null;
  return <span className={`${className} tabular-num`}>{sec}s</span>;
});

export function GameWorkspace({
  roomState,
  theme,
  reduceMotion = false,
  chatMessages,
  lastPing = null,
  autoRotate,
  clockOffsetMs,
  onToggleTheme,
  onToggleReduceMotion,
  onSendChat,
  onSendPing,
  onCopyInvite,
  onToggleRotate,
  onOpenRules,
  onLeave,
  onSelectCard,
  onTokenClick,
  onDrawCard,
  onPassAfterDraw,
  onSkipWildMove,
  onCancelPending,
  onTakePendingDraw,
  onCallUno,
  onCatchUno,
  onHandClearDeploy,
  onNotify,
}: GameWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<'moves' | 'chat'>('moves');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [inspectedCard, setInspectedCard] = useState<Card | null>(null);
  const [isMobileLayout, setIsMobileLayout] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 960px)').matches : false
  );
  const [unreadChat, setUnreadChat] = useState(0);
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [muted, setMuted] = useState(() => isSoundMuted());
  const [soundVol, setSoundVol] = useState(() => Math.round(getSoundVolume() * 100));
  const [boardShake, setBoardShake] = useState<'light' | 'heavy' | null>(null);
  const [chatBubbles, setChatBubbles] = useState<ChatMessage[]>([]);
  const [pingAlert, setPingAlert] = useState<PingEvent | null>(null);
  const [pingCooldown, setPingCooldown] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const handCardsRef = useRef<HTMLDivElement>(null);
  const shakeTimerRef = useRef<number | null>(null);
  const knownChatIdsRef = useRef<Set<string> | null>(null);
  const bubbleTimersRef = useRef<Map<string, number>>(new Map());
  const lastPingIdRef = useRef<string | null>(null);
  const pingAlertTimerRef = useRef<number | null>(null);
  const pingCooldownTimerRef = useRef<number | null>(null);
  const lastSeenCountRef = useRef(chatMessages.length);
  const prevTurnRef = useRef<boolean>(false);
  const prevWinRef = useRef<boolean>(false);
  const lastOverloadTsRef = useRef<number>(0);
  const lastUnoTsRef = useRef<number>(0);
  const prevDrawCountRef = useRef<number>(0);
  const prevHandClearRef = useRef<boolean>(false);
  const prevLastMoveSummaryRef = useRef<string>('');
  const prevDiscardCountRef = useRef<number | null>(null);
  const prevGamePhaseRef = useRef<string | null>(null);

  useModalFocus(drawerRef, drawerOpen);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 960px)');
    const sync = () => setIsMobileLayout(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const triggerBoardShake = useCallback(
    (kind: 'light' | 'heavy') => {
      if (reduceMotion) return;
      if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current);
      setBoardShake(kind);
      shakeTimerRef.current = window.setTimeout(
        () => setBoardShake(null),
        kind === 'heavy' ? 320 : 210
      );
    },
    [reduceMotion]
  );

  useEffect(() => {
    const bubbleTimers = bubbleTimersRef.current;
    return () => {
      if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current);
      if (pingAlertTimerRef.current) window.clearTimeout(pingAlertTimerRef.current);
      if (pingCooldownTimerRef.current) window.clearTimeout(pingCooldownTimerRef.current);
      for (const id of bubbleTimers.values()) {
        window.clearTimeout(id);
      }
      bubbleTimers.clear();
    };
  }, []);

  // Auto-dismissing on-screen chat dialogue bubbles when messages arrive
  useEffect(() => {
    if (knownChatIdsRef.current === null) {
      knownChatIdsRef.current = new Set(chatMessages.map((m) => m.id));
      return;
    }
    const fresh: ChatMessage[] = [];
    for (const msg of chatMessages) {
      if (!knownChatIdsRef.current.has(msg.id)) {
        knownChatIdsRef.current.add(msg.id);
        fresh.push(msg);
      }
    }
    if (fresh.length === 0) return;

    const viewingChat = drawerOpen && activeTab === 'chat';
    if (viewingChat) return;

    const hasIncoming = fresh.some((m) => m.senderSeat !== roomState.mySeat);
    if (hasIncoming) {
      playChatPopSound();
    }

    setChatBubbles((prev) => [...prev, ...fresh].slice(-3));
    for (const msg of fresh) {
      const existing = bubbleTimersRef.current.get(msg.id);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        setChatBubbles((prev) => prev.filter((b) => b.id !== msg.id));
        bubbleTimersRef.current.delete(msg.id);
      }, 4400);
      bubbleTimersRef.current.set(msg.id, timer);
    }
  }, [chatMessages, drawerOpen, activeTab, roomState.mySeat]);

  // Incoming room Ping sound + auto-dismissing visual ping alert
  useEffect(() => {
    if (!lastPing || lastPing.id === lastPingIdRef.current) return;
    lastPingIdRef.current = lastPing.id;
    playPingSound();
    try {
      navigator.vibrate?.([75, 45, 75]);
    } catch {
      // Ignore vibration permission blocks
    }
    setPingAlert(lastPing);
    if (pingAlertTimerRef.current) window.clearTimeout(pingAlertTimerRef.current);
    pingAlertTimerRef.current = window.setTimeout(() => {
      setPingAlert(null);
    }, 3400);
  }, [lastPing]);

  useEffect(() => {
    document.documentElement.classList.add('is-playing');
    document.body.classList.add('is-playing');
    return () => {
      document.documentElement.classList.remove('is-playing');
      document.body.classList.remove('is-playing');
    };
  }, []);

  useEffect(() => {
    if (drawerOpen && activeTab === 'chat') {
      lastSeenCountRef.current = chatMessages.length;
      setUnreadChat(0);
    } else if (chatMessages.length > lastSeenCountRef.current) {
      setUnreadChat((prev) => prev + (chatMessages.length - lastSeenCountRef.current));
      lastSeenCountRef.current = chatMessages.length;
    }
  }, [chatMessages.length, activeTab, drawerOpen]);

  const g = roomState.game;
  const isMyTurnNow = Boolean(g && g.phase !== 'gameover' && g.currentPlayerIndex === roomState.mySeat);
  const isWinNow = Boolean(g && g.phase === 'gameover' && g.winnerId !== null);

  useEffect(() => {
    if (isMyTurnNow && !prevTurnRef.current) {
      playYourTurnChime();
    }
    prevTurnRef.current = isMyTurnNow;
  }, [isMyTurnNow]);

  useEffect(() => {
    if (isWinNow && !prevWinRef.current) {
      playWinFanfare();
    }
    prevWinRef.current = isWinNow;
  }, [isWinNow]);

  // Sound + toast notifications for Overload burns, UNO calls/catches, Hand Clear, Stack, and Hits
  useEffect(() => {
    const ev = g?.lastOverloadEvent;
    if (!ev || ev.ts === lastOverloadTsRef.current) return;
    lastOverloadTsRef.current = ev.ts;
    playOverloadSound();
    triggerBoardShake(ev.knockedBack ? 'heavy' : 'light');
    if (!onNotify) return;
    if (ev.kind === 'burn') {
      onNotify(
        `${ev.playerName} went over 8 cards and burned ${ev.count ?? 2} random cards.`,
        'error'
      );
    } else if (ev.kind === 'shield' && ev.playerId === roomState.mySeat) {
      onNotify(
        ev.knockedBack
          ? 'Too many cards! One of your pieces went back to base.'
          : 'Too many cards! One of your pieces lost 1 shield.',
        'error'
      );
    }
  }, [g?.lastOverloadEvent, roomState.mySeat, onNotify, triggerBoardShake]);

  useEffect(() => {
    const ev = g?.lastUnoEvent;
    if (!ev || ev.ts === lastUnoTsRef.current) return;
    lastUnoTsRef.current = ev.ts;
    if (ev.kind === 'caught') {
      playCaughtSound();
      triggerBoardShake('heavy');
      onNotify?.(
        `${ev.catcherName} caught ${ev.targetName} without UNO! (+${ev.drawnCount ?? 2} cards)`,
        'error'
      );
    } else if (ev.kind === 'called') {
      playUnoCallSound();
      if (!ev.preArmed) {
        onNotify?.(`${ev.playerName} called UNO!`, 'info');
      }
    }
  }, [g?.lastUnoEvent, onNotify, triggerBoardShake]);

  useEffect(() => {
    const currDraw = g?.pendingDrawCount || 0;
    if (currDraw > prevDrawCountRef.current && currDraw > 0) {
      playStackAlertSound();
    }
    prevDrawCountRef.current = currDraw;
  }, [g?.pendingDrawCount]);

  useEffect(() => {
    const isHc = g?.phase === 'hand_clear_bonus';
    if (isHc && !prevHandClearRef.current) {
      playHandClearSound();
    }
    prevHandClearRef.current = isHc;
  }, [g?.phase]);

  useEffect(() => {
    const summary = g?.lastMove?.summary || '';
    if (summary && summary !== prevLastMoveSummaryRef.current) {
      if (summary.includes('hit ') || summary.includes('sent ')) {
        playPieceHit();
        triggerBoardShake(summary.includes('sent ') ? 'heavy' : 'light');
      } else if (summary.includes('brought a piece out') || summary.includes('home')) {
        playPieceReward();
      }
    }
    prevLastMoveSummaryRef.current = summary;
  }, [g?.lastMove, triggerBoardShake]);

  // Tactile audio cues for opponent / bot card snaps and draws
  useEffect(() => {
    if (!g) return;
    if (prevDiscardCountRef.current !== null && g.discardCount > prevDiscardCountRef.current) {
      const iAmChoosingStep =
        g.currentPlayerIndex === roomState.mySeat &&
        (g.phase === 'choose_color' || g.phase === 'choose_action');
      const iJustPlayed = g.lastMove?.playerId === roomState.mySeat && !iAmChoosingStep;
      const opponentPlayed =
        g.currentPlayerIndex !== roomState.mySeat || (!iAmChoosingStep && !iJustPlayed);
      if (opponentPlayed && !iJustPlayed && !iAmChoosingStep) {
        playCardSnap();
      }
    }
    prevDiscardCountRef.current = g.discardCount;

    if (
      prevGamePhaseRef.current === 'playing' &&
      (g.phase === 'drawn_decision' || g.phase === 'drawn_unplayable') &&
      g.currentPlayerIndex !== roomState.mySeat
    ) {
      playCardDraw();
    }
    prevGamePhaseRef.current = g.phase;
  }, [g, g?.discardCount, g?.phase, g?.currentPlayerIndex, g?.lastMove?.playerId, roomState.mySeat]);

  const handleOpponentTokenMove = useCallback(() => {
    playPieceMove();
  }, []);

  const playableSet = useMemo(() => new Set(g?.playableCardIds || []), [g?.playableCardIds]);

  if (!g) return null;

  const isSimple = g.gameMode === 'simple';
  const currentPlayer = g.players[g.currentPlayerIndex];
  const isMyTurn = g.currentPlayerIndex === roomState.mySeat;
  const me = g.players[roomState.mySeat];
  const occupiedPlayers = g.players.filter((p) => p.occupied !== false);
  const pendingDrawCount = g.pendingDrawCount || 0;
  const hasPendingDrawForMe = isMyTurn && g.phase === 'playing' && pendingDrawCount > 0;
  const isMyOverload =
    g.phase === 'overload_shield' && g.pendingOverload?.playerId === roomState.mySeat;
  const isMyHandClearAdvance =
    g.phase === 'hand_clear_bonus' &&
    g.pendingHandClear?.playerId === roomState.mySeat &&
    g.pendingHandClear?.step === 'choose_advance';
  const myUnoArmed = Boolean(g.unoCalledBy?.[roomState.mySeat]);
  const catchableSet = new Set(g.catchablePlayerIds || []);
  const catchableOpponents = occupiedPlayers.filter(
    (p) => p.id !== roomState.mySeat && catchableSet.has(p.id)
  );
  const canCallUno =
    g.phase !== 'gameover' &&
    !myUnoArmed &&
    (g.myHand.length === 2 || g.myHand.length === 1);
  const isOverloadedMe = g.myHand.length > OVERLOAD_LIMIT;
  const mustDraw =
    isMyTurn && g.phase === 'playing' && pendingDrawCount === 0 && playableSet.size === 0;
  const canClickHand = isMyTurn && (g.phase === 'playing' || g.phase === 'drawn_decision');

  const activeColorName = g.activeColor.charAt(0).toUpperCase() + g.activeColor.slice(1);
  const meColorName = me ? me.color.charAt(0).toUpperCase() + me.color.slice(1) : 'your color';
  const matchRuleText = describeTopMatch(g.topDiscard, g.activeColor);
  const streak = g.comboStreak;
  const streakColorName = streak.color
    ? streak.color.charAt(0).toUpperCase() + streak.color.slice(1)
    : 'Any';

  let promptText = `${currentPlayer.name} is playing…`;
  if (g.phase === 'gameover' && g.winnerId !== null) {
    promptText =
      g.winnerId === roomState.mySeat ? 'You win!' : `${g.players[g.winnerId].name} wins!`;
  } else if (isMyOverload) {
    promptText = `Over 8 cards (${g.pendingOverload?.handCount}/${OVERLOAD_LIMIT}). Tap one of your pieces to lose 1 shield.`;
  } else if (g.phase === 'overload_shield' && g.pendingOverload) {
    const ovPlayer = g.players[g.pendingOverload.playerId];
    promptText = `${ovPlayer?.name ?? 'Player'} went over 8 cards and is picking a piece…`;
  } else if (isMyHandClearAdvance) {
    promptText = 'Empty-hand reward: bring a piece out or tap a glowing piece (+5).';
  } else if (g.phase === 'hand_clear_bonus' && g.pendingHandClear) {
    const hcPlayer = g.players[g.pendingHandClear.playerId];
    promptText =
      g.pendingHandClear.playerId === roomState.mySeat
        ? 'Empty hand! Pick your reward.'
        : `${hcPlayer?.name ?? 'Player'} is picking an empty-hand reward…`;
  } else if (hasPendingDrawForMe) {
    const stackMsg =
      g.pendingDrawTier === 'wild4'
        ? 'stack Wild or Wild +4'
        : 'stack +2, Wild, or Wild +4';
    promptText = `Facing +${pendingDrawCount}. Take +${pendingDrawCount} or ${stackMsg}.`;
  } else if (isMyTurn) {
    if (mustDraw) {
      promptText = 'No match in hand. Tap the deck to draw.';
    } else if (g.phase === 'playing') {
      promptText = `Play ${matchRuleText}, or a Wild`;
    } else if (g.phase === 'drawn_decision') {
      promptText = 'That card fits! Play it now or pass.';
    } else if (g.phase === 'drawn_unplayable') {
      promptText = 'No match. Passing turn…';
    } else if (g.phase === 'choose_color') {
      promptText = 'Pick the next active color';
    } else if (g.phase === 'choose_action' && g.pendingPlay) {
      const step = g.pendingPlay.step;
      if (step === 'move_token') {
        const dirLabel = g.reverseMoveTurnsLeft > 0 ? 'backward' : 'forward';
        promptText = `Tap a glowing piece to move ${g.pendingPlay.steps} ${dirLabel}`;
      } else if (step === 'wild_move_optional') {
        promptText = 'Tap a glowing piece to move 1 space, or skip';
      } else if (step === 'swap_select_own') {
        promptText = 'Tap one of your outer-track pieces to swap';
      } else if (step === 'swap_select_opponent') {
        promptText = 'Tap a rival piece to swap places with';
      } else if (step === 'wild4_damage') {
        promptText = 'Tap a rival piece to remove 1 shield';
      }
    }
  } else if (g.phase === 'playing') {
    if (pendingDrawCount > 0) {
      promptText = `${currentPlayer.name} is eyeing the +${pendingDrawCount} stack…`;
    } else if (currentPlayer.isBot) {
      promptText = `${currentPlayer.name} is checking their hand…`;
    }
  } else if (g.phase === 'drawn_decision') {
    promptText = `${currentPlayer.name} drew a card and is deciding…`;
  } else if (g.phase === 'drawn_unplayable') {
    promptText = `${currentPlayer.name} drew no match, passing…`;
  } else if (g.phase === 'choose_color') {
    promptText = `${currentPlayer.name} is picking a color…`;
  } else if (g.phase === 'choose_action' && g.pendingPlay) {
    const step = g.pendingPlay.step;
    if (step === 'swap_select_own' || step === 'swap_select_opponent') {
      promptText = `${currentPlayer.name} is lining up a swap…`;
    } else if (step === 'wild4_damage') {
      promptText = `${currentPlayer.name} is picking a target…`;
    } else {
      promptText = `${currentPlayer.name} is choosing a piece…`;
    }
  }

  const visibleLogs = showAllLogs ? g.logs : g.logs.slice(0, 8);
  const latestLog = g.logs[0];
  const recentDiscards =
    g.recentDiscards && g.recentDiscards.length > 0
      ? g.recentDiscards
      : g.topDiscard
      ? [g.topDiscard]
      : [];
  const topCardAuthor =
    g.lastMove?.card && g.topDiscard && g.lastMove.card.id === g.topDiscard.id
      ? {
          name: g.lastMove.playerId === roomState.mySeat ? 'You' : g.lastMove.playerName,
          color: g.lastMove.playerColor,
        }
      : null;
  const myBaseRemaining = me ? me.tokens.filter((t) => t.status === 'base').length : 0;
  const showDirectionInTopBar = !isSimple || g.turnDirection === -1 || g.reverseMoveTurnsLeft > 0;
  const isActiveMyTurn = isMyTurn && g.phase !== 'gameover';
  const isBonusHitTurn =
    isActiveMyTurn &&
    Boolean(
      g.lastMove &&
        g.lastMove.playerId === roomState.mySeat &&
        g.lastMove.summary.includes('Play again!')
    );

  // Center first playable card in mobile scroll rail when turn activates
  useEffect(() => {
    if (!isActiveMyTurn || !isMobileLayout) return;
    const container = handCardsRef.current;
    if (!container || container.scrollWidth <= container.clientWidth + 4) return;
    const firstPlayable = container.querySelector<HTMLElement>('[data-playable="true"]');
    if (firstPlayable) {
      firstPlayable.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [isActiveMyTurn, isMobileLayout, g.turnCount, g.drawnCardId]);

  const handleToggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
    if (!next) playUiTap();
  };

  const handleVolumeChange = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, pct));
    setSoundVol(clamped);
    setSoundVolume(clamped / 100);
    setMuted(clamped === 0);
  };

  const openDrawer = (tab: 'moves' | 'chat') => {
    playUiTap();
    setActiveTab(tab);
    setDrawerOpen(true);
    if (tab === 'chat') {
      setChatBubbles([]);
    }
  };

  const handleSendPingClick = () => {
    if (pingCooldown || !onSendPing) return;
    setPingCooldown(true);
    onSendPing();
    if (pingCooldownTimerRef.current) window.clearTimeout(pingCooldownTimerRef.current);
    pingCooldownTimerRef.current = window.setTimeout(() => {
      setPingCooldown(false);
    }, 2600);
  };

  const handleCardSelect = useCallback(
    (cardId: number) => {
      if (canClickHand && playableSet.has(cardId)) {
        playCardSnap();
      }
      onSelectCard(cardId);
    },
    [canClickHand, playableSet, onSelectCard]
  );

  const handleDrawClick = () => {
    if (mustDraw) {
      playCardDraw();
    }
    onDrawCard();
  };

  const handleBoardTokenClick = useCallback(
    (tokenId: string) => {
      playPieceMove();
      onTokenClick(tokenId);
    },
    [onTokenClick]
  );

  return (
    <section
      className={`screen screen--game ${
        isActiveMyTurn ? `is-my-turn-screen my-turn--${me.color}` : ''
      }`}
    >
      {/* Top Floating Game HUD */}
      <header className="top-hud">
        <div className="top-hud-left">
          <button
            type="button"
            className="room-badge room-badge--compact"
            title="Copy invite link"
            aria-label={`Copy invite link for room ${roomState.roomCode}`}
            onClick={onCopyInvite}
          >
            <span className="room-badge-label">Room</span>
            <span className="room-badge-code">{roomState.roomCode}</span>
          </button>

          <span className="hud-pill hide-sm">{isSimple ? 'Simple' : 'Hybrid'}</span>

          {showDirectionInTopBar && (
            <div className="hud-pill" title="Turn order direction">
              <svg
                className="meta-icon"
                viewBox="0 0 24 24"
                style={{ transform: g.turnDirection === 1 ? 'scaleX(1)' : 'scaleX(-1)' }}
                aria-hidden="true"
              >
                <path
                  d="M21 12a9 9 0 1 1-2.64-6.36"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
                <path
                  d="M21 3v6h-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="hide-md">{g.turnDirection === 1 ? 'CW' : 'CCW'}</span>
            </div>
          )}

          {g.reverseMoveTurnsLeft > 0 && (
            <div className="hud-pill hud-pill--warn" title="Pieces move backward">
              <span>Reverse</span>
              <span className="tabular-num">
                {g.reverseMoveTurnsLeft} {g.reverseMoveTurnsLeft === 1 ? 'turn' : 'turns'}
              </span>
            </div>
          )}
        </div>

        <div className="top-hud-right">
          <button
            type="button"
            className={`btn btn--ghost btn--sm uno-hud-btn ${myUnoArmed ? 'is-armed' : ''}`}
            disabled={!canCallUno}
            title="Call UNO when holding 2 cards or within 5 seconds of 1 card"
            onClick={onCallUno}
          >
            {myUnoArmed ? 'UNO ✓' : 'UNO'}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm hide-xs"
            title={muted ? 'Unmute game sounds' : 'Mute game sounds'}
            aria-label={muted ? 'Unmute game sounds' : 'Mute game sounds'}
            onClick={handleToggleSound}
          >
            {muted ? (
              <VolumeX className="btn-icon" aria-hidden="true" />
            ) : (
              <Volume2 className="btn-icon" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm hud-chat-btn"
            title="Open moves log & room chat"
            aria-label="Open moves log & room chat"
            onClick={() => openDrawer('moves')}
          >
            <ScrollText className="btn-icon" aria-hidden="true" />
            <span className="hide-sm">Moves</span>
            {unreadChat > 0 && <span className="hud-unread-dot" aria-hidden="true" />}
          </button>

          <div className="hud-menu-wrap" ref={menuWrapRef}>
            <button
              type="button"
              className={`btn btn--ghost btn--sm ${menuOpen ? 'is-menu-open' : ''}`}
              title="Table menu & settings"
              aria-label="Table menu & settings"
              aria-expanded={menuOpen}
              onClick={() => {
                playUiTap();
                setMenuOpen((v) => !v);
              }}
            >
              <SlidersHorizontal className="btn-icon" aria-hidden="true" />
              <span className="hide-md">Menu</span>
            </button>

            {menuOpen && (
              <div className="hud-menu-popover" role="menu" aria-label="Table settings">
                <button
                  type="button"
                  role="menuitem"
                  className="hud-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenRules();
                  }}
                >
                  <HelpCircle className="btn-icon" aria-hidden="true" />
                  <span>How to Play</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="hud-menu-item"
                  onClick={() => {
                    onToggleRotate();
                    setMenuOpen(false);
                  }}
                >
                  <RefreshCw className="btn-icon" aria-hidden="true" />
                  <span>Corner: {autoRotate ? 'Mine' : 'Fixed'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="hud-menu-item"
                  onClick={() => {
                    onToggleTheme();
                    setMenuOpen(false);
                  }}
                >
                  {theme === 'dark' ? (
                    <Sun className="btn-icon" aria-hidden="true" />
                  ) : (
                    <Moon className="btn-icon" aria-hidden="true" />
                  )}
                  <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
                </button>
                {onToggleReduceMotion && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={Boolean(reduceMotion)}
                    className="hud-menu-item"
                    onClick={() => {
                      onToggleReduceMotion();
                      setMenuOpen(false);
                    }}
                  >
                    <span className="hud-menu-badge">FX</span>
                    <span>Effects: {reduceMotion ? 'Minimal' : 'Full'}</span>
                  </button>
                )}

                <div className="hud-menu-volume">
                  <label htmlFor="hud-sound-slider" className="hud-menu-vol-label">
                    {muted || soundVol === 0 ? (
                      <VolumeX className="tab-icon" aria-hidden="true" />
                    ) : (
                      <Volume2 className="tab-icon" aria-hidden="true" />
                    )}
                    <span>Vol</span>
                  </label>
                  <input
                    id="hud-sound-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={muted ? 0 : soundVol}
                    className="drawer-audio-slider"
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  />
                  <span className="drawer-audio-pct tabular-num">{muted ? 0 : soundVol}%</span>
                </div>

                <div className="hud-menu-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="hud-menu-item hud-menu-item--danger"
                  onClick={() => {
                    setMenuOpen(false);
                    onLeave();
                  }}
                >
                  <LogOut className="btn-icon" aria-hidden="true" />
                  <span>Leave Table</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main 3-Zone Tabletop Arena (No SaaS Sidebar) */}
      <main className="table-arena">
        <h1 className="sr-only">Fourfold Game Table</h1>
        {/* Left Zone (Desktop) / Top Compact Row (Mobile): Player Seat Medallions */}
        <section
          className={`seats-zone seats-zone--count-${occupiedPlayers.length}`}
          aria-label="Players around the table"
        >
          {occupiedPlayers.map((p) => {
            const isCurrent = p.id === g.currentPlayerIndex && g.phase !== 'gameover';
            const isMe = p.id === roomState.mySeat;
            const dotClass = p.isBot ? 'dot-bot' : p.online ? 'dot-online' : 'dot-offline';
            const fanCount = Math.min(5, Math.max(0, p.cardCount));
            const orderedTokens = p.tokens.slice().sort((a, b) => {
              const rank = { finished: 0, active: 1, base: 2 };
              return rank[a.status] - rank[b.status];
            });
            const wasLastActor = g.lastMove?.playerId === p.id;

            return (
              <div
                key={p.id}
                className={[
                  'seat-plaque',
                  `seat-plaque--${p.color}`,
                  isCurrent ? 'is-active' : '',
                  isMe ? 'is-me' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="seat-plaque-top">
                  <span className={`seat-emblem seat-emblem--${p.color}`}>
                    <span
                      className={`presence-dot ${dotClass}`}
                      title={p.isBot ? 'Bot' : p.online ? 'Online' : 'Offline'}
                    />
                  </span>
                  <div className="seat-identity">
                    <span className="seat-plaque-name">
                      {p.name}
                      <span className="hide-sm">{isMe ? ' (You)' : p.isBot ? ' · Bot' : ''}</span>
                      {isCurrent && p.isBot && (
                        <span className="bot-thinking-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                      )}
                    </span>
                    <div className="seat-pips-row">
                      <span
                        className="player-token-pips"
                        title="Ring = Base, Filled = On Board, Check = Home"
                      >
                        {orderedTokens.map((t) => (
                          <span
                            key={t.id}
                            className={`mini-tok mini-tok--${t.color} is-${t.status}`}
                          >
                            {t.status === 'finished' ? '✓' : ''}
                          </span>
                        ))}
                      </span>
                    </div>
                  </div>

                  <div className="seat-cards-visual" title={`${p.cardCount} cards in hand`}>
                    <div className="mini-card-fan" aria-hidden="true">
                      {Array.from({ length: fanCount }).map((_, idx) => (
                        <span
                          key={idx}
                          className="mini-back-card"
                          style={{
                            transform: `rotate(${(idx - (fanCount - 1) / 2) * 7}deg)`,
                          }}
                        />
                      ))}
                    </div>
                    <span className="seat-card-num tabular-num">{p.cardCount}</span>
                  </div>

                  {isMobileLayout && (
                    <div className="seat-plaque-flags">
                      {!isMe && catchableSet.has(p.id) && (
                        <button
                          type="button"
                          className="caught-btn"
                          onClick={() => onCatchUno(p.id)}
                        >
                          CAUGHT!
                        </button>
                      )}
                      {!isMe && g.unoCalledBy?.[p.id] && p.cardCount === 1 && (
                        <span className="uno-safe-chip">UNO!</span>
                      )}
                      {p.cardCount > OVERLOAD_LIMIT && (
                        <span className="overload-chip tabular-num">
                          {p.cardCount}/{OVERLOAD_LIMIT}
                        </span>
                      )}
                    </div>
                  )}

                  {isCurrent && (
                    <TurnCountdown
                      deadline={roomState.turnDeadline}
                      clockOffsetMs={clockOffsetMs}
                      active={roomState.status === 'playing' && g.phase !== 'gameover'}
                      className="seat-turn-timer"
                    />
                  )}
                </div>

                {!isMobileLayout && (
                  <>
                    {!isMe && catchableSet.has(p.id) && (
                      <button
                        type="button"
                        className="caught-btn"
                        onClick={() => onCatchUno(p.id)}
                      >
                        CAUGHT!
                      </button>
                    )}

                    {!isMe && g.unoCalledBy?.[p.id] && p.cardCount === 1 && (
                      <span className="uno-safe-chip">UNO!</span>
                    )}

                    {p.cardCount > OVERLOAD_LIMIT && (
                      <span className="overload-chip tabular-num">
                        Over 8 ({p.cardCount}/{OVERLOAD_LIMIT})
                      </span>
                    )}

                    {wasLastActor && g.lastMove && (
                      <div className="seat-last-tag">
                        <span className="seat-last-label">Last:</span>
                        {g.lastMove.card ? (
                          <span className={`last-card-chip last-card-chip--${g.lastMove.card.color}`}>
                            {formatCardChip(g.lastMove.card)}
                          </span>
                        ) : (
                          <span className="seat-last-text">{g.lastMove.summary}</span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </section>

        {/* Centerpiece: Self-Sizing Sculpted Ludo Board */}
        <div className="board-column">
          <div className={`board-stage ${boardShake ? `is-shake-${boardShake}` : ''}`}>
            <LudoBoard
              roomState={roomState}
              autoRotate={autoRotate}
              reduceMotion={reduceMotion}
              onTokenClick={handleBoardTokenClick}
              onOpponentTokenMove={handleOpponentTokenMove}
            />
          </div>
        </div>

        {/* Right Zone (Desktop) / Below-Board Strip (Mobile): Card Dealer Mat */}
        <section className="dealer-zone" aria-label="Draw deck and discard pile">
          <div className="dealer-mat">
            <div className="piles-row">
              {pendingDrawCount > 0 && (
                <div className="pending-draw-chip tabular-num" role="status">
                  Stack +{pendingDrawCount}
                </div>
              )}
              <button
                type="button"
                disabled={!mustDraw}
                className={`pile-slot draw-pile ${mustDraw ? 'is-forced-draw' : ''}`}
                title="Tap to draw 1 card when you have no valid play"
                onClick={handleDrawClick}
              >
                <div className="deck-stack">
                  <span className="deck-layer deck-layer--2" aria-hidden="true" />
                  <span className="deck-layer deck-layer--1" aria-hidden="true" />
                  <div className="uno-card uno-card--back">
                    <span className="uno-back-oval">Draw</span>
                    <span className="deck-count-badge tabular-num">{g.deckCount}</span>
                  </div>
                </div>
                <span className="pile-caption">
                  {mustDraw ? 'Tap to Draw!' : 'Deck'}
                </span>
                {(g.burnCount || 0) > 0 && (
                  <span className="burn-pile-pill tabular-num" title="Burned cards reshuffle when Deck runs out">
                    Burned: {g.burnCount}
                  </span>
                )}
              </button>

              <div className="pile-slot discard-pile">
                <div
                  className="discard-stack"
                  aria-label={`Played card stack. Top card: ${g.topDiscard ? formatCardChip(g.topDiscard) : 'None'}`}
                >
                  {recentDiscards.map((card, idx) => {
                    const depth = recentDiscards.length - 1 - idx;
                    const isTop = depth === 0;
                    const style = isTop
                      ? undefined
                      : ({
                          '--stack-x': `${-depth * 7}px`,
                          '--stack-y': `${-depth * 3}px`,
                          '--stack-rot': `${-depth * 5}deg`,
                          zIndex: idx + 1,
                        } as React.CSSProperties);
                    return (
                      <div
                        key={card.id}
                        className={`discard-layer-item ${isTop ? 'is-top' : 'is-under'}`}
                        style={isTop ? { zIndex: idx + 2 } : style}
                      >
                        {isTop ? (
                          <UnoCard
                            card={card}
                            gameMode={g.gameMode}
                            compact
                            ringColor={card.color === 'wild' ? g.activeColor : undefined}
                          />
                        ) : (
                          <div className="discard-under-card" aria-hidden="true" />
                        )}
                      </div>
                    );
                  })}
                </div>
                <span className={`discard-match-tag discard-match-tag--${g.activeColor}`}>
                  {activeColorName}
                  {g.topDiscard && g.topDiscard.color !== 'wild'
                    ? ` · ${g.topDiscard.label}`
                    : ''}
                </span>
                {topCardAuthor && (
                  <span className="discard-played-by">
                    <span className={`color-dot color-dot--${topCardAuthor.color}`} />
                    <span>By {topCardAuthor.name}</span>
                  </span>
                )}
              </div>
            </div>

            {isMobileLayout ? (
              <div className="dealer-mobile-side">
                <div className="dealer-mobile-top">
                  <div className="hand-turn-status">
                    {isActiveMyTurn ? (
                      <span className={`your-turn-badge your-turn-badge--${me.color}`}>
                        <span>{isBonusHitTurn ? 'Bonus Turn!' : 'Your Turn'}</span>
                        <TurnCountdown
                          deadline={roomState.turnDeadline}
                          clockOffsetMs={clockOffsetMs}
                          active={roomState.status === 'playing' && g.phase !== 'gameover'}
                          className="your-turn-timer"
                        />
                      </span>
                    ) : (
                      <span className="other-turn-badge">
                        <span className={`color-dot color-dot--${currentPlayer.color}`} />
                        <span>{currentPlayer.name}</span>
                        {currentPlayer.isBot && (
                          <span className="bot-thinking-dots" aria-hidden="true">
                            <span />
                            <span />
                            <span />
                          </span>
                        )}
                      </span>
                    )}
                    {!isActiveMyTurn && (
                      <TurnCountdown
                        deadline={roomState.turnDeadline}
                        clockOffsetMs={clockOffsetMs}
                        active={roomState.status === 'playing' && g.phase !== 'gameover'}
                        className="other-turn-timer"
                      />
                    )}
                  </div>

                  <div className="hand-comms-bar" aria-label="Quick room ping and chat">
                    {onSendPing && (
                      <button
                        type="button"
                        className={`comms-chip comms-chip--icon comms-chip--ping ${
                          pingCooldown ? 'is-cooldown' : ''
                        } ${
                          pingAlert && pingAlert.senderSeat !== roomState.mySeat
                            ? 'is-receiving'
                            : ''
                        }`}
                        disabled={pingCooldown}
                        onClick={handleSendPingClick}
                        title={pingCooldown ? 'Ping sent!' : 'Ping players'}
                        aria-label="Ping players in this room"
                      >
                        <BellRing className="comms-chip-icon" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="comms-chip comms-chip--icon comms-chip--chat"
                      onClick={() => openDrawer('chat')}
                      title="Open room chat"
                      aria-label={
                        unreadChat > 0 ? `Open room chat (${unreadChat} unread)` : 'Open room chat'
                      }
                    >
                      <MessageSquare className="comms-chip-icon" aria-hidden="true" />
                      {unreadChat > 0 && (
                        <span className="comms-chip-badge tabular-num">{unreadChat}</span>
                      )}
                    </button>
                  </div>
                </div>

                <div className="dealer-mobile-actions">
                  {isOverloadedMe && (
                    <span className="overload-badge tabular-num">
                      Over 8 ({g.myHand.length}/{OVERLOAD_LIMIT})
                    </span>
                  )}
                  {catchableOpponents.map((opp) => (
                    <button
                      key={`catch-mob-${opp.id}`}
                      type="button"
                      className="caught-callout-btn"
                      onClick={() => onCatchUno(opp.id)}
                    >
                      CAUGHT! {opp.name}
                    </button>
                  ))}
                  {hasPendingDrawForMe && (
                    <button
                      type="button"
                      className="btn btn--primary btn--xs"
                      onClick={onTakePendingDraw}
                    >
                      Take +{pendingDrawCount}
                    </button>
                  )}
                  {isMyHandClearAdvance && g.pendingHandClear?.canDeploy && (
                    <button
                      type="button"
                      className="btn btn--primary btn--xs"
                      onClick={onHandClearDeploy}
                    >
                      Deploy from Base
                    </button>
                  )}
                  {isActiveMyTurn && mustDraw && (
                    <button
                      type="button"
                      className="btn btn--primary btn--xs"
                      onClick={handleDrawClick}
                    >
                      Draw 1 Card
                    </button>
                  )}
                  {isActiveMyTurn && g.phase === 'drawn_decision' && (
                    <button
                      type="button"
                      className="btn btn--secondary btn--xs"
                      onClick={onPassAfterDraw}
                    >
                      Pass Turn
                    </button>
                  )}
                  {isActiveMyTurn &&
                    g.phase === 'choose_action' &&
                    g.pendingPlay?.step === 'wild_move_optional' && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--xs"
                        onClick={onSkipWildMove}
                      >
                        Skip Move
                      </button>
                    )}
                  {isActiveMyTurn && g.phase === 'choose_action' && g.pendingPlay?.canCancel && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--xs"
                      onClick={onCancelPending}
                    >
                      Switch Card
                    </button>
                  )}

                  {isSimple ? (
                    <span
                      className="deploy-pill-compact tabular-num"
                      title={`Play a ${meColorName} card or 0 to deploy`}
                    >
                      {myBaseRemaining} in base
                    </span>
                  ) : (
                    <div className="deploy-status-chip deploy-status-chip--hybrid">
                      <div className="combo-header">
                        <span className="combo-title">Streak</span>
                        <span className="combo-badge tabular-num">
                          {streakColorName} {streak.count}/3
                        </span>
                      </div>
                      <div className="combo-pips">
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className={`combo-pip ${
                              i < streak.count && streak.color ? `is-filled--${streak.color}` : ''
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <>
                {isSimple ? (
                  <div className="deploy-status-chip" title={`Play a ${meColorName} card or 0 to deploy`}>
                    <span className="combo-badge tabular-num">{myBaseRemaining} in base</span>
                    <span className="deploy-chip-hint hide-sm">{meColorName} or 0 deploys</span>
                  </div>
                ) : (
                  <div className="deploy-status-chip deploy-status-chip--hybrid">
                    <div className="combo-header">
                      <span className="combo-title">Streak</span>
                      <span className="combo-badge tabular-num">
                        {streakColorName} {streak.count}/3
                      </span>
                    </div>
                    <div className="combo-pips">
                      {[0, 1, 2].map((i) => (
                        <span
                          key={i}
                          className={`combo-pip ${
                            i < streak.count && streak.color ? `is-filled--${streak.color}` : ''
                          }`}
                        />
                      ))}
                    </div>
                    {me && (
                      <p className="own-combo-line">
                        Yours: {me.ownColorCombo}/3
                      </p>
                    )}
                  </div>
                )}

                {latestLog && (
                  <button
                    type="button"
                    className="latest-move-chip"
                    title="Open full moves log"
                    onClick={() => openDrawer('moves')}
                  >
                    <span className={`color-dot color-dot--${latestLog.color || 'wild'}`} />
                    <span className="latest-move-text">{latestLog.text}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </section>
      </main>

      {/* Bottom Floating Hand Rail (No Heavy Footer Slab) */}
      <footer
        className={`hand-rail ${isActiveMyTurn ? `is-my-turn hand-rail--${me.color}` : ''}`}
        aria-label="Your private hand"
      >
        {!isMobileLayout && (
          <div className="hand-hud-pill">
            <div className="hand-turn-status">
              {isActiveMyTurn ? (
                <span className={`your-turn-badge your-turn-badge--${me.color}`}>
                  <span>{isBonusHitTurn ? 'Hit! Play Again' : 'Your Turn'}</span>
                  <TurnCountdown
                    deadline={roomState.turnDeadline}
                    clockOffsetMs={clockOffsetMs}
                    active={roomState.status === 'playing' && g.phase !== 'gameover'}
                    className="your-turn-timer"
                  />
                </span>
              ) : (
                <span className="other-turn-badge">
                  <span className={`color-dot color-dot--${currentPlayer.color}`} />
                  <span>{currentPlayer.name}&apos;s turn</span>
                  {currentPlayer.isBot && (
                    <span className="bot-thinking-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                  )}
                </span>
              )}
              {!isActiveMyTurn && (
                <TurnCountdown
                  deadline={roomState.turnDeadline}
                  clockOffsetMs={clockOffsetMs}
                  active={roomState.status === 'playing' && g.phase !== 'gameover'}
                  className="other-turn-timer"
                />
              )}
            </div>

            <div className="hand-dock-actions">
              {isOverloadedMe && (
                <span className="overload-badge tabular-num">
                  Over 8 ({g.myHand.length}/{OVERLOAD_LIMIT})
                </span>
              )}
              {catchableOpponents.map((opp) => (
                <button
                  key={`catch-hud-${opp.id}`}
                  type="button"
                  className="caught-callout-btn"
                  onClick={() => onCatchUno(opp.id)}
                >
                  CAUGHT! {opp.name}
                </button>
              ))}
              {hasPendingDrawForMe && (
                <button
                  type="button"
                  className="btn btn--primary btn--xs"
                  onClick={onTakePendingDraw}
                >
                  Take +{pendingDrawCount}
                </button>
              )}
              {isMyHandClearAdvance && g.pendingHandClear?.canDeploy && (
                <button
                  type="button"
                  className="btn btn--primary btn--xs"
                  onClick={onHandClearDeploy}
                >
                  Deploy from Base
                </button>
              )}
              {isActiveMyTurn && mustDraw && (
                <button type="button" className="btn btn--primary btn--xs" onClick={handleDrawClick}>
                  Draw 1 Card
                </button>
              )}
              {isActiveMyTurn && g.phase === 'drawn_decision' && (
                <button
                  type="button"
                  className="btn btn--secondary btn--xs"
                  onClick={onPassAfterDraw}
                >
                  Pass Turn
                </button>
              )}
              {isActiveMyTurn &&
                g.phase === 'choose_action' &&
                g.pendingPlay?.step === 'wild_move_optional' && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--xs"
                    onClick={onSkipWildMove}
                  >
                    Skip Move
                  </button>
                )}
              {isActiveMyTurn && g.phase === 'choose_action' && g.pendingPlay?.canCancel && (
                <button
                  type="button"
                  className="btn btn--ghost btn--xs"
                  onClick={onCancelPending}
                >
                  Switch Card
                </button>
              )}
              <span className="hand-hint turn-prompt" role="status">{promptText}</span>
            </div>

            {/* Mobile/Tablet Container-Anchored Comms Controls (Never overlaps board/dealer mat) */}
            <div className="hand-comms-bar" aria-label="Quick room ping and chat">
              {onSendPing && (
                <button
                  type="button"
                  className={`comms-chip comms-chip--ping ${pingCooldown ? 'is-cooldown' : ''} ${
                    pingAlert && pingAlert.senderSeat !== roomState.mySeat ? 'is-receiving' : ''
                  }`}
                  disabled={pingCooldown}
                  onClick={handleSendPingClick}
                  title="Ping everyone in this room"
                  aria-label="Ping players in this room"
                >
                  <BellRing className="comms-chip-icon" aria-hidden="true" />
                  <span>{pingCooldown ? 'Sent!' : 'Ping'}</span>
                </button>
              )}
              <button
                type="button"
                className="comms-chip comms-chip--chat"
                onClick={() => openDrawer('chat')}
                title="Open room chat"
                aria-label={unreadChat > 0 ? `Open room chat (${unreadChat} unread)` : 'Open room chat'}
              >
                <MessageSquare className="comms-chip-icon" aria-hidden="true" />
                <span>Chat</span>
                {unreadChat > 0 && (
                  <span className="comms-chip-badge tabular-num">{unreadChat}</span>
                )}
              </button>
            </div>
          </div>
        )}

        <div
          ref={handCardsRef}
          className={`hand-cards ${!isMyTurn ? 'is-waiting-turn' : ''} ${
            g.myHand.length > 6 ? 'is-crowded' : ''
          }`}
          role="list"
        >
          {g.myHand.map((card, idx) => {
            const isPlayable = canClickHand && playableSet.has(card.id);
            const isDimmed = canClickHand && !isPlayable;
            const total = g.myHand.length;
            const mid = (total - 1) / 2;
            const dist = idx - mid;
            const fanAngle = total > 1 ? Math.max(-10, Math.min(10, dist * 2.1)) : 0;
            const fanOffsetY = total > 2 ? Math.round(Math.abs(dist) * Math.abs(dist) * 0.9) : 0;
            return (
              <div key={card.id} role="listitem" data-playable={isPlayable ? 'true' : undefined}>
                <UnoCard
                  card={card}
                  gameMode={g.gameMode}
                  clickable
                  playable={isPlayable}
                  dimmed={isDimmed}
                  justDrawn={g.drawnCardId === card.id}
                  fanAngle={fanAngle}
                  fanOffsetY={fanOffsetY}
                  onSelect={handleCardSelect}
                  onInspect={setInspectedCard}
                />
              </div>
            );
          })}
        </div>
      </footer>

      {inspectedCard && (
        <div className="card-inspect-popover" role="dialog" aria-label="Card explanation">
          <UnoCard card={inspectedCard} gameMode={g.gameMode} compact />
          <div className="card-inspect-text">
            <strong>{describeCardTitle(inspectedCard)}</strong>
            <span>{describeCardEffect(inspectedCard, g.gameMode)}</span>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            aria-label="Close card explanation"
            onClick={() => setInspectedCard(null)}
          >
            <X className="btn-icon" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Auto-Dismissing Chat Dialogue Bubbles & Room Ping Alert */}
      {(pingAlert || chatBubbles.length > 0) && (
        <div className="chat-dialogue-stack" aria-live="polite">
          {pingAlert && (
            <div
              key={`ping-${pingAlert.id}`}
              className={`ping-dialogue-pill ping-dialogue-pill--${pingAlert.senderColor}`}
              role="status"
            >
              <BellRing className="ping-dialogue-icon" aria-hidden="true" />
              <span className="ping-dialogue-text">
                <strong>
                  {pingAlert.senderSeat === roomState.mySeat ? 'You' : pingAlert.senderName}
                </strong>{' '}
                {pingAlert.targetName &&
                me &&
                pingAlert.targetName === me.name &&
                pingAlert.senderSeat !== roomState.mySeat
                  ? 'pinged you!'
                  : pingAlert.targetName
                  ? `pinged ${pingAlert.targetName}!`
                  : 'pinged the table!'}
              </span>
            </div>
          )}

          {chatBubbles.map((msg) => (
            <button
              key={msg.id}
              type="button"
              className={`chat-dialogue-bubble chat-dialogue-bubble--${msg.senderColor}`}
              onClick={() => openDrawer('chat')}
              title="Tap to open room chat"
            >
              <span className={`color-dot color-dot--${msg.senderColor}`} aria-hidden="true" />
              <span className="chat-dialogue-body">
                <strong className="chat-dialogue-sender">
                  {msg.senderSeat === roomState.mySeat ? 'You' : msg.senderName}:
                </strong>{' '}
                <span className="chat-dialogue-text">{msg.text}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Floating Accessible Ping & Chat Action Buttons (Mobile + Desktop) */}
      {!drawerOpen && (
        <div className="floating-comms-dock" aria-label="Quick room chat and ping controls">
          {onSendPing && (
            <button
              type="button"
              className={`floating-fab floating-fab--ping ${pingCooldown ? 'is-cooldown' : ''} ${
                pingAlert && pingAlert.senderSeat !== roomState.mySeat ? 'is-receiving' : ''
              }`}
              disabled={pingCooldown}
              onClick={handleSendPingClick}
              title="Ping everyone in this room"
              aria-label="Ping players in this room"
            >
              <BellRing className="floating-fab-icon" aria-hidden="true" />
              <span className="floating-fab-label">{pingCooldown ? 'Sent!' : 'Ping'}</span>
            </button>
          )}
          <button
            type="button"
            className="floating-fab floating-fab--chat"
            onClick={() => openDrawer('chat')}
            title="Open room chat"
            aria-label={unreadChat > 0 ? `Open room chat (${unreadChat} unread)` : 'Open room chat'}
          >
            <MessageSquare className="floating-fab-icon" aria-hidden="true" />
            <span className="floating-fab-label">Chat</span>
            {unreadChat > 0 && (
              <span className="floating-fab-badge tabular-num">{unreadChat}</span>
            )}
          </button>
        </div>
      )}

      {/* On-Demand Floating Table Log & Chat Drawer (Off-Board!) */}
      {drawerOpen && (
        <div
          className="drawer-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside
            ref={drawerRef}
            tabIndex={-1}
            className="table-drawer"
            aria-label="Moves history and room chat"
          >
            <div className="drawer-header">
              <div className="panel-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'moves'}
                  className={`tab-btn ${activeTab === 'moves' ? 'is-active' : ''}`}
                  onClick={() => {
                    playUiTap();
                    setActiveTab('moves');
                  }}
                >
                  Moves · {g.logs.length}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'chat'}
                  className={`tab-btn ${activeTab === 'chat' ? 'is-active' : ''}`}
                  onClick={() => {
                    playUiTap();
                    setActiveTab('chat');
                  }}
                >
                  <MessageSquare className="tab-icon" aria-hidden="true" />
                  <span>Chat</span>
                  {unreadChat > 0 && (
                    <span className="unread-badge tabular-num">{unreadChat}</span>
                  )}
                </button>
              </div>
              <div className="drawer-header-actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  aria-label="Close drawer"
                  onClick={() => setDrawerOpen(false)}
                >
                  <X className="btn-icon" aria-hidden="true" />
                </button>
              </div>
            </div>

            {activeTab === 'moves' ? (
              <div className="drawer-moves-body">
                {g.logs.length > 8 && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--xs drawer-all-btn"
                    onClick={() => setShowAllLogs((v) => !v)}
                  >
                    {showAllLogs ? 'Show recent 8' : `Show all (${g.logs.length})`}
                  </button>
                )}
                <ul className="game-log">
                  {visibleLogs.map((entry, idx) => (
                    <li key={`${entry.turn}-${idx}`} className="log-item">
                      <span className={`log-dot color-dot color-dot--${entry.color || 'wild'}`} />
                      <span>{entry.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <ChatBox
                messages={chatMessages}
                mySeat={roomState.mySeat}
                onSend={onSendChat}
              />
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
