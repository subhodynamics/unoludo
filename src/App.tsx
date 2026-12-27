import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { LandingScreen } from './components/LandingScreen';
import { OpeningIntro } from './components/OpeningIntro';
import { useReduceMotion } from './hooks/useReduceMotion';
import { useSocketGame } from './hooks/useSocketGame';
import { useTheme } from './hooks/useTheme';

const LazyLobbyScreen = lazy(() =>
  import('./components/LobbyScreen').then((m) => ({ default: m.LobbyScreen }))
);
const LazyGameWorkspace = lazy(() =>
  import('./components/GameWorkspace').then((m) => ({ default: m.GameWorkspace }))
);
const LazyWildColorModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.WildColorModal }))
);
const LazyHandClearModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.HandClearModal }))
);

const LazyGameOverModal = lazy(() =>
  import('./components/SecondaryModals').then((m) => ({ default: m.GameOverModal }))
);
const LazyRulesModal = lazy(() =>
  import('./components/SecondaryModals').then((m) => ({ default: m.RulesModal }))
);
const LazyLeaderboardModal = lazy(() =>
  import('./components/SecondaryModals').then((m) => ({ default: m.LeaderboardModal }))
);

export function App() {
  const { theme, toggleTheme } = useTheme();
  const { reduceMotion, toggleReduceMotion } = useReduceMotion();
  const {
    connected,
    connectionStatus,
    roomState,
    chatMessages,
    lastPing,
    leaderboard,
    toasts,
    savedSession,
    autoRotate,
    clockOffsetMs,
    send,
    sendChat,
    sendPing,
    showToast,
    toggleAutoRotate,
    rememberName,
    dismissReconnect,
    leaveRoom,
    copyInvite,
  } = useSocketGame();

  const [rulesOpen, setRulesOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const gameRef = useRef(roomState?.game);
  gameRef.current = roomState?.game;

  const openRules = useCallback(() => setRulesOpen(true), []);

  const openLeaderboard = useCallback(() => {
    send({ type: 'get_leaderboard' });
    setLeaderboardOpen(true);
  }, [send]);

  const handleSelectCard = useCallback((cardId: number) => send({ type: 'select_card', cardId }), [send]);
  const handleTokenClick = useCallback(
    (tokenId: string) => {
      const g = gameRef.current;
      if (g?.phase === 'overload_shield') {
        send({ type: 'overload_token', tokenId });
      } else if (g?.phase === 'hand_clear_bonus' && g.pendingHandClear?.step === 'choose_advance') {
        send({ type: 'hand_clear_bonus', choice: 'advance', tokenId });
      } else {
        send({ type: 'token_action', tokenId });
      }
    },
    [send]
  );
  const handleDrawCard = useCallback(() => send({ type: 'draw_card' }), [send]);
  const handlePassAfterDraw = useCallback(() => send({ type: 'pass_after_draw' }), [send]);
  const handleSkipWildMove = useCallback(() => send({ type: 'skip_wild_move' }), [send]);
  const handleCancelPending = useCallback(() => send({ type: 'cancel_pending' }), [send]);
  const handleTakePendingDraw = useCallback(() => send({ type: 'take_pending_draw' }), [send]);
  const handleCallUno = useCallback(() => send({ type: 'call_uno' }), [send]);
  const handleCatchUno = useCallback((targetId: number) => send({ type: 'catch_uno', targetId }), [send]);
  const handleHandClearDeploy = useCallback(
    () => send({ type: 'hand_clear_bonus', choice: 'advance', tokenId: 'deploy' }),
    [send]
  );

  // Escape key closes open modals or cancels pending card selection
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (leaderboardOpen) {
        setLeaderboardOpen(false);
        return;
      }
      if (rulesOpen) {
        setRulesOpen(false);
        return;
      }
      if (
        roomState?.game?.pendingPlay?.canCancel &&
        roomState.game.currentPlayerIndex === roomState.mySeat
      ) {
        send({ type: 'cancel_pending' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rulesOpen, leaderboardOpen, roomState, send]);

  const urlRoom = (new URLSearchParams(window.location.search).get('room') || '')
    .trim()
    .toUpperCase();
  const canOfferReconnect =
    Boolean(savedSession?.roomCode && savedSession?.sessionToken) &&
    (!urlRoom || urlRoom === savedSession?.roomCode);

  const [introOpen, setIntroOpen] = useState(() => !reduceMotion && !urlRoom && !canOfferReconnect);

  useEffect(() => {
    if (reduceMotion) {
      setIntroOpen(false);
    }
  }, [reduceMotion]);

  // Preload Lobby, GameWorkspace & Modals chunks after initial landing screen settles (or as soon as lobby opens)
  useEffect(() => {
    if (introOpen) return;
    const warm = () => {
      void import('./components/LobbyScreen');
      void import('./components/GameWorkspace');
      void import('./components/Modals');
    };
    if (roomState?.status === 'lobby') {
      warm();
      return;
    }
    if (roomState) return;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(warm);
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(warm, 1600);
    return () => window.clearTimeout(timer);
  }, [introOpen, roomState]);

  const tableFallback = (
    <div className="table-loading-fallback" role="status" aria-live="polite">
      <span className="table-loading-dot" aria-hidden="true" />
      <span>Entering table…</span>
    </div>
  );

  return (
    <div className="app-shell">
      {/* Toasts */}
      <div className="toast-region" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>

      {!roomState && (
        <>
          <OpeningIntro active={introOpen} onComplete={() => setIntroOpen(false)} />
          <LandingScreen
            connected={connected}
            connectionStatus={connectionStatus}
            theme={theme}
            reduceMotion={reduceMotion}
            introActive={introOpen}
            initialName={savedSession?.playerName || ''}
            reconnectCode={canOfferReconnect ? savedSession?.roomCode : undefined}
            onToggleTheme={toggleTheme}
          onCreateRoom={(playerName) => {
            if (connectionStatus === 'no_server') {
              showToast(
                'Multiplayer backend not linked yet. Deploy fourfold-server (Cloudflare Workers) and set VITE_WS_URL on Vercel.',
                'error'
              );
              return;
            }
            rememberName(playerName);
            send({ type: 'create_room', playerName });
          }}
          onJoinRoom={(roomCode, playerName) => {
            if (connectionStatus === 'no_server') {
              showToast(
                'Multiplayer backend not linked yet. Deploy fourfold-server (Cloudflare Workers) and set VITE_WS_URL on Vercel.',
                'error'
              );
              return;
            }
            rememberName(playerName);
            send({ type: 'join_room', roomCode, playerName });
          }}
          onReconnect={() => {
            if (savedSession?.roomCode && savedSession?.sessionToken) {
              send({
                type: 'rejoin_room',
                roomCode: savedSession.roomCode,
                sessionToken: savedSession.sessionToken,
              });
            }
          }}
          onDismissReconnect={dismissReconnect}
          onOpenRules={() => setRulesOpen(true)}
          onOpenLeaderboard={openLeaderboard}
        />
        </>
      )}

      {roomState?.status === 'lobby' && (
        <Suspense fallback={tableFallback}>
          <LazyLobbyScreen
            roomState={roomState}
            theme={theme}
            chatMessages={chatMessages}
            onToggleTheme={toggleTheme}
            onSendChat={sendChat}
            onCopyInvite={copyInvite}
            onSwitchSeat={(seatIndex) => send({ type: 'switch_seat', seatIndex })}
            onToggleBot={(seatIndex) => send({ type: 'toggle_bot', seatIndex })}
            onFillBots={() => send({ type: 'fill_bots' })}
            onUpdateSettings={(patch) => send({ type: 'update_settings', ...patch })}
            onStartGame={() => send({ type: 'start_game', autoFillBots: false })}
            onLeave={leaveRoom}
            onOpenLeaderboard={openLeaderboard}
          />
        </Suspense>
      )}

      {roomState && roomState.status !== 'lobby' && (
        <Suspense fallback={tableFallback}>
          <LazyGameWorkspace
            roomState={roomState}
            theme={theme}
            reduceMotion={reduceMotion}
            chatMessages={chatMessages}
            lastPing={lastPing}
            autoRotate={autoRotate}
            clockOffsetMs={clockOffsetMs}
            onToggleTheme={toggleTheme}
            onToggleReduceMotion={toggleReduceMotion}
            onSendChat={sendChat}
            onSendPing={sendPing}
            onCopyInvite={copyInvite}
            onToggleRotate={toggleAutoRotate}
            onOpenRules={openRules}
            onLeave={leaveRoom}
            onSelectCard={handleSelectCard}
            onTokenClick={handleTokenClick}
            onDrawCard={handleDrawCard}
            onPassAfterDraw={handlePassAfterDraw}
            onSkipWildMove={handleSkipWildMove}
            onCancelPending={handleCancelPending}
            onTakePendingDraw={handleTakePendingDraw}
            onCallUno={handleCallUno}
            onCatchUno={handleCatchUno}
            onHandClearDeploy={handleHandClearDeploy}
            onNotify={showToast}
          />
          <LazyWildColorModal
            roomState={roomState}
            onChooseColor={(color) => send({ type: 'choose_color', color })}
            onCancel={handleCancelPending}
          />
          <LazyHandClearModal
            roomState={roomState}
            onChoose={(choice, tokenId) =>
              send({ type: 'hand_clear_bonus', choice, tokenId })
            }
          />
          {roomState.game?.phase === 'gameover' && (
            <LazyGameOverModal
              roomState={roomState}
              onRematch={() => send({ type: 'rematch' })}
              onLeave={leaveRoom}
              onOpenLeaderboard={openLeaderboard}
            />
          )}
        </Suspense>
      )}

      <Suspense fallback={null}>
        {rulesOpen && (
          <LazyRulesModal
            open={rulesOpen}
            reduceMotion={reduceMotion}
            onToggleReduceMotion={toggleReduceMotion}
            onClose={() => setRulesOpen(false)}
          />
        )}
        {leaderboardOpen && (
          <LazyLeaderboardModal
            open={leaderboardOpen}
            entries={leaderboard}
            myName={
              roomState?.seats?.[roomState.mySeat]?.name || savedSession?.playerName || ''
            }
            onClose={() => setLeaderboardOpen(false)}
          />
        )}
      </Suspense>
    </div>
  );
}

export default App;
