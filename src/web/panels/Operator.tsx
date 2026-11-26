// Operator Console: authentication, window lease, active ticket controls, personal & global queue views.
import type { JSX } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { OperatorStatsDto, StaffSnapshot, TicketDto, WsEnvelope } from '@shared/dto';
import { api, ApiError2, newIdempotencyKey } from '../api/http';
import { usePanelSocket } from '../api/usePanelSocket';
import { LangSwitcher, useI18n } from '../i18n';
import { ChangePasswordForm, ConnectionDot, fmtAge, fmtTime, LoginForm, LogoutButton, useSession } from '../ui';

export function OperatorPanel(): JSX.Element {
  const { t } = useI18n();
  const { session, onLogin, onLogout } = useSession();
  if (session.loading) return <div className="op muted">{t.loading}</div>;
  if (!session.me) return <LoginForm onLoggedIn={onLogin} />;
  if (session.me.user.mustChangePassword) return <ChangePasswordForm onDone={() => location.reload()} />;
  return <Workspace key={session.me.user.id} me={session.me} onLogout={onLogout} />;
}

function Workspace({ me, onLogout }: { me: import('@shared/dto').AuthMeDto; onLogout: () => void }): JSX.Element {
  const { lang, t, loc } = useI18n();
  const [stats, setStats] = useState<OperatorStatsDto | null>(null);
  const [statsError, setStatsError] = useState(false);
  const [snap, setSnap] = useState<StaffSnapshot | null>(null);
  const [tab, setTab] = useState<'mine' | 'all'>('mine');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, forceTick] = useState(0);
  const [lastUpdate, setLastUpdate] = useState(0);
  const snapRef = useRef<StaffSnapshot | null>(null);

  const commandPending = useRef(false);
  const [snapshotReady, setSnapshotReady] = useState(false);
  const refreshSequence = useRef(0);
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  const acceptSnapshot = useCallback((s: StaffSnapshot) => {
    if (snapRef.current && s.revision < snapRef.current.revision) return;
    snapRef.current = s;
    setLastUpdate(Date.now());
    setSnap(s);
    setSnapshotReady(true);
  }, []);

  const statsSequence = useRef(0);
  const loadStats = useCallback(async () => {
    const sequence = ++statsSequence.current;
    try {
      const nextStats = await api<OperatorStatsDto>('GET', '/api/operator/stats');
      if (sequence === statsSequence.current) {
        setStats(nextStats);
        setStatsError(false);
      }
    } catch {
      if (sequence === statsSequence.current) setStatsError(true);
    }
  }, []);

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    void loadStats();
    try {
      const s = await api<StaffSnapshot>('GET', '/api/staff/snapshot');
      acceptSnapshot(s);
    } catch (err) {
      if (sequence === refreshSequence.current) {
        setSnapshotReady(false);
        setError(t.opWsOffline);
      }
      if (err instanceof ApiError2 && err.status === 401) onLogoutRef.current();
    }
  }, [acceptSnapshot, loadStats, t.opWsOffline]);

  const { connected } = usePanelSocket('operator', {
    onSnapshot: (_r, p) => {
      ++refreshSequence.current;
      acceptSnapshot(p as StaffSnapshot);
      void loadStats();
    },
    onEvent: (env: WsEnvelope) => {
      if (['queue.changed', 'window.updated', 'ticket.updated', 'call.announced', 'system.day-changed'].includes(env.type)) {
        refresh();
        void loadStats();
      }
    },
  });

  const windowId = me.window?.id ?? null;
  const myWindow = snap?.windows?.find((w) => w.window.id === windowId) ?? null;
  const myLease = snap?.windows?.find((w) => w.window.id === windowId)?.leaseOwner ?? null;
  const isMeLease = !!myLease && myLease.isMySession && myLease.expiresAt > Date.now();
  const leaseInOtherSession = !!myLease && myLease.isMine && !isMeLease;
  const active = myWindow?.activeTicket ?? null;
  const isAdmin = me.user.role === 'admin';
  const canCommand = snapshotReady && (isMeLease || isAdmin) && !!windowId;

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), connected ? 15_000 : 5_000);
    return () => clearInterval(timer);
  }, [connected, refresh]);

  useEffect(() => {
    if (!windowId || !isMeLease) return;
    const tmr = setInterval(() => {
      api('POST', `/api/windows/${windowId}/heartbeat`, {}).catch(() => {
        api('POST', `/api/windows/${windowId}/claim`, {}).catch(() => refresh());
      });
    }, 20_000);
    return () => clearInterval(tmr);
  }, [windowId, isMeLease, refresh]);

  useEffect(() => {
    const tmr = setInterval(() => forceTick((x) => x + 1), 1000);
    return () => clearInterval(tmr);
  }, []);

  const [continuousMode, setContinuousMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('queue_operator_continuous') === 'true';
    } catch {
      return false;
    }
  });

  const updateContinuousMode = useCallback((val: boolean) => {
    setContinuousMode(val);
    try {
      localStorage.setItem('queue_operator_continuous', val ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, []);

  const cmd = async (fn: () => Promise<unknown>) => {
    if (commandPending.current) return;
    commandPending.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
      setSnapshotReady(false);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError2 ? `${err.message}` : 'Command failed');
      if (err instanceof ApiError2 && err.status === 401) onLogout();
      setSnapshotReady(false);
      await refresh();
    } finally {
      commandPending.current = false;
      setBusy(false);
    }
  };

  const claim = () =>
    cmd(async () => {
      await api('POST', `/api/windows/${windowId}/claim`, {});
    });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, a, [role=textbox]'))) return;
      if (e.repeat) { e.preventDefault(); return; }
      if (target instanceof HTMLElement && target.closest('button, [role=button]')) return;
      if (e.key === 'Enter') {
        if (commandPending.current || busy || !canCommand || !windowId) return;
        if (!active) {
          if (connected) {
            e.preventDefault();
            void cmd(() =>
              api('POST', `/api/windows/${windowId}/call-next`, {}, { 'idempotency-key': newIdempotencyKey() }),
            );
          }
        } else if (active.status === 'called') {
          e.preventDefault();
          void cmd(() => api('POST', `/api/tickets/${active.id}/start`, {}));
        } else if (active.status === 'serving') {
          if (continuousMode && !connected) return;
          e.preventDefault();
          if (continuousMode) {
            void cmd(() =>
              api(
                'POST',
                `/api/windows/${windowId}/complete-and-call-next`,
                { ticketId: active.id },
                { 'idempotency-key': newIdempotencyKey() },
              ),
            );
          } else {
            void cmd(() => api('POST', `/api/tickets/${active.id}/complete`, {}));
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, canCommand, windowId, active, connected, continuousMode]);

  if (!windowId && !isAdmin) {
    return (
      <div className="op">
        <div className="op-header">
          <b>{loc(me.user.displayName)}</b>
          <div className="spacer" />
          <LangSwitcher variant="compact" />
          <LogoutButton />
        </div>
        <OperatorDashboard stats={stats} statsError={statsError} />
        <div className="card err">{t.opNoWindow}</div>
      </div>
    );
  }

  const serviceIds = new Set(myWindow?.window?.serviceIds ?? []);
  const mine = (snap?.queue ?? []).filter((tk) => tk.status === 'waiting' && serviceIds.has(tk.serviceId));
  const all = snap?.queue ?? [];

  const callTicket = (tk: TicketDto) => {
    const reason = window.prompt(t.opBypassPrompt(tk.displayNumber));
    if (reason === null) return;
    return cmd(async () => {
      await api('POST', `/api/windows/${windowId}/call-ticket`, { ticketId: tk.id, reason }, { 'idempotency-key': newIdempotencyKey() });
    });
  };

  const recallLeft = active?.status === 'called' ? Math.max(0, Math.ceil(((active.lastCallAt ?? active.calledAt ?? 0) + (snap?.settings?.queue?.recallCooldownSec ?? 10) * 1000 - Date.now()) / 1000)) : 0;
  const deadlineLeft = active?.noShowDeadline ? Math.max(0, Math.ceil((active.noShowDeadline - Date.now()) / 1000)) : null;

  return (
    <div className="op">
      <div className="op-header">
        <b style={{ fontSize: 20 }}>{loc(me.user.displayName)}</b>
        {me.window && <span className="badge">{t.opWindowBadge(myWindow?.window?.number ?? me.window.number, myWindow?.window?.name ? loc(myWindow.window.name) : null)}</span>}
        {me.window?.serviceIds?.slice(0, 4).map((sid) => (
          <span key={sid} className="badge muted">{snap?.services?.find((s) => s.id === sid)?.prefix ?? sid}</span>
        ))}
        <div className="spacer" />
        <LangSwitcher variant="compact" />
        <ConnectionDot connected={connected} />
        <span className="muted" style={{ fontSize: 13 }}>{t.opSync} {lastUpdate ? fmtTime(lastUpdate, lang) : '—'}</span>
        <LogoutButton />
      </div>

      <OperatorDashboard stats={stats} statsError={statsError} />
      {!connected && <div className="card muted">{t.opWsOffline}</div>}
      {error && <div className="card err" role="alert" style={{ marginBottom: 12 }}>{error}{!snapshotReady && <button disabled={busy} onClick={() => void refresh()}>{t.opRefresh}</button>}</div>}

      {windowId && canCommand && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 14,
            padding: '12px 18px',
            borderRadius: 12,
            background: continuousMode ? 'rgba(18, 160, 92, 0.10)' : 'rgba(217, 130, 43, 0.12)',
            border: `1.5px solid ${continuousMode ? '#12a05c' : '#d9822b'}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 24, lineHeight: 1 }}>{continuousMode ? '🟢' : '⏸'}</span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 16, color: continuousMode ? '#0d6e3f' : '#9a520b' }}>
                {continuousMode ? t.opContOnTitle : t.opContOffTitle}
              </div>
              <div style={{ fontSize: 13, color: '#3b5763', marginTop: 2 }}>
                {continuousMode ? t.opContOnSub : t.opContOffSub}
              </div>
            </div>
          </div>
          <button
            type="button"
            style={{
              padding: '10px 20px',
              fontSize: 14,
              fontWeight: 600,
              borderRadius: 8,
              cursor: 'pointer',
              background: continuousMode ? '#d9822b' : '#12a05c',
              color: '#fff',
              border: 'none',
              boxShadow: '0 2px 6px rgba(0,0,0,0.1)',
            }}
            disabled={busy}
            aria-pressed={continuousMode}
            onClick={() => updateContinuousMode(!continuousMode)}
          >
            {continuousMode ? t.opPauseAuto : t.opEnableCont}
          </button>
        </div>
      )}

      {windowId && (
        <div className="card op-current">
          {!myLease && (
            <>
              <div style={{ fontSize: 22, marginBottom: 12 }}>{t.opUnclaimed}</div>
              <button className="primary" disabled={!windowId || busy} onClick={claim}>{t.opClaimWindow(myWindow?.window?.number)}</button>
            </>
          )}
          {myLease && !isMeLease && !isAdmin && leaseInOtherSession && (
            <div>
              <div style={{ fontSize: 22 }} className="err">{t.opTakenOtherTab}</div>
              <div className="muted" style={{ marginBottom: 12 }}>{t.opTakenOtherTabDesc(loc(me.user.displayName))}</div>
              <button className="primary" disabled={busy} onClick={claim}>{t.opTakeOver}</button>
            </div>
          )}
          {myLease && !isMeLease && !isAdmin && !leaseInOtherSession && (
            <div>
              <div style={{ fontSize: 22 }} className="err">{t.opOccupiedBy(loc(myLease.displayName))}</div>
              <div className="muted">{t.opOccupiedDesc}</div>
            </div>
          )}
          {(isMeLease || isAdmin) && (
            <>
              {isAdmin && !isMeLease && <div className="muted" style={{ marginBottom: 8 }}>{t.opAdminOverride}</div>}
              {active ? (
                <>
                  <div className="muted" style={{ fontSize: 18 }}>{t.opActiveTicket}</div>
                  <div className="num">{active.displayNumber}</div>
                  <div className="muted" style={{ fontSize: 18 }}>
                    {loc(active.serviceName)}
                    {active.reasonTitle ? ` — ${loc(active.reasonTitle)}` : ''} · {t.opInSystem} {fmtAge(active.createdAt, lang)}
                  </div>
                  <div style={{ margin: '8px 0' }}>
                    <span className={'badge ' + active.status}>{t.statuses[active.status]}</span>
                    {active.status === 'called' && deadlineLeft !== null && (
                      <span className="muted" style={{ marginLeft: 10 }}>{t.opNoShowIn(deadlineLeft)}</span>
                    )}
                  </div>
                  <div className="op-actions">
                    {active.status === 'called' && (
                      <>
                        <button className="ok" disabled={busy || !canCommand} onClick={() => cmd(() => api('POST', `/api/tickets/${active.id}/start`, {}))}>
                          {t.opStartService}
                        </button>
                        <button disabled={busy || !canCommand || !connected || recallLeft > 0} onClick={() => cmd(() => api('POST', `/api/tickets/${active.id}/recall`, {}))}>
                          {t.opRecall}{recallLeft > 0 ? ` (${recallLeft}s)` : ''}
                        </button>
                        <button className="danger" disabled={busy || !canCommand} onClick={() => cmd(() => api('POST', `/api/tickets/${active.id}/no-show`, {}))}>
                          {t.opMarkNoShow}
                        </button>
                      </>
                    )}
                    {active.status === 'serving' && continuousMode && (
                      <>
                        <button
                          className="ok"
                          style={{ fontWeight: 700 }}
                          disabled={busy || !canCommand || !connected}
                          onClick={() =>
                            cmd(() =>
                              api(
                                'POST',
                                `/api/windows/${windowId}/complete-and-call-next`,
                                { ticketId: active.id },
                                { 'idempotency-key': newIdempotencyKey() },
                              ),
                            )
                          }
                        >
                          {t.opCompleteCallNext}
                        </button>
                        <button
                          disabled={busy || !canCommand}
                          onClick={() => {
                            updateContinuousMode(false);
                            cmd(() => api('POST', `/api/tickets/${active.id}/complete`, {}));
                          }}
                        >
                          {t.opCompleteBreak}
                        </button>
                      </>
                    )}
                    {active.status === 'serving' && !continuousMode && (
                      <>
                        <button
                          className="ok"
                          disabled={busy || !canCommand}
                          onClick={() => cmd(() => api('POST', `/api/tickets/${active.id}/complete`, {}))}
                        >
                          {t.opCompleteVisit}
                        </button>
                        <button
                          disabled={busy || !canCommand || !connected}
                          onClick={() => {
                            cmd(async () => {
                              await api(
                                'POST',
                                `/api/windows/${windowId}/complete-and-call-next`,
                                { ticketId: active.id },
                                { 'idempotency-key': newIdempotencyKey() },
                              );
                              updateContinuousMode(true);
                            });
                          }}
                        >
                          {t.opCompleteCallNextSecondary}
                        </button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 24, margin: '14px 0' }}>{t.opReadyNext}</div>
                  <button className="primary" style={{ fontSize: 20, minHeight: 56 }} disabled={busy || !canCommand || !connected} onClick={() => cmd(() => api('POST', `/api/windows/${windowId}/call-next`, {}, { 'idempotency-key': newIdempotencyKey() }))}>
                    {t.opCallNext}
                  </button>
                  {!connected && <div className="muted" style={{ marginTop: 8 }}>{t.opWsUnlockHint}</div>}
                </>
              )}
            </>
          )}
        </div>
      )}

      <div className="tabs">
        <button className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>{t.opMyQueue} ({mine.length})</button>
        <button className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>{t.opAllQueue} ({all.length})</button>
      </div>
      <div className="card" style={{ padding: 6 }}>
        <table>
          <thead>
            <tr>
              {t.opCols.map((c) => <th key={c}>{c}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {(tab === 'mine' ? mine : all).map((tk) => (
              <tr key={tk.id}>
                <td><b>{tk.displayNumber}</b></td>
                <td>{loc(tk.serviceName)}</td>
                <td className="muted">{tk.reasonTitle ? loc(tk.reasonTitle) : '—'}</td>
                <td><span className={'badge ' + tk.status}>{t.statuses[tk.status]}</span></td>
                <td>{tk.status === 'waiting' ? tk.position ?? '—' : '—'}</td>
                <td>{fmtAge(tk.status === 'waiting' ? tk.queueEnteredAt : tk.createdAt, lang)}</td>
                <td>{tk.priority > 0 ? t.opVip : '—'}</td>
                <td>{tk.windowNumber ?? '—'}</td>
                <td>
                  {tab === 'mine' && tk.status === 'waiting' && canCommand && !active && (
                    <button disabled={busy || !connected || !canCommand} onClick={() => void callTicket(tk)}>{t.opCallBtn}</button>
                  )}
                </td>
              </tr>
            ))}
            {(tab === 'mine' ? mine : all).length === 0 && (
              <tr><td colSpan={9} className="muted">{t.opQueueEmpty}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function duration(sec: number | null, lang: import('@shared/i18n').Locale): string {
  if (sec === null) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  if (lang === 'zh-HK') return `${m} 分 ${s} 秒`;
  if (lang === 'ru') return `${m} мин ${s} сек`;
  return `${m}m ${s}s`;
}

function OperatorDashboard({ stats, statsError }: { stats: OperatorStatsDto | null; statsError: boolean }): JSX.Element {
  const { lang, t, loc } = useI18n();
  return (
    <section className="card" style={{ margin: '12px 0' }} aria-label={t.opStatsTitle}>
      <h3>{t.opStatsTitle}</h3>
      {statsError && <p role="status">{t.opStatsErr}</p>}
      {!stats && <p className="muted">{t.opStatsLoading}</p>}
      {stats && (
        <>
          <p><b>{t.opWaitingCount} {stats.queue.totalWaiting}</b> · {t.opLongestWait} {duration(stats.queue.longestWaitSec, lang)}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {stats.queue.byService.map(s => <span className="badge" key={s.serviceId}>{loc(s.serviceName)}: {s.count}</span>)}
          </div>
          <p><b>{t.opServedToday} {stats.shift.totalCompleted}</b> · {t.opAvgService} {duration(stats.shift.avgServiceSec, lang)} · {t.opNoShows} {stats.shift.totalNoShow}</p>
          <details>
            <summary>{t.opServiceBreakdown}</summary>
            <p>{stats.shift.byService.map(s => <span className="badge" key={s.serviceId}>{loc(s.serviceName)}: {s.count}</span>)}</p>
            {stats.shift.recentTickets.length === 0 && <p className="muted">{t.opNoCompletedYet}</p>}
            {stats.shift.recentTickets.map((tk, i) => <p key={i}>{tk.displayNumber} · {loc(tk.serviceName)} · {fmtTime(tk.finishedAt, lang)} · {duration(tk.durationSec, lang)}</p>)}
          </details>
        </>
      )}
    </section>
  );
}
