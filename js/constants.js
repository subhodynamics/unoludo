/**
 * Core constants and 15x15 Ludo board geometry for Ludo-Uno Hybrid.
 * Exposed via window.LudoUnoConstants in browser and module.exports in Node.
 */
(function (root) {
  'use strict';

  const PLAYERS = [
    {
      id: 0,
      color: 'red',
      name: 'Red',
      startTrackIndex: 0,
      // Top-Left 6x6 Home Base token positions (row, col in 0..14)
      baseSlots: [
        [1.5, 1.5],
        [1.5, 3.5],
        [3.5, 1.5],
        [3.5, 3.5],
      ],
      // 5 Home Column squares leading to Finish (progress 51..55)
      homeColumn: [
        [7, 1],
        [7, 2],
        [7, 3],
        [7, 4],
        [7, 5],
      ],
      // Finish triangle center position (progress 56)
      finishPos: [7, 6.15],
    },
    {
      id: 1,
      color: 'blue',
      name: 'Blue',
      startTrackIndex: 13,
      // Top-Right 6x6 Home Base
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
      // Bottom-Right 6x6 Home Base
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
      // Bottom-Left 6x6 Home Base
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

  const COLORS = ['red', 'blue', 'yellow', 'green'];

  // 52-space clockwise outer track coordinates [row, col] on a 15x15 grid (0..14)
  // Index 0 = Red Start (6,1), 13 = Blue Start (1,8), 26 = Yellow Start (8,13), 39 = Green Start (13,6)
  const OUTER_TRACK = [
    [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], // 0..4
    [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], // 5..10
    [0, 7], [0, 8], // 11..12
    [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], // 13..17
    [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], // 18..23
    [7, 14], [8, 14], // 24..25
    [8, 13], [8, 12], [8, 11], [8, 10], [8, 9], // 26..30
    [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], // 31..36
    [14, 7], [14, 6], // 37..38
    [13, 6], [12, 6], [11, 6], [10, 6], [9, 6], // 39..43
    [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], // 44..49
    [7, 0], [6, 0], // 50..51
  ];

  // Colored Start squares on the outer track
  const START_TRACK_INDICES = {
    0: 'red',
    13: 'blue',
    26: 'yellow',
    39: 'green',
  };

  // 4 neutral starred Safe squares around the track
  const STAR_SAFE_INDICES = [8, 21, 34, 47];

  // Combined safe indices (Start squares + Starred safe squares)
  const ALL_SAFE_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

  const MAX_OUTER_PROGRESS = 50; // 0..50 are on the 52-space outer track
  const FINISH_PROGRESS = 56;    // 51..55 are Home Column (5 spaces), 56 is Finish (6th step)
  const INITIAL_SHIELDS = 3;
  const INITIAL_HAND_SIZE = 5;
  const COMBO_THRESHOLD = 3;
  const OVERLOAD_LIMIT = 8;
  const OVERLOAD_BURN_COUNT = 2;
  const HAND_CLEAR_ADVANCE_STEPS = 5;
  const UNO_WINDOW_MS = 5000;
  const UNO_CAUGHT_PENALTY_CARDS = 2;

  const FINISH_MODES = {
    FORGIVING: 'forgiving', // Overshooting Finish still counts as reaching Finish (fast 15-20m game)
    BOUNCE: 'bounce',       // Overshooting by 1-2 spaces bounces back inside Home Column (exact >2 blocked or bounced)
    EXACT: 'exact',         // Must land exactly on Finish (56)
  };

  const exportsObj = {
    PLAYERS,
    COLORS,
    OUTER_TRACK,
    START_TRACK_INDICES,
    STAR_SAFE_INDICES,
    ALL_SAFE_INDICES,
    MAX_OUTER_PROGRESS,
    FINISH_PROGRESS,
    INITIAL_SHIELDS,
    INITIAL_HAND_SIZE,
    COMBO_THRESHOLD,
    OVERLOAD_LIMIT,
    OVERLOAD_BURN_COUNT,
    HAND_CLEAR_ADVANCE_STEPS,
    UNO_WINDOW_MS,
    UNO_CAUGHT_PENALTY_CARDS,
    FINISH_MODES,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  } else {
    root.LudoUnoConstants = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
