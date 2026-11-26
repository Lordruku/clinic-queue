// Shared UI components: icon registry, localized ReasonNavigator, auth forms, connection status, formatters.
import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import type { AuthMeDto, ReasonNodeDto } from '@shared/dto';
import { intlLocale, type Locale } from '@shared/i18n';
import { api, setCsrf, ApiError2 } from './api/http';
import { LangSwitcher, useI18n } from './i18n';

export const ICONS: Record<string, string> = {
  user: '👤',
  building: '🏢',
  chat: '💬',
  doc: '📄',
  calc: '🧮',
  clock: '⏱️',
  gear: '⚙️',
  card: '💳',
  heart: '❤️',
  star: '⭐',
  box: '📦',
  bell: '🔔',
  money: '💰',
  info: 'ℹ️',
};

export function iconOf(key: string | null): string {
  return (key && ICONS[key]) || '';
}

export function ConnectionDot({ connected }: { connected: boolean }): JSX.Element {
  const { t } = useI18n();
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className={'conn-dot ' + (connected ? 'on' : 'off')} />
      <span className="muted" style={{ fontSize: 13 }}>{connected ? t.connected : t.offline}</span>
    </span>
  );
}

// ---------- Recursive reason-tree navigator ----------

export interface NavigatorProps {
  tree: ReasonNodeDto[];
  onAction: (node: ReasonNodeDto) => void;
  backLabel?: string;
  disabled?: boolean;
}

export function ReasonNavigator({ tree, onAction, backLabel, disabled = false }: NavigatorProps): JSX.Element {
  const { t, loc } = useI18n();
  const [path, setPath] = useState<string[]>([]);
  const byParent = new Map<string | null, ReasonNodeDto[]>();
  for (const n of tree) {
    const list = byParent.get(n.parentId) ?? [];
    list.push(n);
    byParent.set(n.parentId, list);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);

  const currentParent = path.length ? path[path.length - 1] : null;
  const nodes = byParent.get(currentParent) ?? [];
  const trail = path.map((id) => tree.find((n) => n.id === id)).filter(Boolean) as ReasonNodeDto[];

  const open = (n: ReasonNodeDto) => {
    if (n.nodeType === 'action') onAction(n);
    else setPath([...path, n.id]);
  };

  return (
    <div className="reason-navigator">
      {trail.length > 0 && (
        <div className="crumbs">
          <button onClick={() => setPath([])}>{t.home}</button>
          {trail.map((c, i) => {
            const icon = iconOf(c.iconKey);
            return (
              <button key={c.id} onClick={() => setPath(path.slice(0, i + 1))}>
                {icon ? `${icon} ` : ''}{loc(c.title)}
              </button>
            );
          })}
        </div>
      )}
      <div className="kiosk-grid">
        {nodes.map((n) => {
          const icon = iconOf(n.iconKey);
          return (
            <button
              key={n.id}
              disabled={disabled}
              className={'reason-btn' + (n.nodeType === 'action' ? ' action' : '')}
              style={n.color ? { borderColor: n.color } : undefined}
              onClick={() => open(n)}
            >
              {icon ? <span className="icon">{icon}</span> : null}
              <span className="title">{loc(n.title)}</span>
              {n.subtitle && <span className="subtitle">{loc(n.subtitle)}</span>}
            </button>
          );
        })}
        {nodes.length === 0 && <div className="muted" style={{ fontSize: 22, padding: '30px 0' }}>{t.emptyReasons}</div>}
      </div>
      {path.length > 0 && (
        <div className="kiosk-nav">
          <button onClick={() => setPath(path.slice(0, -1))}>{backLabel ?? t.back}</button>
          <button onClick={() => setPath([])}>{t.mainMenu}</button>
        </div>
      )}
    </div>
  );
}

// ---------- Session & Authentication Forms ----------

export interface SessionState {
  me: AuthMeDto | null;
  loading: boolean;
}

