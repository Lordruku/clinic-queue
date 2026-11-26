// Public TV Display: dual-window call board, real-time waiting queue, chime + voice announcements (EN / zh-HK / RU).
import type { JSX } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { CallAnnouncedPayload, DisplaySnapshot, DisplayStyle, WsEnvelope } from '@shared/dto';
import { intlLocale, type Locale } from '@shared/i18n';
import { usePanelSocket } from '../api/usePanelSocket';
import {
  isFullscreenActive,
  isFullscreenSupported,
  requestDisplayFullscreen,
  useKeepAwake,
} from '../api/keepAwake';
import { LangSwitcher, useI18n } from '../i18n';

const STYLE_IDS: readonly DisplayStyle[] = ['flow', 'arrow', 'arrow_refined', 'shared', 'split', 'columns', 'classic'] as const;

function vtName(displayNumber: string): string {
  const hex = Array.from(displayNumber)
    .map((ch) => ch.codePointAt(0)!.toString(16))
    .join('_');
  return `t_${hex}`;
}

export function DisplayPanel(): JSX.Element {
  const { lang, intl, t, loc } = useI18n();
  const langRef = useRef<Locale>(lang);
  langRef.current = lang;
  const speechFnRef = useRef(t.displaySpeech);
  speechFnRef.current = t.displaySpeech;

  const [snap, setSnap] = useState<DisplaySnapshot | null>(null);
  const [styleOverride, setStyleOverride] = useState<DisplayStyle | null>(() => {
    const q = new URLSearchParams(window.location.search).get('style');
    return q && (STYLE_IDS as readonly string[]).includes(q) ? (q as DisplayStyle) : null;
  });
  const [stale, setStale] = useState(false);
  const [needsGesture, setNeedsGesture] = useState(false);
  const [activated, setActivated] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isFullscreenActive());
  const fullscreenSupported = isFullscreenSupported();
  const keepAwake = useKeepAwake();
  const lastMsgAt = useRef<number>(Date.now());
  const announced = useRef<Set<string>>(loadAnnounced());
  const queue = useRef<CallAnnouncedPayload[]>([]);
  const pumping = useRef(false);

  const applySnap = (next: DisplaySnapshot, resetStyle = false) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    const update = () => {
      if (resetStyle) setStyleOverride(null);
      setSnap(next);
    };
    const effectiveStyle = styleOverride ?? next.style;
    if (typeof doc.startViewTransition === 'function' && effectiveStyle !== 'arrow_refined') {
      const transition = doc.startViewTransition(() => {
        flushSync(update);
      }) as { ready?: Promise<unknown>; finished?: Promise<unknown> } | undefined;
      transition?.ready?.catch(() => undefined);
      transition?.finished?.catch(() => undefined);
    } else {
      update();
    }
  };

  const { connected } = usePanelSocket('display', {
    onSnapshot: (_r, p) => {
      lastMsgAt.current = Date.now();
      setStale(false);
      applySnap(p as DisplaySnapshot);
    },
    onHeartbeat: () => {
      lastMsgAt.current = Date.now();
      setStale(false);
    },
    onEvent: (env: WsEnvelope) => {
      lastMsgAt.current = Date.now();
      setStale(false);
      if (env.type === 'call.announced') {
        const call = env.payload as unknown as CallAnnouncedPayload;
        if (!announced.current.has(call.callId)) {
          announced.current.add(call.callId);
          saveAnnounced(announced.current);
          queue.current.push(call);
          void pump();
        }
        return;
      }
      if (['queue.changed', 'window.updated', 'system.day-changed'].includes(env.type)) {
        void fetch('/api/public/display', { credentials: 'same-origin' })
          .then((r) => r.json())
          .then((s: DisplaySnapshot) => {
            lastMsgAt.current = Date.now();
            setStale(false);
            applySnap(s);
          })
          .catch(() => undefined);
      }
      if (env.type === 'settings.changed') {
        void fetch('/api/public/display', { credentials: 'same-origin' })
          .then((r) => r.json())
          .then((s: DisplaySnapshot) => {
            lastMsgAt.current = Date.now();
            setStale(false);
            applySnap(s, true);
          })
          .catch(() => undefined);
      }
    },
  });

  useEffect(() => {
    fetch('/api/public/display', { credentials: 'same-origin' })
      .then((r) => {
        if (!r.ok) throw new Error('status ' + r.status);
        return r.json();
      })
      .then((s: DisplaySnapshot) => {
        lastMsgAt.current = Date.now();
        setSnap((prev) => prev ?? s);
      })
      .catch(() => undefined);

    const tmr = setInterval(() => {
      const silenceMs = Date.now() - lastMsgAt.current;
      if (silenceMs > 20_000) {
        fetch('/api/public/display', { credentials: 'same-origin' })
          .then((r) => {
            if (!r.ok) throw new Error('status ' + r.status);
            return r.json();
          })
          .then((s: DisplaySnapshot) => {
            lastMsgAt.current = Date.now();
            setStale(false);
            setSnap(s);
          })
          .catch(() => {
            if (Date.now() - lastMsgAt.current > 45_000) setStale(true);
          });
      } else {
        setStale(false);
      }
    }, 4000);
    return () => clearInterval(tmr);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      const fs = isFullscreenActive();
      setIsFullscreen(fs);
      if (fs) void keepAwake.activate(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    document.addEventListener('mozfullscreenchange', onFsChange);
    document.addEventListener('MSFullscreenChange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      document.removeEventListener('mozfullscreenchange', onFsChange);
      document.removeEventListener('MSFullscreenChange', onFsChange);
    };
  }, [keepAwake.activate]);

  useEffect(() => {
    try { if ('speechSynthesis' in window) speechSynthesis.getVoices(); } catch { /* noop */ }
    const timer = setInterval(() => {
      try {
        if ('speechSynthesis' in window && speechSynthesis.speaking && speechSynthesis.paused) speechSynthesis.resume();
      } catch { /* noop */ }
      if (audioCtx && audioCtx.state !== 'running') void audioCtx.resume().catch(() => undefined);
    }, 4000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (audioCtx && audioCtx.state !== 'running') void audioCtx.resume().catch(() => undefined);
        void keepAwake.activate(false);
      }
    };
    const onGesture = (ev: Event) => {
      if (ev.type === 'keydown') {
        const key = (ev as KeyboardEvent).key;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(key)) return;
      }
      const ctx = unlockAudio();
      void keepAwake.activate(true);
      if (ctx && ctx.state === 'running') setNeedsGesture(false);
    };
    window.addEventListener('click', onGesture);
    window.addEventListener('keydown', onGesture);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener('click', onGesture);
      window.removeEventListener('keydown', onGesture);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [keepAwake.activate]);

  const pump = async (): Promise<void> => {
    if (pumping.current) return;
    pumping.current = true;
    try {
      while (queue.current.length > 0) {
        const call = queue.current.shift()!;
        const mode = snap?.audio?.mode ?? 'chime_then_speech';
        const volume = snap?.audio?.volume ?? 0.8;
        const speechLocale = intlLocale(langRef.current);
        const text = speechFnRef.current(call.ticketNumber.replace('-', ' '), call.windowNumber, call.repeat);
        try {
          await announce(text, mode, volume, speechLocale);
        } catch {
          setNeedsGesture(true);
          unlockAudio();
          await wait(600);
          try { await announce(text, mode, volume, speechLocale); } catch { /* visual call remains on screen */ }
        }
      }
    } finally {
      pumping.current = false;
    }
  };

  const fullscreen = (ev?: { stopPropagation?: () => void }) => {
    ev?.stopPropagation?.();
    void requestDisplayFullscreen().then(() => setIsFullscreen(isFullscreenActive()));
    unlockAudio();
    try { if ('speechSynthesis' in window) speechSynthesis.getVoices(); } catch { /* noop */ }
    void keepAwake.activate(true);
    setActivated(true);
    setNeedsGesture(false);
  };

  const keepAwakeVideo = (
    <video
      ref={keepAwake.videoRef}
      className="display-keepawake-video"
      src="/keepawake.mp4"
      loop
      playsInline
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
      aria-hidden="true"
      tabIndex={-1}
    />
  );

  const renderFooterRight = (showClock: boolean): JSX.Element => {
    const showPrimaryBtn = !activated || needsGesture;
    const showFsBtn = !showPrimaryBtn && fullscreenSupported && !isFullscreen;
    return (
      <div className="tv-footer-right">
        <LangSwitcher variant="compact" />
        {showClock && <Clock intl={intl} />}
        <span className={'conn-dot ' + (connected ? 'on' : 'off')} />
        {showPrimaryBtn && (
          <button type="button" className="display-fs-btn is-primary" onClick={fullscreen}>
            {t.displayEnableAudioFs}
          </button>
        )}
        {showFsBtn && (
          <button type="button" className="display-fs-btn" onClick={fullscreen}>
            {t.displayFullscreen}
          </button>
        )}
      </div>
    );
  };

  let board: JSX.Element;

  if (!snap) {
    board = (
      <div className="display">
        <div className="display-header">
          <b>{t.displayTitle}</b>
          <div className="spacer" />
          <span className="muted">{t.loading}</span>
        </div>
        <div className="display-slots">
          <div className="slot"><div className="idle">—</div></div>
          <div className="slot"><div className="idle">—</div></div>
        </div>
      </div>
    );
  } else if (!snap.configured) {
    board = (
      <div className="display">
        <div className="display-header"><b>{loc(snap.organization)}</b></div>
        <div className="display-slots">
          <div className="slot"><div className="idle">{t.displayNotConfigured}</div></div>
          <div className="slot"><div className="idle">⚙️</div></div>
        </div>
      </div>
    );
  } else {
    const activeStyle: DisplayStyle = styleOverride ?? snap.style;
    const staleBanner = stale && (
      <div className="display-stale">
        {t.displayStale(new Date(lastMsgAt.current).toLocaleTimeString(intl))}
      </div>
    );
    const switcher = snap.styleSwitcher === false ? null : (
      <StyleSwitcher
        active={activeStyle}
        serverStyle={snap.style}
        onSelect={(s) => setStyleOverride(s)}
      />
    );

    if (activeStyle === 'flow') {
      board = (
        <FlowBoard
          snap={snap}
          staleBanner={staleBanner}
          footer={
            <div className="tv-footer pf-footer">
              {switcher}
              {renderFooterRight(false)}
            </div>
          }
        />
      );
    } else if (activeStyle === 'arrow_refined') {
      board = (
        <RefinedBoard
          snap={snap}
          staleBanner={staleBanner}
          footer={
            <div className="tv-footer">
              {switcher}
              {renderFooterRight(true)}
            </div>
          }
        />
      );
    } else if (activeStyle === 'arrow') {
      board = (
        <div className="display tv">
          {staleBanner}
          <div className="tv-board">
            {snap.slots.map((slot) => (
              <div key={slot.windowId} className={'tv-col' + (slot.current?.status === 'called' ? ' called' : '')}>
                <div className="tv-banner">
                  <div className="tv-title">{loc(slot.windowName ?? snap.organization)}</div>
                  <div className="tv-number">{slot.windowNumber}</div>
                </div>
                {slot.current ? (
                  <>
                    <div className="tv-called">{slot.current.displayNumber}</div>
                    <div className="tv-status">{t.displayProceedTo(slot.windowNumber)}</div>
                  </>
                ) : (
                  <div className="tv-status">{t.displayPleaseWait}</div>
                )}
                <div className="tv-wait">{t.displayWaitingHeading}:</div>
                <div className="tv-chips">
                  {snap.waiting.map((w) => (
                    <div key={w.displayNumber} className="tv-chip">{w.displayNumber}</div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="tv-footer">
            {switcher}
            {renderFooterRight(true)}
          </div>
        </div>
      );
    } else if (activeStyle === 'shared') {
      const nextUp = snap.waiting.slice(0, 3);
      const laterQueue = snap.waiting.slice(3);
      board = (
        <div className="display tv tv-plus">
          {staleBanner}
          <div className="tvu-top">
            {snap.slots.map((slot) => {
              const state = slot.current?.status ?? 'idle';
              return (
                <div key={slot.windowId} className={`tvu-col state-${state}`}>
                  <div className={'tv-banner tvu-banner' + (state === 'called' ? ' banner-calling' : '')}>
                    <div className="tv-title">{loc(slot.windowName ?? snap.organization)}</div>
                    <div className="tv-number">{slot.windowNumber}</div>
                  </div>
                  <div className="tvu-active-zone">
                    {slot.current ? (
                      <>
                        <div className="tvu-state-caption">
                          {state === 'called' ? t.displayCalling.toUpperCase() : t.displayServing.toUpperCase()}
                        </div>
                        <div
                          className={'tvu-called-num vt-ticket' + (state === 'called' ? ' is-called' : '')}
                          style={{ viewTransitionName: vtName(slot.current.displayNumber) }}
                        >
                          {slot.current.displayNumber}
                        </div>
                        <div className="tvu-status">
                          {state === 'called'
                            ? t.displayProceedTo(slot.windowNumber)
                            : `${t.displayServingNow} · ${t.displayWindow} ${slot.windowNumber}`}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="tvu-state-caption is-idle">{t.displayWindowFree.toUpperCase()}</div>
                        <div className="tvu-called-num is-idle">—</div>
                        <div className="tvu-status is-idle">{t.displayPleaseWait}</div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="tvu-queue-section">
            {nextUp.length > 0 && (
              <div className="tvu-next-bar">
                <div className="tvu-next-label">
                  <b>{t.displayGetReady.toUpperCase()}</b>
                  <span>{t.displayNextUp}</span>
                </div>
                <div className="tvu-next-cards">
                  {nextUp.map((w, idx) => (
                    <div
                      key={w.displayNumber}
                      className={'tvu-next-card vt-ticket' + (idx === 0 ? ' first' : '')}
                      style={{ viewTransitionName: vtName(w.displayNumber) }}
                    >
                      <span className="tvu-order-badge">{idx === 0 ? t.displayNextBadge : t.displayNthInLine(idx + 1)}</span>
                      <span className="tvu-next-num">{w.displayNumber}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="tvu-later-header">
              <span>{t.displayQueueHeading.toUpperCase()}</span>
              <span className="tvu-later-legend">{t.displayLegendPos} · {t.displayLegendTicket}</span>
            </div>
            <div className="tvu-grid-30">
              {laterQueue.map((w, i) => {
                const idx = i + 3;
                return (
                  <div
                    key={w.displayNumber}
                    className="tvu-cell vt-ticket"
                    style={{ viewTransitionName: vtName(w.displayNumber) }}
                  >
                    <span className="tvu-cell-pos">{idx + 1}</span>
                    <span className="tvu-cell-num">{w.displayNumber}</span>
                  </div>
                );
              })}
              {snap.waiting.length === 0 && <div className="tvu-empty">{t.displayNoQueue}</div>}
            </div>
          </div>

          <div className="tv-footer">
            {switcher}
            {renderFooterRight(true)}
          </div>
        </div>
      );
    } else if (activeStyle === 'split') {
      const nextUp = snap.waiting.slice(0, 3);
      const laterQueue = snap.waiting.slice(3);
      board = (
        <div className="display tv tv-split">
          {staleBanner}
          <div className="tvs-layout">
            <div className="tvs-windows">
              {snap.slots.map((slot) => {
                const state = slot.current?.status ?? 'idle';
                return (
                  <div key={slot.windowId} className={`tvs-win-block state-${state}`}>
                    <div className={'tv-banner tvs-banner' + (state === 'called' ? ' banner-calling' : '')}>
                      <div className="tv-title">{loc(slot.windowName ?? snap.organization)}</div>
                      <div className="tv-number">{slot.windowNumber}</div>
                    </div>
                    <div className="tvs-call-row">
                      {slot.current ? (
                        <>
                          <div className="tvu-state-caption">
                            {state === 'called' ? t.displayCalling.toUpperCase() : t.displayServing.toUpperCase()}
                          </div>
                          <div
                            className={'tvu-called-num vt-ticket' + (state === 'called' ? ' is-called' : '')}
                            style={{ viewTransitionName: vtName(slot.current.displayNumber) }}
                          >
                            {slot.current.displayNumber}
                          </div>
                          <div className="tvu-status">
                            {state === 'called' ? t.displayProceedTo(slot.windowNumber) : `${t.displayServingNow} · ${t.displayWindow} ${slot.windowNumber}`}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="tvu-state-caption is-idle">{t.displayWindowFree.toUpperCase()}</div>
                          <div className="tvu-called-num is-idle">—</div>
                          <div className="tvu-status is-idle">{t.displayPleaseWait}</div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="tvs-queue">
              {nextUp.length > 0 && (
                <div className="tvs-next-box">
                  <div className="tvu-later-header" style={{ marginBottom: '0.8vh' }}>
                    <span>{t.displayGetReady.toUpperCase()}</span>
                  </div>
                  <div className="tvs-next-row">
                    {nextUp.map((w, idx) => (
                      <div
                        key={w.displayNumber}
                        className={'tvu-next-card vt-ticket' + (idx === 0 ? ' first' : '')}
                        style={{ viewTransitionName: vtName(w.displayNumber) }}
                      >
                        <span className="tvu-order-badge">{idx === 0 ? t.displayNextBadge : t.displayNthInLine(idx + 1)}</span>
                        <span className="tvu-next-num">{w.displayNumber}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="tvu-later-header" style={{ marginTop: '1.2vh' }}>
                <span>{t.displayQueueHeading.toUpperCase()} ({laterQueue.length})</span>
                <span className="tvu-later-legend">{t.displayLegendPos} · {t.displayLegendTicket}</span>
              </div>
              <div className="tvs-grid-30">
                {laterQueue.map((w, i) => {
                  const idx = i + 3;
                  return (
                    <div
                      key={w.displayNumber}
                      className="tvu-cell vt-ticket"
                      style={{ viewTransitionName: vtName(w.displayNumber) }}
                    >
                      <span className="tvu-cell-pos">{idx + 1}</span>
                      <span className="tvu-cell-num">{w.displayNumber}</span>
                    </div>
                  );
                })}
                {snap.waiting.length === 0 && <div className="tvu-empty">{t.displayNoQueue}</div>}
              </div>
            </div>
          </div>
          <div className="tv-footer">
            {switcher}
            {renderFooterRight(true)}
          </div>
        </div>
      );
    } else if (activeStyle === 'columns') {
      const colQueues = [
        snap.waiting.map((w, idx) => ({ ...w, globalIdx: idx })).filter((_, idx) => idx % 2 === 0),
        snap.waiting.map((w, idx) => ({ ...w, globalIdx: idx })).filter((_, idx) => idx % 2 === 1),
      ];
      board = (
        <div className="display tv tv-columns">
          {staleBanner}
          <div className="tv-board tvc-board">
            {snap.slots.map((slot, slotIdx) => {
              const state = slot.current?.status ?? 'idle';
              const colWaiting = colQueues[slotIdx] ?? [];
              const firstInCol = colWaiting[0];
              const restInCol = colWaiting.slice(1);
              return (
                <div key={slot.windowId} className={`tv-col tvc-col state-${state}`}>
                  <div className={'tv-banner tvc-banner' + (state === 'called' ? ' banner-calling' : '')}>
                    <div className="tv-title">{loc(slot.windowName ?? snap.organization)}</div>
                    <div className="tv-number">{slot.windowNumber}</div>
                  </div>
                  <div className="tvc-active-fixed">
                    {slot.current ? (
                      <>
                        <div className="tvu-state-caption">
                          {state === 'called' ? t.displayCalling.toUpperCase() : t.displayServing.toUpperCase()}
                        </div>
                        <div
                          className={'tvu-called-num vt-ticket' + (state === 'called' ? ' is-called' : '')}
                          style={{ viewTransitionName: vtName(slot.current.displayNumber) }}
                        >
                          {slot.current.displayNumber}
                        </div>
                        <div className="tvu-status">
                          {state === 'called' ? t.displayProceedTo(slot.windowNumber) : `${t.displayServingNow} · ${t.displayWindow} ${slot.windowNumber}`}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="tvu-state-caption is-idle">{t.displayWindowFree.toUpperCase()}</div>
                        <div className="tvu-called-num is-idle">—</div>
                        <div className="tvu-status is-idle">{t.displayPleaseWait}</div>
                      </>
                    )}
                  </div>
                  {firstInCol && (
                    <div className="tvc-next-strip">
                      <span className="tvc-next-caption">{t.displayPrepareForWindow(slot.windowNumber)}</span>
                      <div
                        className="tvu-next-card first vt-ticket"
                        style={{ viewTransitionName: vtName(firstInCol.displayNumber) }}
                      >
                        <span className="tvu-order-badge">{t.displayNthInLine(firstInCol.globalIdx + 1)}</span>
                        <span className="tvu-next-num">{firstInCol.displayNumber}</span>
                      </div>
                    </div>
                  )}
                  <div className="tvu-later-header" style={{ marginTop: '0.8vh' }}>
                    <span>{t.displayLaterForWindow(slot.windowNumber)}</span>
                    <span className="tvu-later-legend">{t.displayLegendPos} · {t.displayLegendTicket}</span>
                  </div>
                  <div className="tvc-grid-15">
                    {restInCol.map((w) => (
                      <div
                        key={w.displayNumber}
                        className="tvu-cell vt-ticket"
                        style={{ viewTransitionName: vtName(w.displayNumber) }}
                      >
                        <span className="tvu-cell-pos">{w.globalIdx + 1}</span>
                        <span className="tvu-cell-num">{w.displayNumber}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="tv-footer">
            {switcher}
            {renderFooterRight(true)}
          </div>
        </div>
      );
    } else {
      board = (
        <div className="display">
          {staleBanner}
          <div className="display-header">
            <b>{loc(snap.organization)}</b>
            {switcher}
            {renderFooterRight(true)}
          </div>
          <div className="display-slots">
            {snap.slots.map((slot) => (
              <div key={slot.windowId} className={'slot' + (slot.current?.status === 'called' ? ' called' : '')}>
                <div className="win">{t.displayWindow} {slot.windowNumber}{slot.windowName ? ` · ${loc(slot.windowName)}` : ''}</div>
                {slot.current ? (
                  <>
                    <div className="num">{slot.current.displayNumber}</div>
                    <div className="svc">{loc(slot.current.serviceName)}</div>
                  </>
                ) : (
                  <div className="idle">{t.displayPleaseWait}</div>
                )}
              </div>
            ))}
          </div>
          <div className="display-waiting">
            <h3>{t.displayWaitingShort}</h3>
            <div className="waiting-chips">
              {snap.waiting.map((w) => (
                <div key={w.displayNumber} className="chip">
                  <b>{w.displayNumber}</b> <span style={{ fontSize: 16, opacity: 0.7 }}>{loc(w.serviceName)}</span>
                </div>
              ))}
              {snap.waiting.length === 0 && <span className="muted" style={{ fontSize: 22 }}>{t.displayNobody}</span>}
            </div>
          </div>
        </div>
      );
    }
  }

  return (
    <>
      {board}
      {keepAwakeVideo}
    </>
  );
}

// ---------- Flow Board (default): dual windows on top, "Get Ready" + full waiting queue below ----------

const FLOW_NEXT = 3;
const FLOW_GRID_CELLS = 28;

function useNow(periodMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tmr = setInterval(() => setNow(Date.now()), periodMs);
    return () => clearInterval(tmr);
  }, [periodMs]);
  return now;
}

function FlowBoard({
  snap,
  staleBanner,
  footer,
}: {
  snap: DisplaySnapshot;
  staleBanner: JSX.Element | false;
  footer: JSX.Element;
}): JSX.Element {
  const { intl, t, loc } = useI18n();
  const now = useNow(15_000);
  const nextUp = snap.waiting.slice(0, FLOW_NEXT);
  const rest = snap.waiting.slice(FLOW_NEXT);
  const overflow = rest.length > FLOW_GRID_CELLS ? rest.length - (FLOW_GRID_CELLS - 1) : 0;
  const restShown = overflow > 0 ? rest.slice(0, FLOW_GRID_CELLS - 1) : rest;
  const callingCount = snap.slots.filter((s) => s.current?.status === 'called').length;

  return (
    <div className="display tv pf">
      {staleBanner}
      <header className="pf-head">
        <div className="pf-org">{loc(snap.organization)}</div>
        <div className="pf-head-stat">
          <span>{t.displayInQueue}</span>
          <b>{snap.waiting.length}</b>
        </div>
        <FlowClock intl={intl} />
      </header>

      <section className={'pf-windows' + (callingCount > 0 ? ' has-calling' : '')}>
        {snap.slots.map((slot) => {
          const cur = slot.current;
          const state = cur?.status ?? 'idle';
          const servingMin =
            cur && cur.status === 'serving' && cur.calledAt > 0
              ? Math.max(1, Math.round((now - cur.calledAt) / 60_000))
              : null;
          return (
            <div key={slot.windowId} className={`pf-win state-${state}`}>
              <div className="pf-win-caption">
                <span className="pf-win-state">
                  {state === 'called' ? t.displayCalling : state === 'serving' ? t.displayServing : t.displayWindowFree}
                </span>
                {slot.windowName && <span className="pf-win-name">{loc(slot.windowName)}</span>}
              </div>
              <div className="pf-win-row">
                {cur ? (
                  <div className="pf-win-ticket vt-ticket" style={{ viewTransitionName: vtName(cur.displayNumber) }}>
                    {cur.displayNumber}
                  </div>
                ) : (
                  <div className="pf-win-ticket is-idle">—</div>
                )}
                <div className="pf-chevrons" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </div>
                <div className="pf-win-badge">
                  <span>{t.displayWindow}</span>
                  <b>{slot.windowNumber}</b>
                </div>
              </div>
              <div className="pf-win-hint">
                {state === 'called'
                  ? t.displayProceedTo(slot.windowNumber)
                  : state === 'serving'
                    ? servingMin
                      ? t.displayServingMin(servingMin)
                      : t.displayServingNow
                    : t.displayPleaseWait}
              </div>
            </div>
          );
        })}
      </section>

      <section className="pf-queue">
        <div className="pf-next">
          <div className="pf-sec-title">
            <b>{t.displayGetReady}</b>
            <span>{t.displayNextUp}</span>
          </div>
          <div className="pf-next-list">
            {nextUp.map((w, idx) => (
              <div
                key={w.displayNumber}
                className={'pf-next-card vt-ticket' + (idx === 0 ? ' is-first' : '')}
                style={{ viewTransitionName: vtName(w.displayNumber) }}
              >
                <div className="pf-next-pos">
                  <b>{idx + 1}</b>
                  <span>{idx === 0 ? t.displayNextBadge : t.displayNthInLine(idx + 1)}</span>
                </div>
                <div className="pf-next-num">{w.displayNumber}</div>
              </div>
            ))}
            {nextUp.length === 0 && (
              <div className="pf-empty">
                {t.displayNoQueue}
                <br />
                {t.displayApproachFree}
              </div>
            )}
          </div>
        </div>

        <div className="pf-rest">
          <div className="pf-sec-title">
            <b>{t.displayQueueHeading}</b>
            <span className="pf-legend">
              <i className="lg-pos">{t.displayLegendPos}</i>
              <i className="lg-num">{t.displayLegendTicket}</i>
            </span>
          </div>
          <div className="pf-grid">
            {restShown.map((w, i) => {
              const idx = i + FLOW_NEXT;
              return (
                <div key={w.displayNumber} className="pf-cell vt-ticket" style={{ viewTransitionName: vtName(w.displayNumber) }}>
                  <span className="pf-cell-pos">{idx + 1}</span>
                  <span className="pf-cell-num">{w.displayNumber}</span>
                </div>
              );
            })}
            {overflow > 0 && (
              <div className="pf-cell pf-cell-more">
                {t.displayMoreCount(overflow)}
              </div>
            )}
            {rest.length === 0 && nextUp.length > 0 && <div className="pf-grid-empty">{t.displayNoMore}</div>}
          </div>
        </div>
      </section>
      {footer}
    </div>
  );
}

type ChipBox = { left: number; top: number; width: number; height: number; clone: HTMLElement };

const chipBox = (node: HTMLElement): ChipBox => ({
  left: node.offsetLeft,
  top: node.offsetTop,
  width: node.offsetWidth,
  height: node.offsetHeight,
  clone: node.cloneNode(true) as HTMLElement,
});

function Chips({ items }: { items: DisplaySnapshot['waiting'] }): JSX.Element {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const prev = useRef<Map<string, ChipBox>>(new Map());

  useLayoutEffect(() => {
    const root = rootRef.current;
    const badge = moreRef.current;
    if (!root || !badge) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-chip]'));
    nodes.forEach((n, i) => {
      n.style.display = '';
      n.style.order = String(i * 2);
    });
    badge.style.display = 'none';
    if (nodes.length === 0) return;

    const panel = root.closest('.tvr-wait') as HTMLElement | null;
    const head = panel?.querySelector('.tvr-wait-head') as HTMLElement | null;
    const style = getComputedStyle(root);
    const panelStyle = panel ? getComputedStyle(panel) : null;
    const num = (v: string): number => Number.parseFloat(v) || 0;
    const gapX = num(style.columnGap);
    const gapY = num(style.rowGap);
    const chipH = nodes[0].offsetHeight || 1;
    const rootW = root.clientWidth;
    const limitH =
      (panelStyle ? num(panelStyle.maxHeight) - num(panelStyle.paddingTop) - num(panelStyle.paddingBottom) : 0) -
      (head ? head.offsetHeight : 0) -
      num(style.paddingTop) -
      num(style.paddingBottom);
    const rowsMax = Math.max(1, Math.floor((limitH + gapY) / (chipH + gapY)));

    let line = 0;
    let lineW = 0;
    let fits = 0;
    for (const node of nodes) {
      const w = node.offsetWidth;
      if (lineW > 0 && lineW + gapX + w > rootW + 1) {
        line += 1;
        lineW = w;
      } else {
        lineW += (lineW > 0 ? gapX : 0) + w;
      }
      if (line >= rowsMax) break;
      fits += 1;
    }

    if (fits >= nodes.length) return;
    const keep = Math.max(1, fits - 1);
    for (let i = keep; i < nodes.length; i += 1) nodes[i].style.display = 'none';
    badge.textContent = `+${nodes.length - keep}`;
    badge.style.order = String(keep * 2 - 1);
    badge.style.display = '';
  }, [items]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-chip]:not(.is-ghost)')).filter(
      (n) => n.offsetParent !== null,
    );
    const next = new Map<string, ChipBox>();

    const count = nodes.length;
    const BASE_DELAY = 148;
    const BASE_DUR = 290;
    const GHOST_MS = 800;
    const GHOST_BLEND = 150;
    const RAMP_FROM = 3;
    const half = Math.max(RAMP_FROM + 1, Math.ceil(count / 2));
    const ramp = (i: number): number => {
      if (i <= RAMP_FROM) return 0;
      const tVal = Math.min(1, (i - RAMP_FROM) / Math.max(1, half - RAMP_FROM));
      return tVal * tVal * (3 - 2 * tVal);
    };
    const delayAt = (i: number): number => {
      let acc = 0;
      for (let k = 1; k <= i; k += 1) acc += BASE_DELAY * (1 - (1 - 1 / 1.5) * ramp(k));
      return acc + (GHOST_MS - GHOST_BLEND);
    };

    for (const node of nodes) {
      const id = node.dataset.chip ?? '';
      const box = chipBox(node);
      next.set(id, box);

      const before = prev.current.get(id);
      if (!before) {
        node.animate(
          [
            { opacity: 0, transform: 'translateY(1.1vh) scale(0.82, 0.72)' },
            { opacity: 1, transform: 'translateY(-0.25vh) scale(1.05, 1.08)', offset: 0.62 },
            { opacity: 1, transform: 'translateY(0) scale(1, 1)' },
          ],
          { duration: 380, easing: 'cubic-bezier(.3,.8,.3,1)' },
        );
        continue;
      }
      const dx = before.left - box.left;
      const dy = before.top - box.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        const len = Math.hypot(dx, dy) || 1;
        const ax = Math.abs(dx) / len;
        const ay = Math.abs(dy) / len;
        const ex = 1 + 0.05 * ax - 0.02 * ay;
        const ey = 1 + 0.05 * ay - 0.02 * ax;
        node.style.zIndex = '3';
        const anim = node.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(1, 1)`, boxShadow: '0 4px 12px rgba(30, 142, 205, 0.24), 0 0 0 2px rgba(255, 255, 255, 0.5)', offset: 0 },
            { transform: `translate(${dx * 0.5}px, ${dy * 0.5}px) scale(${ex.toFixed(3)}, ${ey.toFixed(3)})`, boxShadow: '0 6px 16px rgba(30, 142, 205, 0.28), 0 0 0 2px rgba(255, 255, 255, 0.45)', offset: 0.5 },
            { transform: `translate(${dx * -0.02}px, ${dy * -0.02}px) scale(${(1 / ex).toFixed(3)}, ${(1 / ey).toFixed(3)})`, boxShadow: '0 4px 12px rgba(30, 142, 205, 0.24), 0 0 0 2px rgba(255, 255, 255, 0.4)', offset: 0.86 },
            { transform: 'translate(0, 0) scale(1, 1)', boxShadow: '0 4px 12px rgba(30, 142, 205, 0.24), 0 0 0 2px rgba(255, 255, 255, 0)', offset: 1 },
          ],
          { duration: BASE_DUR * (1 - (1 - 1 / 1.5) * ramp(nodes.indexOf(node))), delay: delayAt(nodes.indexOf(node)), fill: 'both', easing: 'cubic-bezier(.4,.12,.24,1)' },
        );
        anim.onfinish = () => { node.style.zIndex = ''; };
      }
    }

    for (const [id, old] of prev.current) {
      if (next.has(id)) continue;
      const ghost = old.clone;
      ghost.classList.add('is-ghost');
      ghost.style.position = 'absolute';
      ghost.style.margin = '0';
      ghost.style.left = old.left + 'px';
      ghost.style.top = old.top + 'px';
      ghost.style.width = old.width + 'px';
      ghost.style.height = old.height + 'px';
      ghost.style.zIndex = '5';
      ghost.style.pointerEvents = 'none';
      root.appendChild(ghost);
      const anim = ghost.animate(
        [
          { opacity: 1, transform: 'translateY(0) scale(1, 1)', filter: 'blur(0px)', boxShadow: '0 4px 12px rgba(30, 142, 205, 0.24)', offset: 0 },
          { opacity: 1, transform: 'translateY(-0.3vh) scale(1.03, 1.01)', filter: 'blur(0px)', boxShadow: '0 12px 24px rgba(30, 142, 205, 0.32)', offset: 0.22 },
          { opacity: 0.5, transform: 'translateY(-0.7vh) scale(0.86, 0.8)', filter: 'blur(1.4px)', boxShadow: '0 16px 30px rgba(30, 142, 205, 0.18)', offset: 0.7 },
          { opacity: 0, transform: 'translateY(-1.5vh) scale(0.62, 0.52)', filter: 'blur(4px)', boxShadow: '0 18px 34px rgba(30, 142, 205, 0)', offset: 1 },
        ],
        { duration: GHOST_MS, easing: 'cubic-bezier(.34,.56,.36,1)', fill: 'forwards' },
      );
      anim.onfinish = () => ghost.remove();
    }

    prev.current = next;
  }, [items]);

  return (
    <div ref={rootRef} className="tvr-chips">
      {items.map((w, i) => (
        <div key={w.displayNumber} data-chip={w.displayNumber} className="tvr-chip">
          <span className="tvr-chip-pos">{i + 1}</span>
          {w.displayNumber}
        </div>
      ))}
      <div ref={moreRef} className="tvr-chip is-more" style={{ display: 'none' }} aria-hidden="true" />
      {items.length === 0 && <div className="tvr-empty">{t.displayNoQueue}</div>}
    </div>
  );
}

function RefinedBoard({
  snap,
  staleBanner,
  footer,
}: {
  snap: DisplaySnapshot;
  staleBanner: JSX.Element | false;
  footer: JSX.Element;
}): JSX.Element {
  const { t, loc } = useI18n();
  const calling = snap.slots.some((s) => s.current?.status === 'called');

  return (
    <div className="display tv tvr">
      {staleBanner}
      <div className={'tvr-board' + (calling ? ' has-calling' : '')}>
        {snap.slots.map((slot) => {
          const cur = slot.current;
          const state = cur?.status ?? 'idle';
          return (
            <div key={slot.windowId} className={'tvr-col state-' + state}>
              <div className={'tvr-banner' + (state === 'called' ? ' banner-calling' : '')}>
                <span className="tvr-title">{loc(slot.windowName ?? snap.organization)}</span>
                <span className="tvr-winnum">{slot.windowNumber}</span>
              </div>

              <div className="tvr-called-zone">
                {cur ? (
                  <div key={cur.displayNumber} className="tvr-ticket">
                    {cur.displayNumber}
                  </div>
                ) : null}
                <div className="tvr-status">
                  {state === 'called' ? (
                    <>
                      {t.displayWindow}
                      <span className="tvr-chevrons" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      {slot.windowNumber}
                    </>
                  ) : state === 'serving' ? (
                    t.displayServing
                  ) : (
                    t.displayPleaseWait
                  )}
                </div>
              </div>

              <section className="tvr-wait">
                <div className="tvr-wait-head">
                  <b>{t.displayWaitingHeading}</b>
                  <span className="tvr-count">{snap.waiting.length}</span>
                </div>
                <Chips items={snap.waiting} />
              </section>
            </div>
          );
        })}
      </div>
      {footer}
    </div>
  );
}

function FlowClock({ intl }: { intl: string }): JSX.Element {
  const now = useNow(5_000);
  const d = new Date(now);
  return (
    <div className="pf-clock">
      <b>{d.toLocaleTimeString(intl, { hour: '2-digit', minute: '2-digit', hour12: false })}</b>
      <span>{d.toLocaleDateString(intl, { day: 'numeric', month: 'long', weekday: 'long' })}</span>
    </div>
  );
}

function StyleSwitcher({
  active,
  serverStyle,
  onSelect,
}: {
  active: DisplayStyle;
  serverStyle: DisplayStyle;
  onSelect: (s: DisplayStyle | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="display-style-switcher" role="group" aria-label={t.displayStyleLabel}>
      <span className="dss-label">{t.displayStyleLabel}</span>
      {STYLE_IDS.map((id) => (
        <button
          key={id}
          type="button"
          className={'dss-btn' + (active === id ? ' active' : '')}
          onClick={() => onSelect(id === serverStyle ? null : id)}
        >
          {t.displayStyles[id] ?? id}
        </button>
      ))}
    </div>
  );
}

function Clock({ intl }: { intl: string }): JSX.Element {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const tmr = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(tmr);
  }, []);
  return <span className="display-clock">{now.toLocaleTimeString(intl, { hour12: false })}</span>;
}

// ---------- Sequential Voice & Chime Queue ----------

let audioCtx: AudioContext | null = null;
let keepAliveSrc: AudioBufferSourceNode | null = null;
let speechErrors = 0;

function ensureAudio(): AudioContext | null {
  try {
    if (audioCtx && audioCtx.state === 'closed') {
      audioCtx = null;
      keepAliveSrc = null;
    }
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => undefined);
    if (!keepAliveSrc) {
      const ctx = audioCtx;
      const silent = ctx.createGain();
      silent.gain.value = 0.0001;
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, 22050);
      src.loop = true;
      src.connect(silent).connect(ctx.destination);
      src.start(0);
      keepAliveSrc = src;
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function unlockAudio(): AudioContext | null {
  const ctx = ensureAudio();
  if (ctx) void ctx.resume().catch(() => undefined);
  return ctx;
}

async function chime(volume: number): Promise<void> {
  const ctx = ensureAudio();
  if (!ctx) throw new Error('no audio context');
  if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
  if (ctx.state !== 'running') throw new Error('audio suspended');
  const t0 = ctx.currentTime;
  for (const [freq, offset] of [[880, 0], [1174, 0.18]] as [number, number][]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.0001, t0 + offset);
    gain.gain.exponentialRampToValueAtTime(volume * 0.5, t0 + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + offset);
    osc.stop(t0 + offset + 0.4);
  }
  await wait(700);
}

function speak(text: string, volume: number, locale: string): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    if (speechErrors >= 3) return resolve();
    let finished = false;
    const done = (outcome: 'ok' | 'fail' | 'neutral') => {
      if (finished) return;
      finished = true;
      if (outcome === 'fail') speechErrors += 1;
      else if (outcome === 'ok') speechErrors = 0;
      resolve();
    };
    try { if (speechSynthesis.paused) speechSynthesis.resume(); } catch { /* noop */ }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = locale;
    u.volume = volume;
    u.rate = 0.95;
    const prefix = locale.toLowerCase();
    const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase() === prefix)
      ?? speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(prefix.slice(0, 2)));
    if (voice) u.voice = voice;
    u.onend = () => done('ok');
    u.onerror = (ev) => {
      const kind = (ev as SpeechSynthesisErrorEvent).error ?? '';
      done(kind === 'interrupted' || kind === 'canceled' ? 'neutral' : 'fail');
    };
    try { speechSynthesis.speak(u); } catch { done('fail'); }
    setTimeout(() => done('neutral'), 8000);
  });
}

async function announce(text: string, mode: string, volume: number, locale: string): Promise<void> {
  const wantChime = mode === 'chime_then_speech' || mode === 'chime';
  const wantSpeech = mode === 'chime_then_speech' || mode === 'speech';
  if (mode === 'off') return;
  if (wantChime) await chime(volume);
  if (wantSpeech) await speak(text, volume, locale);
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function loadAnnounced(): Set<string> {
  try {
    const raw = sessionStorage.getItem('display.announced');
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveAnnounced(set: Set<string>): void {
  const arr = [...set].slice(-200);
  try { sessionStorage.setItem('display.announced', JSON.stringify(arr)); } catch { /* noop */ }
}
