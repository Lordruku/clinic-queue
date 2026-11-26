// Reception Desk: staff-assisted ticket issuance (capability desk.issue) + server print queue.
import type { JSX } from 'react';
import { useRef, useState } from 'react';
import type { AuthMeDto, PublicSettings, ReasonNodeDto, TicketDto, WsEnvelope } from '@shared/dto';
import { api, ApiError2, newIdempotencyKey } from '../api/http';
import { usePanelSocket } from '../api/usePanelSocket';
import { LangSwitcher, useI18n } from '../i18n';
import { ChangePasswordForm, ConnectionDot, fmtEta, LoginForm, LogoutButton, ReasonNavigator, useSession } from '../ui';

export function DeskPanel(): JSX.Element {
  const { t, loc } = useI18n();
  const { session, onLogin } = useSession();
  if (session.loading) return <div className="desk muted">{t.loading}</div>;
  if (!session.me) return <LoginForm onLoggedIn={onLogin} />;
  if (session.me.user.mustChangePassword) return <ChangePasswordForm onDone={() => location.reload()} />;
  const allowed = session.me.user.role === 'admin' || session.me.user.capabilities.includes('desk.issue');
  if (!allowed) {
    return (
      <div className="desk">
        <div className="op-header">
          <b>{loc(session.me.user.displayName)}</b>
          <div className="spacer" />
          <LangSwitcher variant="compact" />
          <LogoutButton />
        </div>
        <div className="card err">{t.deskNoPermission}</div>
      </div>
    );
  }
  return <Desk key={session.me.user.id} me={session.me} />;
}

interface DeskSnapshot {
  tree: ReasonNodeDto[];
  settings: PublicSettings;
}

function Desk({ me }: { me: AuthMeDto }): JSX.Element {
  const { lang, t, loc } = useI18n();
  const [snapshot, setSnapshot] = useState<DeskSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<{ ticket: TicketDto; printStatus: string | null } | null>(null);
  const [priority, setPriority] = useState(false);
  const [autoPrint, setAutoPrint] = useState(true);
  const [busy, setBusy] = useState(false);
  const idemRef = useRef<string | null>(null);
  const lastTicketId = useRef<string | null>(null);
  lastTicketId.current = last?.ticket?.id ?? null;

  const canPriority = me.user.role === 'admin' || me.user.capabilities.includes('desk.priority');

  const { connected } = usePanelSocket('desk', {
    onSnapshot: (_r, p) => setSnapshot(p as DeskSnapshot),
    onEvent: (env: WsEnvelope) => {
      if (env.type === 'print.updated') {
        const p = env.payload as { ticketId?: string; status?: string };
        if (p.ticketId && p.ticketId === lastTicketId.current) {
          setLast((prev) => (prev ? { ...prev, printStatus: p.status ?? null } : prev));
        }
      }
      if (env.type === 'catalog.changed' || env.type === 'settings.changed') {
        void api<{ items: ReasonNodeDto[] }>('GET', '/api/public/reasons').then((r) => setSnapshot((s) => (s ? { ...s, tree: r.items } : s))).catch(() => undefined);
        void api<{ settings: PublicSettings }>('GET', '/api/public/config').then((r) => setSnapshot((s) => (s ? { ...s, settings: r.settings } : s))).catch(() => undefined);
      }
    },
    extra: () => ({}),
  });

  const print = async (ticketId: string) => {
    try {
      const job = await api<{ jobId: string; status: string }>('POST', '/print', { ticketId, copies: 1 }, { 'idempotency-key': `print-${ticketId}` });
      setLast((prev) => (prev && prev.ticket.id === ticketId ? { ...prev, printStatus: job.status } : prev));
    } catch (err) {
      setError(err instanceof ApiError2 ? `${err.message}` : 'Printer unavailable; ticket saved');
    }
  };

  const issue = async (node: ReasonNodeDto) => {
    if (busy || !connected) return;
    setBusy(true);
    setError(null);
    idemRef.current = newIdempotencyKey();
    try {
      const res = await api<{ ticketId: string; trackingToken: string }>('POST', '/api/tickets', { reasonId: node.id, source: 'desk', ...(priority && canPriority ? { priority: 10 } : {}) }, { 'idempotency-key': idemRef.current });
      const ticket = await api<TicketDto>('GET', `/api/tickets/${res.ticketId}/status`, undefined, { Authorization: `Bearer ${res.trackingToken}` });
      setLast({ ticket, printStatus: null });
      if (autoPrint) await print(res.ticketId);
    } catch (err) {
      setError(err instanceof ApiError2 ? err.message : 'Ticket issuance error');
    } finally {
      setBusy(false);
      idemRef.current = null;
    }
  };

  return (
    <div className="desk">
      <div className="op-header">
        <b style={{ fontSize: 20 }}>{t.deskTitle}</b>
        <span className="muted">{loc(snapshot?.settings?.organization?.name)}</span>
        <div className="spacer" />
        <LangSwitcher variant="compact" />
        <ConnectionDot connected={connected} />
        <LogoutButton />
      </div>
      {error && <div className="card err" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="desk-issued">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t.deskIssueHeading}</h3>
          <div className="row" style={{ marginBottom: 10 }}>
            {canPriority && (
              <label className="row" style={{ margin: 0 }}>
                <input type="checkbox" checked={priority} onChange={(e) => setPriority(e.target.checked)} /> {t.deskPriorityBoost}
              </label>
            )}
            <label className="row" style={{ margin: 0 }}>
              <input type="checkbox" checked={autoPrint} onChange={(e) => setAutoPrint(e.target.checked)} /> {t.deskAutoPrint}
            </label>
          </div>
          {snapshot ? (
            <ReasonNavigator disabled={busy || !connected} tree={snapshot.tree} onAction={(n) => void issue(n)} />
          ) : (
            <div className="muted">{t.deskLoadingReasons}</div>
          )}
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{t.deskLastTicket}</h3>
          {!last && <div className="muted">{t.deskNoneYet}</div>}
          {last && (
            <>
              <div className="big-num">{last.ticket.displayNumber}</div>
              <div className="muted">{loc(last.ticket.serviceName)}{last.ticket.reasonTitle ? ` — ${loc(last.ticket.reasonTitle)}` : ''}</div>
              <div style={{ margin: '10px 0' }}>
                <span className={'badge ' + last.ticket.status}>
                  {last.ticket.status === 'waiting'
                    ? `${t.statuses.waiting} · #${last.ticket.position ?? '—'} · ${fmtEta(last.ticket.etaSec, lang)}`
                    : t.statuses[last.ticket.status]}
                </span>
              </div>
              <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
                {t.deskPrintStatus} {(last.printStatus && t.printStatuses[last.printStatus]) || '—'}. {t.deskMockHint}
              </div>
              <div className="row">
                <button disabled={busy} onClick={() => void print(last.ticket.id)}>{t.deskPrintBtn}</button>
                {(last.printStatus === 'failed' || last.printStatus === 'unknown') && (
                  <button
                    disabled={busy}
                    onClick={() => void (async () => {
                      try {
                        const job = await api<{ jobId: string; status: string }>('POST', '/print', { ticketId: last.ticket.id, copies: 1 }, { 'idempotency-key': newIdempotencyKey() });
                        setLast((prev) => (prev && prev.ticket.id === last.ticket.id ? { ...prev, printStatus: job.status } : prev));
                      } catch (err) {
                        setError(err instanceof ApiError2 ? err.message : 'Print error');
                      }
                    })()}
                  >
                    {t.deskRetryPrint}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