export function useSession(): { session: SessionState; refresh: () => void; onLogin: (me: AuthMeDto) => void; onLogout: () => void } {
  const [session, setSession] = useState<SessionState>({ me: null, loading: true });
  const refresh = () => {
    api<AuthMeDto>('GET', '/api/auth/me')
      .then((me) => {
        setCsrf(me.csrfToken);
        setSession({ me, loading: false });
      })
      .catch(() => {
        setCsrf(null);
        setSession({ me: null, loading: false });
      });
  };
  useEffect(() => {
    refresh();
    const onRevoked = () => {
      setCsrf(null);
      setSession({ me: null, loading: false });
    };
    window.addEventListener('session-revoked', onRevoked);
    return () => window.removeEventListener('session-revoked', onRevoked);
  }, []);
  return {
    session,
    refresh,
    onLogin: (me) => {
      setCsrf(me.csrfToken);
      setSession({ me, loading: false });
    },
    onLogout: () => {
      setCsrf(null);
      setSession({ me: null, loading: false });
    },
  };
}

export function LoginForm({ onLoggedIn }: { onLoggedIn: (me: AuthMeDto) => void }): JSX.Element {
  const { t } = useI18n();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await api<AuthMeDto>('POST', '/api/auth/login', { login, password });
      onLoggedIn(me);
    } catch (err) {
      setError(err instanceof ApiError2 ? err.message : t.signInError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 400, margin: '80px auto' }}>
      <form className="card" onSubmit={submit}>
        <div className="row" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>{t.signIn}</h2>
          <div className="spacer" />
          <LangSwitcher variant="compact" />
        </div>
        <label>
          {t.username}
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoFocus autoComplete="username" />
        </label>
        <label>
          {t.password}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="err">{error}</p>}
        <div style={{ marginTop: 14 }}>
          <button className="primary" disabled={busy || !login || !password} style={{ width: '100%' }}>
            {busy ? t.signingIn : t.signIn}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ChangePasswordForm({ onDone }: { onDone: () => void }): JSX.Element {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next !== next2) return setError(t.pwMismatch);
    try {
      await api('POST', '/api/auth/change-password', { currentPassword: current, newPassword: next });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError2 ? err.message : t.signInError);
    }
  };
  return (
    <div style={{ maxWidth: 400, margin: '80px auto' }}>
      <form className="card" onSubmit={submit}>
        <h2>{t.changeTempPw}</h2>
        <label>{t.currentTempPw}</label>
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        <label>{t.newPwMin8}</label>
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
        <label>{t.confirmNewPw}</label>
        <input type="password" value={next2} onChange={(e) => setNext2(e.target.value)} />
        {error && <p className="err">{error}</p>}
        <div style={{ marginTop: 14 }}>
          <button className="primary" disabled={!current || next.length < 8}>{t.updatePw}</button>
        </div>
      </form>
    </div>
  );
}

export function LogoutButton(): JSX.Element {
  const { t } = useI18n();
  return (
    <button
      onClick={async () => {
        try {
          await api('POST', '/api/auth/logout', {});
        } finally {
          location.reload();
        }
      }}
    >
      {t.signOut}
    </button>
  );
}

// ---------- Formatters ----------

export function fmtEta(sec: number | null, lang: Locale = 'en'): string {
  if (sec === null || sec === undefined) return '—';
  const m = Math.round(sec / 60);
  if (lang === 'zh-HK') return m < 1 ? '少於 1 分鐘' : `約 ${m} 分鐘`;
  if (lang === 'ru') return m < 1 ? '< 1 мин' : `≈ ${m} мин`;
  return m < 1 ? '< 1 min' : `~${m} min`;
}

export function fmtAge(ms: number | null, lang: Locale = 'en'): string {
  if (!ms) return '—';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return lang === 'zh-HK' ? `${s} 秒` : lang === 'ru' ? `${s} с` : `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return lang === 'zh-HK' ? `${m} 分 ${s % 60} 秒` : lang === 'ru' ? `${m} мин ${s % 60} с` : `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return lang === 'zh-HK' ? `${h} 小時 ${m % 60} 分` : lang === 'ru' ? `${h} ч ${m % 60} мин` : `${h}h ${m % 60}m`;
}

export function fmtTime(ms: number, lang: Locale = 'en'): string {
  return new Date(ms).toLocaleTimeString(intlLocale(lang), { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
