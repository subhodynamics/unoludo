export type PlayerColor = 'red' | 'blue' | 'yellow' | 'green';
export type CardColor = PlayerColor | 'wild';
export type CardType = 'number' | 'skip' | 'reverse' | 'draw2' | 'wild' | 'wild4';
export type GameMode = 'simple' | 'hybrid';
export type FinishMode = 'bounce' | 'forgiving' | 'exact';
export type TokenStatus = 'base' | 'active' | 'finished';

export interface Card {
  id: number;
  color: CardColor;
  type: CardType;
  value: string;
  num: number | null;
  label: string;
}

export interface Token {
  id: string;
  playerId: number;
  color: PlayerColor;
  slotIndex: number;
  status: TokenStatus;
  progress: number;
  shields: number;
}

export interface PublicPlayer {
  id: number;
  color: PlayerColor;
  name: string;
  occupied: boolean;
  isBot: boolean;
  online: boolean;
  cardCount: number;
  tokens: Token[];
  ownColorCombo: number;
}

export interface LobbySeat {
  seatIndex: number;
  color: PlayerColor;
  name: string;
  occupied: boolean;
  isBot: boolean;
  online: boolean;
}

export interface PendingPlay {
  card: Card;
  playerId: number;
  step:
    | 'choose_color'
    | 'move_token'
    | 'wild_move_optional'
    | 'swap_select_own'
    | 'swap_select_opponent'
    | 'wild4_damage';
  steps: number | null;
  chosenColor: PlayerColor | null;
  ownTokenId: string | null;
  canCancel: boolean;
}

export interface LogEntry {
  turn: number;
  color: CardColor;
  text: string;
}

export interface LastMove {
  playerId: number;
  playerName: string;
  playerColor: PlayerColor;
  card: Card | null;
  summary: string;
}

export interface ChatMessage {
  id: string;
  senderSeat: number;
  senderName: string;
  senderColor: PlayerColor;
  text: string;
  timestamp: number;
}

export interface PingEvent {
  id: string;
  senderSeat: number;
  senderName: string;
  senderColor: PlayerColor;
  targetName?: string | null;
  timestamp: number;
}

export interface PendingOverload {
  playerId: number;
  handCount: number;
  tokenIds: string[];
}

export interface PendingHandClear {
  playerId: number;
  step: 'choose_bonus' | 'choose_advance' | 'choose_shield_strike';
  canDeploy: boolean;
  movableTokenIds: string[];
  hasShieldTargets: boolean;
  hasStrikeTargets: boolean;
}

export interface OverloadEvent {
  playerId: number;
  playerName: string;
  kind: 'burn' | 'shield';
  count?: number;
  tokenId?: string;
  knockedBack?: boolean;
  ts: number;
}

export interface UnoEvent {
  kind: 'called' | 'caught';
  playerId?: number;
  playerName?: string;
  preArmed?: boolean;
  catcherId?: number;
  catcherName?: string;
  targetId?: number;
  targetName?: string;
  drawnCount?: number;
  ts: number;
}

export interface GameSnapshot {
  players: PublicPlayer[];
  deckCount: number;
  discardCount: number;
  burnCount?: number;
  topDiscard: Card;
  recentDiscards?: Card[];
  gameMode: GameMode;
  activeColor: PlayerColor;
  currentPlayerIndex: number;
  turnDirection: 1 | -1;
  reverseMoveTurnsLeft: number;
  comboStreak: {
    color: PlayerColor | null;
    count: number;
  };
  pendingDrawCount?: number;
  pendingDrawTier?: 'draw2' | 'wild4' | null;
  unoCalledBy?: Record<number, boolean>;
  unoPenaltyApplied?: Record<number, boolean>;
  catchablePlayerIds?: number[];
  unoWindow?: { playerId: number; expiresAt: number; unoDeadlineTs?: number } | null;
  pendingOverload?: PendingOverload | null;
  pendingHandClear?: PendingHandClear | null;
  lastOverloadEvent?: OverloadEvent | null;
  lastUnoEvent?: UnoEvent | null;
  finishMode: FinishMode;
  turnCount: number;
  startedAt: number;
  phase:
    | 'playing'
    | 'choose_color'
    | 'choose_action'
    | 'drawn_decision'
    | 'drawn_unplayable'
    | 'overload_shield'
    | 'hand_clear_bonus'
    | 'gameover';
  winnerId: number | null;
  lastMove: LastMove | null;
  logs: LogEntry[];
  pendingPlay: PendingPlay | null;
  myHand: Card[];
  playableCardIds: number[];
  drawnCardId: number | null;
}

export interface RoomState {
  type: 'state' | 'state_update';
  roomCode: string;
  hostSeat: number;
  mySeat: number;
  status: 'lobby' | 'playing' | 'gameover';
  settings: {
    gameMode: GameMode;
    finishMode: FinishMode;
    turnTimerEnabled: boolean;
  };
  seats: LobbySeat[];
  chatHistory?: ChatMessage[];
  turnDeadline: number | null;
  serverNow: number;
  game?: GameSnapshot;
}

export interface LeaderboardEntry {
  key: string;
  name: string;
  color: PlayerColor;
  wins: number;
  games: number;
  piecesHome: number;
  catches: number;
  lastPlayedAt: number;
}

export interface ToastItem {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'error';
}
