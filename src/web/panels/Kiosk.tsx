import { Receipt } from '../components/Receipt';
// Visitor Kiosk: reason tree → confirmation → ticket issuance → ticket screen → auto-reset.
import type { JSX } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { IssuedTicketDto, PublicSettings, ReasonNodeDto, TicketDto, WsEnvelope } from '@shared/dto';
import { printTicket } from '../print';
import { api, ApiError2, newIdempotencyKey } from '../api/http';
import { usePanelSocket } from '../api/usePanelSocket';
import { LangSwitcher, useI18n } from '../i18n';
import { ConnectionDot, fmtEta, ReasonNavigator } from '../ui';

interface KioskSnapshot {
  tree: ReasonNodeDto[];
  settings: PublicSettings;
  ownTicket?: TicketDto;
}

type Stage = 'nav' | 'confirm' | 'ticket';

export function KioskPanel(): JSX.Element {
  const { lang, t, loc } = useI18n();
  const [snapshot, setSnapshot] = useState<KioskSnapshot | null>(null);
  const [navVersion, setNavVersion] = useState(0);
  const [stage, setStage] = useState<Stage>('nav');
  const [selected, setSelected] = useState<ReasonNodeDto | null>(null);
  const [issued, setIssued] = useState<TicketDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issuing, setIssuing] = useState(false);

  const [printState, setPrintState] = useState<'idle' | 'printing' | 'done' | 'error'>('idle');
  const [remaining, setRemaining] = useState(6);
  const reprintKey = useRef<string | null>(null);
  const [printAttempt, setPrintAttempt] = useState(0);
  const browserPrintPending = useRef(false);
  const receiptRef = useRef<HTMLDivElement | null>(null);
  const ticketRef = useRef<{ id: string; token: string } | null>(null);
  const idemRef = useRef<string | null>(null);
  const stageRef = useRef<Stage>('nav');
  stageRef.current = stage;
  const { connected, resubscribe } = usePanelSocket(
    'kiosk',
    {
      onSnapshot: (_rev, payload) => {
        const snap = payload as KioskSnapshot;
        setSnapshot(snap);
        if (snap.ownTicket && stageRef.current === 'ticket') setIssued(snap.ownTicket);
      },
      onEvent: (env: WsEnvelope) => {
        if (env.type === 'ticket.updated' && issued && (env.payload as { ticketId?: string }).ticketId === issued.id) {
          const p = env.payload as { position?: number | null; etaSec?: number | null; status?: TicketDto['status'] };
          setIssued((prev) => (prev ? { ...prev, position: p.position ?? prev.position, etaSec: p.etaSec ?? prev.etaSec, status: p.status ?? prev.status } : prev));
        }
        if (env.type === 'catalog.changed' || env.type === 'settings.changed') {
          void api<{ items: ReasonNodeDto[] }>('GET', '/api/public/reasons').then((r) => setSnapshot((s) => (s ? { ...s, tree: r.items } : s))).catch(() => undefined);
          void api<{ settings: PublicSettings }>('GET', '/api/public/config').then((r) => setSnapshot((s) => (s ? { ...s, settings: r.settings } : s))).catch(() => undefined);
        }
      },
      extra: () => (ticketRef.current ? { ticketId: ticketRef.current.id, trackingToken: ticketRef.current.token } : {}),
    },
  );

  const settings = snapshot?.settings;
  const browserMode = settings?.kiosk?.printMethod === 'browser' || settings?.kiosk?.printMethod === 'both';
  const browserModeRef = useRef(false);
  browserModeRef.current = browserMode;
  if (!browserMode) browserPrintPending.current = false;

  const goHome = useCallback(() => {
    setStage('nav');
    reprintKey.current = null;
    setPrintState('idle');
    browserPrintPending.current = false;
    lastActivity.current = Date.now();
    setNavVersion((v) => v + 1);
    setSelected(null);
    setIssued(null);
    setError(null);
    ticketRef.current = null;
    idemRef.current = null;
    resubscribe();
  }, [resubscribe]);

  useEffect(() => {
    if (stage !== 'ticket') return;
    const seconds = Math.max(5, settings?.kiosk?.ticketScreenSec ?? 6) + 15;
    const tmr = setTimeout(goHome, seconds * 1000);
    return () => clearTimeout(tmr);
  }, [stage, settings?.kiosk?.ticketScreenSec, goHome]);

  useEffect(() => {
    if (stage !== 'ticket' || printState === 'printing') return;
    const seconds = Math.max(5, settings?.kiosk?.ticketScreenSec ?? 6);
    const deadline = Date.now() + seconds * 1000;
    setRemaining(seconds);
    const tick = setInterval(() => setRemaining(Math.max(0, (deadline - Date.now()) / 1000)), 100);
    const tmr = setTimeout(goHome, seconds * 1000);
    return () => { clearTimeout(tmr); clearInterval(tick); };
  }, [stage, settings?.kiosk?.ticketScreenSec, goHome, printState]);

  useEffect(() => {
    if (printState !== 'printing') return;
    const tmr = setTimeout(() => setPrintState('error'), 20_000);
    return () => clearTimeout(tmr);
  }, [printState]);

  useEffect(() => {
    if (stage !== 'ticket' || printState !== 'printing' || !browserMode) return;
    let disposed = false;
    let finish: ReturnType<typeof setTimeout> | undefined;
    const start = setTimeout(() => {
      if (!browserModeRef.current || !browserPrintPending.current) {
        finish = setTimeout(() => setPrintState('done'), 3000);
        return;
      }
      browserPrintPending.current = false;
      void (async () => {
        try {
          if (!receiptRef.current) throw new Error('Receipt is unavailable');
          const is58 = settings?.print?.paperWidth === '58mm' || receiptRef.current.classList.contains('paper-58mm');
          const result = await printTicket({
            markup: receiptRef.current.outerHTML,
            widthMm: is58 ? 58 : 80,
            design: settings?.print?.ticketDesign ?? 'compact',
            locale: lang,
          });
          if (disposed) return;
          console.info('[print] page', result.widthMm, 'x', result.heightMm, 'mm, attempts:', result.attempts);
          finish = setTimeout(() => setPrintState('done'), 3000);
        } catch (err) {
          console.warn('[print] ticket print failed', err);
          if (!disposed) setPrintState('error');
        }
      })();
    }, 150);

    return () => {
      disposed = true;
      clearTimeout(start);
      clearTimeout(finish);
    };
  }, [stage, printState, printAttempt, browserMode, settings?.print?.paperWidth, settings?.print?.ticketDesign, lang]);

  // Block pinch-zoom, wheel-zoom, gestures, and context menus on kiosk touchscreens.
  useEffect(() => {
    const onTouchStart = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault(); };
    const onTouchMove = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault(); };
    const preventGesture = (e: Event) => { e.preventDefault(); };
    const onWheel = (e: WheelEvent) => { if (e.ctrlKey) e.preventDefault(); };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '-' || e.key === '=' || e.key === '0')) e.preventDefault();
    };
    const onContextMenu = (e: MouseEvent) => { e.preventDefault(); };

    window.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('gesturestart', preventGesture as EventListener, { passive: false });
    window.addEventListener('gesturechange', preventGesture as EventListener, { passive: false });
    window.addEventListener('gestureend', preventGesture as EventListener, { passive: false });
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('contextmenu', onContextMenu);

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('gesturestart', preventGesture as EventListener);
      window.removeEventListener('gesturechange', preventGesture as EventListener);
      window.removeEventListener('gestureend', preventGesture as EventListener);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, []);

  const reprint = async () => {
    if (!ticketRef.current || printState === 'printing') return;
    if (browserMode) {
      browserPrintPending.current = true;
      setPrintState('printing');
      setPrintAttempt(v => v + 1);
      return;
    }
    browserPrintPending.current = false;
    const ticket = ticketRef.current;
    setPrintState('printing');
    reprintKey.current ??= newIdempotencyKey();
    try {
      await api('POST', `/api/tickets/${ticket.id}/reprint`, {}, {
        Authorization: `Bearer ${ticket.token}`, 'idempotency-key': reprintKey.current,
      });
      reprintKey.current = null;
      if (ticketRef.current === ticket) setPrintState('done');
    } catch {
      if (ticketRef.current === ticket) setPrintState('error');
    }
  };

  const lastActivity = useRef(Date.now());
  useEffect(() => {
    const bump = () => { lastActivity.current = Date.now(); };
    document.addEventListener('pointerdown', bump);
    document.addEventListener('keydown', bump);
    const timer = setInterval(() => {
      if (stageRef.current === 'ticket' || issuing) return;
      if (Date.now() - lastActivity.current > (settings?.kiosk?.inactivitySec ?? 30) * 1000) {
        goHome();
        setError(null);
      }
    }, 2000);
    return () => {
      clearInterval(timer);
      document.removeEventListener('pointerdown', bump);
      document.removeEventListener('keydown', bump);
    };
  }, [settings?.kiosk?.inactivitySec, issuing, goHome]);

  useEffect(() => {
    if (stage !== 'ticket' || !issued) return;
    const tmr = setInterval(() => {
      if (!ticketRef.current) return;
      api<TicketDto>('GET', `/api/tickets/${ticketRef.current.id}/status`, undefined, { Authorization: `Bearer ${ticketRef.current.token}` })
        .then(setIssued)
        .catch(() => undefined);
    }, 10_000);
    return () => clearInterval(tmr);
  }, [stage, issued]);

  const issue = async () => {
    if (!selected || issuing) return;
    let sound: AudioContext | undefined;
    if (settings?.audio?.mode !== 'off') {
      try { sound = new AudioContext(); void sound.resume().catch(() => undefined); } catch { /* Audio optional */ }
    }
    setIssuing(true);
    setError(null);
    if (!idemRef.current) idemRef.current = newIdempotencyKey();
    try {
      const res = await api<IssuedTicketDto & { printJobId: string | null; autoPrint: boolean }>('POST', '/api/tickets', { reasonId: selected.id, source: 'kiosk' }, { 'idempotency-key': idemRef.current });
      idemRef.current = null;
      ticketRef.current = { id: res.ticketId, token: res.trackingToken };
      try {
        const ticket = await api<TicketDto>('GET', `/api/tickets/${res.ticketId}/status`, undefined, { Authorization: `Bearer ${res.trackingToken}` });
        setIssued(ticket);
      } catch {
        setIssued({
          id: res.ticketId,
          businessDate: '',
          displayNumber: (res as unknown as { displayNumber: string }).displayNumber ?? '…',
          serviceId: '',
          serviceName: res.serviceName,
          reasonTitle: selected.title,
          status: 'waiting',
          priority: 0,
          windowId: null,
          windowNumber: null,
          source: 'kiosk',
          createdAt: Date.now(),
          queueEnteredAt: 0,
          calledAt: null,
          servingAt: null,
          finishedAt: null,
          noShowDeadline: null,
          position: (res as unknown as { position: number | null }).position ?? null,
          etaSec: (res as unknown as { etaSec: number | null }).etaSec ?? null,
          version: 1,
        });
      }
      const browserPrint = settings?.kiosk?.autoPrint !== false && settings?.print?.enabled !== false && browserModeRef.current;
      browserPrintPending.current = browserPrint;
      setPrintState(browserPrint ? 'printing' : res.printJobId || res.autoPrint ? 'done' : settings?.kiosk?.autoPrint && settings?.print?.enabled ? 'error' : 'idle');
      if (sound?.state === 'running') {
        const oscillator = sound.createOscillator();
        const gain = sound.createGain();
        oscillator.connect(gain); gain.connect(sound.destination);
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime((settings?.audio?.volume ?? 0.8) * 0.15, sound.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, sound.currentTime + 0.2);
        oscillator.start(); oscillator.stop(sound.currentTime + 0.2);
        const context = sound;
        oscillator.onended = () => { void context.close().catch(() => undefined); };
        sound = undefined;
      }
      setStage('ticket');
      resubscribe();
    } catch (err) {
      setError(err instanceof ApiError2 ? err.message : t.kioskNetworkErr);
    } finally {
      if (sound) void sound.close().catch(() => undefined);
      setIssuing(false);
    }
  };

  return (
    <>
      <div className="kiosk">
        {!connected && <div className="offline-banner">{t.kioskOffline}</div>}
        <div className="kiosk-top-bar">
          <LangSwitcher variant="kiosk" />
          <div className="spacer" />
          <ConnectionDot connected={connected} />
        </div>
        <div className="kiosk-body">
          <div className="kiosk-content-wrap">
            <h1 className="kiosk-title">{loc(settings?.organization?.name ?? 'ClinicQueue — Demo Medical Center')}</h1>
            {stage === 'nav' && (
              <>
                <h2 className="kiosk-subtitle">{loc(settings?.kiosk?.title ?? 'Please select your reason for visit')}</h2>
                {snapshot ? (
                  <ReasonNavigator
                    key={navVersion}
                    tree={snapshot.tree}
                    onAction={(n) => {
                      setSelected(n);
                      idemRef.current = null;
                      setStage('confirm');
                    }}
                  />
                ) : (
                  <div className="muted" style={{ fontSize: 24, padding: '40px 0' }}>{t.loading}</div>
                )}
              </>
            )}
            {stage === 'confirm' && selected && (
              <div className="ticket-screen">
                <h2 className="confirm-title">{loc(selected.title)}</h2>
                {selected.confirmationText && <p className="ticket-meta">{loc(selected.confirmationText)}</p>}
                {error && <p className="err" style={{ fontSize: 22, marginTop: 12 }}>{error}</p>}
                <div className="kiosk-nav" style={{ justifyContent: 'center' }}>
                  <button onClick={() => { setStage('nav'); setError(null); }}>{t.back}</button>
                  <button className="primary" disabled={!connected || issuing} onClick={() => void issue()}>
                    {issuing ? t.kioskIssuing : t.kioskGetTicket}
                  </button>
                </div>
              </div>
            )}
            {stage === 'ticket' && issued && (
              <div className="ticket-screen">
                {printState !== 'idle' && (
                  <div className="kiosk-print-banner" role="status">
                    <span className={`kiosk-led ${printState === 'printing' ? 'active' : 'done'}`} />
                    <div className="kiosk-print-text">
                      <div className="kiosk-print-title">
                        {printState === 'printing'
                          ? t.kioskPrintPrinting
                          : printState === 'error'
                          ? t.kioskPrintError
                          : t.kioskPrintDone}
                      </div>
                      <div className="kiosk-print-sub">
                        {printState === 'error' ? t.kioskPrintErrorSub : t.kioskPrintDoneSub}
                      </div>
                    </div>
                  </div>
                )}
                <div className="muted" style={{ fontSize: 26 }}>{t.kioskYourTicket}</div>
                {printState !== 'printing' && (
                  <div role="timer">
                    {t.kioskReturnIn(Math.ceil(remaining))}
                    <progress style={{ display: 'block', width: '100%' }} max={Math.max(5, settings?.kiosk?.ticketScreenSec ?? 6)} value={remaining} />
                  </div>
                )}
                <div className="ticket-number">{issued.displayNumber}</div>
                <div className="ticket-meta">{loc(issued.serviceName)}{issued.reasonTitle ? ` — ${loc(issued.reasonTitle)}` : ''}</div>
                {issued.status === 'waiting' && (
                  <>
                    <div className="ticket-big">{t.kioskPosInQueue} <b>{issued.position ?? '—'}</b></div>
                    <div className="ticket-big">{t.kioskEstWait} <b>{fmtEta(issued.etaSec, lang)}</b></div>
                  </>
                )}
                {(issued.status === 'called' || issued.status === 'serving') && (
                  <div className="ticket-big ok-text">{t.kioskNowCalling} {t.kioskWindowLabel} <b>{issued.windowNumber}</b></div>
                )}
                {issued.status === 'no_show' && <div className="ticket-big err">{t.kioskNoShow}</div>}
                {issued.status === 'done' && <div className="ticket-big ok-text">{t.kioskDone}</div>}
                {issued.status === 'cancelled' && <div className="ticket-big muted">{t.kioskCancelled}</div>}
                <div className="kiosk-nav" style={{ justifyContent: 'center' }}>
                  <button onClick={() => void reprint()} disabled={printState === 'printing'}>{t.kioskReprint}</button>
                  <button className="primary" onClick={goHome} disabled={printState === 'printing'}>{t.kioskFinishBtn}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {browserMode && stage === 'ticket' && issued && (
        <div ref={receiptRef} className={`printable-ticket paper-${settings?.print?.paperWidth ?? '80mm'} ticket-design-${settings?.print?.ticketDesign ?? 'standard'}`} aria-hidden="true">
          <style>{`@media print { @page { size: ${settings?.print?.paperWidth ?? '80mm'} auto; margin: 0; } }`}</style>
          <Receipt document={{ ...settings?.print, locale: lang, organization: settings?.organization?.name ?? '', timezone: settings?.organization?.timezone, number: issued.displayNumber, service: issued.serviceName, reason: issued.reasonTitle, issuedAt: issued.createdAt, position: issued.position, etaText: issued.etaSec != null ? fmtEta(issued.etaSec, lang) : null, footer: settings?.print?.footer ?? 'Please retain your ticket until called' }} />
        </div>
      )}
    </>
  );
}
