import type { FinishMode, PlayerColor } from '../types';

export interface PlayerBoardConfig {
  id: number;
  color: PlayerColor;
  name: string;
  startTrackIndex: number;
  baseSlots: [number, number][];
  homeColumn: [number, number][];
  finishPos: [number, number];
}

export const COLORS: PlayerColor[] = ['red', 'blue', 'yellow', 'green'];

export const PLAYERS: PlayerBoardConfig[] = [
  {
    id: 0,
    color: 'red',
    name: 'Red',
    startTrackIndex: 0,
    baseSlots: [
      [1.5, 1.5],
      [1.5, 3.5],
      [3.5, 1.5],
      [3.5, 3.5],
    ],
    homeColumn: [
      [7, 1],
      [7, 2],
      [7, 3],
      [7, 4],
      [7, 5],
    ],
    finishPos: [7, 6.15],
  },
  {
    id: 1,
    color: 'blue',
    name: 'Blue',
    startTrackIndex: 13,
    baseSlots: [
      [1.5, 10.5],
      [1.5, 12.5],
      [3.5, 10.5],
      [3.5, 12.5],
    ],
    homeColumn: [
      [1, 7],
      [2, 7],
      [3, 7],
      [4, 7],
      [5, 7],
    ],
    finishPos: [6.15, 7],
  },
  {
    id: 2,
    color: 'yellow',
    name: 'Yellow',
    startTrackIndex: 26,
    baseSlots: [
      [10.5, 10.5],
      [10.5, 12.5],
      [12.5, 10.5],
      [12.5, 12.5],
    ],
    homeColumn: [
      [7, 13],
      [7, 12],
      [7, 11],
      [7, 10],
      [7, 9],
    ],
    finishPos: [7, 7.85],
  },
  {
    id: 3,
    color: 'green',
    name: 'Green',
    startTrackIndex: 39,
    baseSlots: [
      [10.5, 1.5],
      [10.5, 3.5],
      [12.5, 1.5],
      [12.5, 3.5],
    ],
    homeColumn: [
      [13, 7],
      [12, 7],
      [11, 7],
      [10, 7],
      [9, 7],
    ],
    finishPos: [7.85, 7],
  },
];

export const OUTER_TRACK: [number, number][] = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0], [6, 0],
];

export const START_TRACK_INDICES: Record<number, PlayerColor> = {
  0: 'red',
  13: 'blue',
  26: 'yellow',
  39: 'green',
};

export const STAR_SAFE_INDICES = [8, 21, 34, 47];
export const ALL_SAFE_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export const MAX_OUTER_PROGRESS = 50;
export const FINISH_PROGRESS = 56;
export const COMBO_THRESHOLD = 3;
export const OVERLOAD_LIMIT = 8;
export const OVERLOAD_BURN_COUNT = 2;
export const HAND_CLEAR_ADVANCE_STEPS = 5;
export const UNO_WINDOW_MS = 5000;
export const UNO_CAUGHT_PENALTY_CARDS = 2;

export const FINISH_MODES: Record<'FORGIVING' | 'BOUNCE' | 'EXACT', FinishMode> = {
  FORGIVING: 'forgiving',
  BOUNCE: 'bounce',
  EXACT: 'exact',
};
