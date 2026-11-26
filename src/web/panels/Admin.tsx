import { ErrorBoundary } from '../components/ErrorBoundary';
import { Receipt } from '../components/Receipt';
import { printCalibration } from '../print';
import { ticketDesigns } from '@shared/receipt';
import { RECEIPT_STRINGS } from '@shared/i18n';
// Admin Panel: live queue, reason tree builder, services & weights, windows, users, settings, analytics, audit.
import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DisplayStyle, PrintSettings, ReasonNodeDto, ServiceDto, StaffSnapshot, UserDto, WindowDto } from '@shared/dto';
import { api, ApiError2 } from '../api/http';
import { usePanelSocket } from '../api/usePanelSocket';
import { LangSwitcher, useI18n } from '../i18n';
import { ChangePasswordForm, ConnectionDot, fmtEta, ICONS, iconOf, LoginForm, LogoutButton, useSession } from '../ui';

type Section = 'queue' | 'reasons' | 'services' | 'windows' | 'users' | 'settings' | 'stats' | 'audit';
const SECTION_IDS: readonly Section[] = ['queue', 'reasons', 'services', 'windows', 'users', 'settings', 'stats', 'audit'] as const;

export function AdminPanel(): JSX.Element {
  const { t } = useI18n();
  const { session, onLogin } = useSession();
  if (session.loading) return <div className="admin muted">{t.loading}</div>;
  if (!session.me) return <LoginForm onLoggedIn={onLogin} />;
  if (session.me.user.mustChangePassword) return <ChangePasswordForm onDone={() => location.reload()} />;
  if (session.me.user.role !== 'admin') return <div className="admin-main card err">{t.adminOnly}</div>;
  return <Admin key={session.me.user.id} />;
}

function Admin(): JSX.Element {
  const { t } = useI18n();
  const [section, setSection] = useState<Section>(() => {
    const q = new URLSearchParams(window.location.search).get('section') as Section | null;
    return q && (SECTION_IDS as readonly string[]).includes(q) ? q : 'queue';
  });
  return (
    <div className="admin">
      <div className="admin-nav">
        <div style={{ padding: '8px 12px', fontWeight: 700 }}>{t.adminTitle}</div>
        <div style={{ padding: '0 12px 10px' }}>
          <LangSwitcher variant="compact" />
        </div>
        {SECTION_IDS.map((id) => (
          <button key={id} className={section === id ? 'active' : ''} onClick={() => setSection(id)}>
            {t.adminSections[id]}
          </button>
        ))}
        <div style={{ padding: 12 }}>
          <LogoutButton />
        </div>
      </div>
      <div className="admin-main">
        <ErrorBoundary key={section} fallbackTitle="Section Display Error">
          {section === 'queue' && <QueueSection />}
          {section === 'reasons' && <ReasonsSection />}
          {section === 'services' && <ServicesSection />}
          {section === 'windows' && <WindowsSection />}
          {section === 'users' && <UsersSection />}
          {section === 'settings' && <SettingsSection />}
          {section === 'stats' && <StatsSection />}
          {section === 'audit' && <AuditSection />}
        </ErrorBoundary>
      </div>
    </div>
  );
}

function useAsync<T>(
  fn: () => Promise<T>,
  deps: unknown[],
): { data: T | null; setData: React.Dispatch<React.SetStateAction<T | null>>; reload: () => Promise<T | null>; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const d = await fn();
      setData(d);
      setError(null);
      return d;
    } catch (e) {
      setError(e instanceof ApiError2 ? e.message : String(e));
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  return { data, setData, reload, error };
}

function Err({ error }: { error: string | null }): JSX.Element | null {
  return error ? <div className="card err" style={{ marginBottom: 10 }}>{error}</div> : null;
}

// ---------- Live Queue ----------

function QueueSection(): JSX.Element {
  const { lang, t, loc } = useI18n();
  const [snap, setSnap] = useState<StaffSnapshot | null>(null);
  const { connected } = usePanelSocket('admin', {
    onSnapshot: (_r, p) => setSnap(p as StaffSnapshot),
    onEvent: () => {
      void api<StaffSnapshot>('GET', '/api/staff/snapshot').then(setSnap).catch(() => undefined);
    },
  });
  const act = async (path: string, body?: unknown) => {
    try {
      await api('POST', path, body ?? {});
    } catch (e) {
      alert(e instanceof ApiError2 ? e.message : 'Error');
    }
    void api<StaffSnapshot>('GET', '/api/staff/snapshot').then(setSnap).catch(() => undefined);
  };
  return (
    <div>
      <div className="row"><h2>{t.adminLiveQueue}</h2><div className="spacer" /><ConnectionDot connected={connected} /></div>
      <div className="card" style={{ padding: 6 }}>
        <table>
          <thead>
            <tr>
              <th>{t.opCols[0]}</th><th>{t.opCols[1]}</th><th>{t.opCols[3]}</th><th>{t.opCols[4]}</th>
              <th>{t.opCols[5]}</th><th>{t.opCols[7]}</th><th>{t.opCols[6]}</th><th>{t.adminActionsCol}</th>
            </tr>
          </thead>
          <tbody>
            {(snap?.queue ?? []).map((tk) => (
              <tr key={tk.id}>
                <td><b>{tk.displayNumber}</b></td>
                <td>{loc(tk.serviceName)}</td>
                <td><span className={'badge ' + tk.status}>{t.statuses[tk.status]}</span></td>
                <td>{tk.position ?? '—'}</td>
                <td>{fmtEta(tk.etaSec, lang)}</td>
                <td>{tk.windowNumber ?? '—'}</td>
                <td>{tk.priority > 0 ? t.opVip : '—'}</td>
                <td className="row">
                  {tk.status === 'waiting' && (
                    <>
                      <button onClick={() => { const r = window.prompt(t.adminCancelPrompt); if (r) void act(`/api/tickets/${tk.id}/cancel`, { reason: r }); }}>{t.adminCancel}</button>
                      <button onClick={() => void act(`/api/tickets/${tk.id}/priority`, { priority: tk.priority > 0 ? 0 : 10 })}>{tk.priority > 0 ? t.adminRemovePriority : t.adminSetPriority}</button>
                    </>
                  )}
                  {tk.status === 'no_show' && <button onClick={() => void act(`/api/tickets/${tk.id}/requeue`)}>{t.adminRequeue}</button>}
                </td>
              </tr>
            ))}
            {(snap?.queue ?? []).length === 0 && <tr><td colSpan={8} className="muted">{t.adminNoActive}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Visit Reason Tree Builder ----------

interface AdminNode extends ReasonNodeDto {
  childCount: number;
  usedCount: number;
}

function ReasonsSection(): JSX.Element {
  const { t, loc } = useI18n();
  const { data, setData, reload, error } = useAsync<{ items: AdminNode[] }>(() => api('GET', '/api/admin/reasons'), []);
  const services = useAsync<{ items: ServiceDto[] }>(() => api('GET', '/api/admin/services'), []);
  const nodes = data?.items ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  const [actionError, setActionError] = useState<string | null>(null);

  const ordered = useMemo(() => {
    const out: AdminNode[] = [];
    const walk = (parentId: string | null, depth: number) => {
      const kids = nodes.filter((n) => n.parentId === parentId).sort((a, b) => a.sortOrder - b.sortOrder);
      for (const k of kids) {
        out.push({ ...k, ...({ depth } as object) } as AdminNode & { depth: number });
        walk(k.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [nodes]);

  const patchReason = async (patch: Record<string, unknown>): Promise<void> => {
    if (!selected) return;
    setActionError(null);
    try {
      const updated = await api<ReasonNodeDto>('PATCH', `/api/admin/reasons/${selected.id}`, { ...patch, version: selected.version });
      setData((prev) => prev ? { ...prev, items: prev.items.map((n) => (n.id === updated.id ? { ...n, ...updated } : n)) } : prev);
      void reload();
    } catch (e) {
      void reload();
      throw new Error(e instanceof ApiError2 ? e.message : e instanceof Error ? e.message : 'Save failed');
    }
  };

  const siblings = nodes.filter((n) => n.parentId === selected?.parentId).sort((a, b) => a.sortOrder - b.sortOrder);
  const sibIndex = selected ? siblings.findIndex((n) => n.id === selected.id) : -1;

  const moveReason = async (dir: 'up' | 'down') => {
    if (!selected) return;
    const target = dir === 'up' ? siblings[sibIndex - 1] : siblings[sibIndex + 1];
    if (!target) return;
    setActionError(null);
    try {
      await api('POST', `/api/admin/reasons/${selected.id}/move`, {
        parentId: selected.parentId,
        beforeId: dir === 'up' ? target.id : siblings[sibIndex + 2]?.id ?? null,
        version: selected.version,
      });
      await reload();
    } catch (e) {
      void reload();
      setActionError(e instanceof ApiError2 ? e.message : 'Move error');
    }
  };

  const reparentReason = async (parentId: string | null) => {
    if (!selected) return;
    setActionError(null);
    try {
      await api('POST', `/api/admin/reasons/${selected.id}/move`, { parentId, beforeId: null, version: selected.version });
      await reload();
    } catch (e) {
      void reload();
      setActionError(e instanceof ApiError2 ? e.message : 'Move error');
    }
  };

  const deleteReason = async () => {
    if (!selected) return;
    if (!confirm('Delete this node?')) return;
    setActionError(null);
    try {
      await api('DELETE', `/api/admin/reasons/${selected.id}`);
      setSelectedId(null);
      await reload();
    } catch (e) {
      void reload();
      setActionError(e instanceof ApiError2 ? e.message : 'Delete error');
    }
  };

  return (
    <div>
      <h2>{t.adminTreeHeading}</h2>
      <Err error={error ?? services.error ?? actionError} />
      <div className="tree-editor">
        <div className="card">
          <div className="row" style={{ marginBottom: 10 }}>
            <button onClick={async () => {
              setActionError(null);
              try {
                const created = await api<{ id: string }>('POST', '/api/admin/reasons', { parentId: selected?.parentId ?? null, nodeType: 'category', title: 'New Category' });
                setSelectedId(created.id);
                await reload();
              } catch (e) { setActionError(e instanceof ApiError2 ? e.message : 'Error'); }
            }}>{t.adminAddCat}</button>
            <button onClick={async () => {
              const svcs = services.data?.items ?? [];
              if (!svcs.length) { setActionError('Create a service first under Services.'); return; }
              setActionError(null);
              try {
                const created = await api<{ id: string }>('POST', '/api/admin/reasons', { parentId: selected?.parentId ?? null, nodeType: 'action', serviceId: svcs[0].id, title: 'New Service Button' });
                setSelectedId(created.id);
                await reload();
              } catch (e) { setActionError(e instanceof ApiError2 ? e.message : 'Error'); }
            }}>{t.adminAddAction}</button>
          </div>
          <ul className="tree-list">
            {ordered.map((n) => (
              <li key={n.id}>
                <div
                  className={'node' + (n.id === selectedId ? ' selected' : '') + (n.enabled ? '' : ' disabled')}
                  style={{ paddingLeft: 10 + (n as unknown as { depth: number }).depth * 22 }}
                  onClick={() => setSelectedId(n.id)}
                >
                  <span>{iconOf(n.iconKey)}</span>
                  <span>{loc(n.title)}</span>
                  <span className="muted" style={{ fontSize: 12 }}>{n.nodeType === 'category' ? t.adminCatTag : services.data?.items?.find((s) => s.id === n.serviceId)?.prefix ?? '?'}</span>
                  {!n.enabled && <span className="badge">{t.adminDisabledTag}</span>}
                  {n.childCount > 0 && <span className="muted" style={{ fontSize: 12 }}>({n.childCount})</span>}
                </div>
              </li>
            ))}
            {ordered.length === 0 && <li className="muted">{t.adminTreeEmpty}</li>}
          </ul>
        </div>
        <div>
          {selected ? (
            <NodeForm
              key={selected.id}
              node={selected}
              services={services.data?.items ?? []}
              parents={ordered.filter((n) => n.nodeType === 'category' && n.id !== selected.id)}
              onDelete={() => void deleteReason()}
              onMove={moveReason}
              onReparent={reparentReason}
              onPatch={patchReason}
            />
          ) : (
            <div className="card muted">{t.adminSelectNodeHint}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function NodeForm({
  node, services, parents, onPatch, onMove, onReparent, onDelete,
}: {
  node: AdminNode;
  services: ServiceDto[];
  parents: (AdminNode & { depth?: number })[];
  onPatch: (patch: Record<string, unknown>) => Promise<void>;
  onMove: (dir: 'up' | 'down') => Promise<void>;
  onReparent: (parentId: string | null) => Promise<void>;
  onDelete: () => void;
}): JSX.Element {
  const { t, loc } = useI18n();
  const [title, setTitle] = useState(node.title);
  const [subtitle, setSubtitle] = useState(node.subtitle ?? '');
  const [confirmation, setConfirmation] = useState(node.confirmationText ?? '');
  const [iconKey, setIconKey] = useState(node.iconKey ?? '');
  const [color, setColor] = useState(node.color ?? '');
  const [serviceId, setServiceId] = useState(node.serviceId ?? '');
  const [enabled, setEnabled] = useState(node.enabled);
  const [parentId, setParentId] = useState<string>(node.parentId ?? '');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setTitle(node.title);
    setSubtitle(node.subtitle ?? '');
    setConfirmation(node.confirmationText ?? '');
    setIconKey(node.iconKey ?? '');
    setColor(node.color ?? '');
    setServiceId(node.serviceId ?? '');
    setEnabled(node.enabled);
    setParentId(node.parentId ?? '');
    setErrorMsg(null);
  }, [node.id, node.version, node.title, node.subtitle, node.confirmationText, node.iconKey, node.color, node.serviceId, node.enabled, node.parentId]);

  const dirty =
    title !== node.title ||
    subtitle !== (node.subtitle ?? '') ||
    confirmation !== (node.confirmationText ?? '') ||
    iconKey !== (node.iconKey ?? '') ||
    color !== (node.color ?? '') ||
    serviceId !== (node.serviceId ?? '') ||
    enabled !== node.enabled;

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) { setErrorMsg('Title is required (1–120 chars)'); return; }
    setSaving(true); setErrorMsg(null); setSavedMsg(null);
    try {
      await onPatch({
        title: trimmedTitle,
        subtitle: subtitle.trim() || null,
        confirmationText: confirmation.trim() || null,
        iconKey: iconKey || null,
        color: color.trim() || null,
        enabled,
        ...(node.nodeType === 'action' ? { serviceId } : {}),
      });
      setSavedMsg(t.adminSaved);
      setTimeout(() => setSavedMsg(null), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Save error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>{node.nodeType === 'category' ? t.adminNodeForm.category : t.adminNodeForm.action}</h3>
      <div className="form-grid">
        <div className="full">
          <label>{t.adminNodeForm.title}</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={saving} />
        </div>
        <div className="full">
          <label>{t.adminNodeForm.subtitle}</label>
          <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} disabled={saving} />
        </div>
        {node.nodeType === 'action' && (
          <>
            <div className="full">
              <label>{t.adminNodeForm.confirmation}</label>
              <textarea rows={2} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} disabled={saving} />
            </div>
            <div>
              <label>{t.adminNodeForm.service}</label>
              <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} disabled={saving}>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>{s.prefix} — {loc(s.name)}</option>
                ))}
              </select>
            </div>
          </>
        )}
        <div>
          <label>{t.adminNodeForm.icon}</label>
          <select value={iconKey} onChange={(e) => setIconKey(e.target.value)} disabled={saving}>
            <option value="">—</option>
            {Object.entries(ICONS).map(([k, v]) => <option key={k} value={k}>{v} {k}</option>)}
          </select>
        </div>
        <div>
          <label>{t.adminNodeForm.color}</label>
          <input value={color} onChange={(e) => setColor(e.target.value)} placeholder="#0ea5e9" disabled={saving} />
        </div>
        <div>
          <label>{t.adminNodeForm.parent}</label>
          <select value={parentId} onChange={(e) => setParentId(e.target.value)} disabled={saving}>
            <option value="">—</option>
            {parents.map((p) => <option key={p.id} value={p.id}>{'—'.repeat((p.depth ?? 0) + 1)} {loc(p.title)}</option>)}
          </select>
        </div>
        <div>
          <label>{t.adminNodeForm.visible}</label>
          <div>
            <input id="en-node" type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={saving} />{' '}
            <span className="muted">{node.enabled ? t.adminNodeForm.activeHint : t.adminNodeForm.hiddenHint}</span>
          </div>
        </div>
      </div>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="primary" disabled={!dirty || saving} onClick={() => void handleSave()}>
          {saving ? t.adminSaving : t.adminSave}
        </button>
        {savedMsg && <span className="ok-text" style={{ fontWeight: 600, marginLeft: 8 }}>✓ {savedMsg}</span>}
        {errorMsg && <span className="err" style={{ fontWeight: 600, marginLeft: 8 }}>⚠ {errorMsg}</span>}
        {parentId !== (node.parentId ?? '') && (
          <button disabled={saving} onClick={() => void onReparent(parentId || null)}>{t.adminNodeForm.moveParent}</button>
        )}
        <button disabled={saving} onClick={() => void onMove('up')}>{t.adminNodeForm.up}</button>
        <button disabled={saving} onClick={() => void onMove('down')}>{t.adminNodeForm.down}</button>
        <div className="spacer" />
        <button className="danger" onClick={onDelete} disabled={saving || node.childCount > 0 || node.usedCount > 0}>
          {t.adminDelete}
        </button>
      </div>
      <div className="preview-box" style={{ marginTop: 14 }}>
        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>{t.adminPreviewLabel}</div>
        <button className={'reason-btn' + (node.nodeType === 'action' ? ' action' : '')} style={{ width: 300, borderColor: color || undefined }}>
          <span className="icon">{iconOf(iconKey || null)}</span>
          <span className="title">{loc(title)}</span>
          {subtitle && <span className="subtitle">{loc(subtitle)}</span>}
        </button>
      </div>
    </div>
  );
}

// ---------- Services ----------

function ServicesSection(): JSX.Element {
  const { t, loc } = useI18n();
  const { data, reload, error } = useAsync<{ items: ServiceDto[] }>(() => api('GET', '/api/admin/services'), []);
  const call = async (fn: () => Promise<unknown>) => {
    try { await fn(); reload(); } catch (e) { alert(e instanceof ApiError2 ? e.message : 'Error'); }
  };
  return (
    <div>
      <h2>{t.adminServicesHeading}</h2>
      <Err error={error} />
      <div className="card">
        <table>
          <thead><tr>{t.adminServiceCols.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
          <tbody>
            {(data?.items ?? []).map((s) => (
              <tr key={s.id}>
                <td><b>{s.prefix}</b></td>
                <td>{loc(s.name)}</td>
                <td>{s.defaultDurationSec}</td>
                <td><b>{s.basePriority}</b></td>
                <td>{s.enabled ? '✅' : '⛔'}</td>
                <td className="row">
                  <button onClick={() => {
                    const name = window.prompt('Service name', s.name);
                    if (!name) return;
                    const dur = window.prompt('Default duration (sec)', String(s.defaultDurationSec));
                    const priority = window.prompt('Base priority weight (0–100)', String(s.basePriority));
                    if (priority === null) return;
                    void call(() => api('PATCH', `/api/admin/services/${s.id}`, { basePriority: Number(priority), name, defaultDurationSec: Number(dur) || s.defaultDurationSec, version: s.version }));
                  }}>{t.adminEdit}</button>
                  <button onClick={() => void call(() => api('PATCH', `/api/admin/services/${s.id}`, { enabled: !s.enabled, version: s.version }))}>{s.enabled ? t.adminDisable : t.adminEnable}</button>
                  <button className="danger" onClick={() => { if (confirm('Delete service?')) void call(() => api('DELETE', `/api/admin/services/${s.id}`)); }}>{t.adminDelete}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 12 }}>
          <button onClick={() => {
            const name = window.prompt('New service name');
            if (!name) return;
            const prefix = (window.prompt('Ticket prefix (1–3 letters, e.g. GP)') ?? '').toUpperCase();
            const dur = Number(window.prompt('Average duration (sec)', '300')) || 300;
            const priority = window.prompt('Base priority weight (0–100)', '0');
            if (priority === null) return;
            void call(() => api('POST', '/api/admin/services', { basePriority: Number(priority), name, prefix, defaultDurationSec: dur }));
          }}>{t.adminNewService}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- Windows ----------

function WindowsSection(): JSX.Element {
  const { t, loc } = useI18n();
  const [editor, setEditor] = useState<{ id?: string; version?: number; number: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const { data, reload, error } = useAsync<{ items: (WindowDto & { id: string })[] }>(() => api('GET', '/api/admin/windows'), []);
  const services = useAsync<{ items: ServiceDto[] }>(() => api('GET', '/api/admin/services'), []);
  const settings = useAsync<{ settings: { display: { windowIds: string[]; style?: DisplayStyle; styleSwitcher?: boolean } } }>(() => api('GET', '/api/admin/settings'), []);
  const call = async (fn: () => Promise<unknown>) => {
    try { await fn(); reload(); settings.reload(); } catch (e) { alert(e instanceof ApiError2 ? e.message : 'Error'); }
  };
  const displayIds = settings.data?.settings?.display?.windowIds ?? [];
  const toggleDisplay = (id: string) => {
    const current = new Set(displayIds);
    if (current.has(id)) current.delete(id);
    else {
      if (current.size >= 2) return alert('TV display supports two pinned windows. Uncheck one first.');
      current.add(id);
    }
    void call(() => api('PATCH', '/api/admin/settings', { settings: { display: { windowIds: [...current] } } }));
  };
  const displayStyle: DisplayStyle = settings.data?.settings?.display?.style ?? 'flow';
  const setDisplayStyle = (style: DisplayStyle) => {
    void call(() => api('PATCH', '/api/admin/settings', { settings: { display: { style } } }));
  };
  const styleSwitcherOn = settings.data?.settings?.display?.styleSwitcher !== false;
  const setStyleSwitcher = (on: boolean) => {
    void call(() => api('PATCH', '/api/admin/settings', { settings: { display: { styleSwitcher: on } } }));
  };
  const styleIds: DisplayStyle[] = ['flow', 'arrow_refined', 'arrow', 'shared', 'split', 'columns', 'classic'];
  return (
    <div>
      <h2>{t.adminWindowsHeading}</h2>
      {editor && (
        <form className="card window-editor" onSubmit={async e => {
          e.preventDefault();
          if (saving) return;
          setSaving(true); setEditorError('');
          try {
            const number = editor.number.trim();
            if (!number) throw new Error('Window number is required');
            await api(editor.id ? 'PATCH' : 'POST', editor.id ? `/api/admin/windows/${editor.id}` : '/api/admin/windows', {
              number, name: editor.name.trim() || (editor.id ? null : ''), ...(editor.id ? { version: editor.version } : { serviceIds: [] }),
            });
            setEditor(null); reload();
          } catch (err) { setEditorError(err instanceof Error ? err.message : 'Save error'); }
          finally { setSaving(false); }
        }}>
          <h3>{editor.id ? t.adminWinEditTitle : t.adminWinNewTitle}</h3>
          <fieldset disabled={saving}>
            <label>{t.adminWinNumLabel}<input autoFocus required maxLength={8} placeholder="e.g. 1 or 10" value={editor.number} onChange={e => setEditor({ ...editor, number: e.target.value })} /></label>
            <label>{t.adminWinNameLabel}<input placeholder="e.g. General Intake" value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })} /></label>
            <div className="row">
              <button type="button" onClick={() => setEditor({ ...editor, name: '' })}>{t.adminClearName}</button>
              <button className="primary" type="submit">{saving ? t.adminSaving : t.adminSave}</button>
              <button type="button" onClick={() => setEditor(null)}>{t.adminCancel}</button>
            </div>
          </fieldset>
          {editorError && <p className="err" role="alert">{editorError}</p>}
        </form>
      )}
      <Err error={error ?? services.error} />
      <div className="card" style={{ marginBottom: 12 }}>
        <b>{t.adminDisplayStyle} </b>
        {styleIds.map((st) => (
          <label key={st} className="row" style={{ display: 'inline-flex', margin: '4px 14px 4px 0' }}>
            <input type="radio" name="display-style" checked={displayStyle === st} onChange={() => setDisplayStyle(st)} /> {t.displayStyles[st] ?? st}
          </label>
        ))}
      </div>
      <div className="card" style={{ marginBottom: 12 }}>
        <label className="row" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={styleSwitcherOn} onChange={(e) => setStyleSwitcher(e.target.checked)} /> {t.adminShowStyleSwitcher}
        </label>
        <p style={{ margin: '6px 0 0', fontSize: 13, opacity: 0.7 }}>{t.adminStyleSwitcherHint}</p>
      </div>
      <div className="card">
        <table>
          <thead><tr>{t.adminWindowCols.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
          <tbody>
            {(data?.items ?? []).map((w) => (
              <tr key={w.id}>
                <td><b>{t.displayWindow} {w.number}</b></td>
                <td>{w.name ? loc(w.name) : '—'}</td>
                <td>
                  {(services.data?.items ?? []).map((s) => (
                    <label key={s.id} className="row" style={{ margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={w.serviceIds.includes(s.id)}
                        onChange={() => {
                          const ids = new Set(w.serviceIds);
                          if (ids.has(s.id)) ids.delete(s.id);
                          else ids.add(s.id);
                          void call(() => api('PUT', `/api/admin/windows/${w.id}/services`, { serviceIds: [...ids] }));
                        }}
                      />
                      {s.prefix} {loc(s.name)}
                    </label>
                  ))}
                </td>
                <td>
                  <input type="checkbox" checked={displayIds.includes(w.id)} onChange={() => toggleDisplay(w.id)} title="Pin to TV display" />
                </td>
                <td>{w.enabled ? '✅' : '⛔'}</td>
                <td className="row">
                  <button onClick={() => { setEditor({ id: w.id, version: w.version, number: w.number, name: w.name ?? '' }); setEditorError(''); }}>{t.adminEdit}</button>
                  <button onClick={() => void call(() => api('PATCH', `/api/admin/windows/${w.id}`, { enabled: !w.enabled, version: w.version }))}>{w.enabled ? t.adminDisable : t.adminEnable}</button>
                  <button className="danger" onClick={() => { if (confirm('Delete window?')) void call(() => api('DELETE', `/api/admin/windows/${w.id}`)); }}>{t.adminDelete}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 12 }}>
          <button onClick={() => { setEditor({ number: '', name: '' }); setEditorError(''); }}>{t.adminNewWindow}</button>
          <span className="muted" style={{ marginLeft: 12 }}>{t.adminPinnedWindows(displayIds.length)}</span>
        </div>
      </div>
    </div>
  );
}

// ---------- Users ----------

function UsersSection(): JSX.Element {
  const { t, loc } = useI18n();
  const { data, reload, error } = useAsync<{ items: UserDto[] }>(() => api('GET', '/api/admin/users'), []);
  const windows = useAsync<{ items: WindowDto[] }>(() => api('GET', '/api/admin/windows'), []);
  const call = async (fn: () => Promise<unknown>) => {
    try { await fn(); reload(); } catch (e) { alert(e instanceof ApiError2 ? e.message : 'Error'); }
  };
  return (
    <div>
      <h2>{t.adminUsersHeading}</h2>
      <Err error={error ?? windows.error} />
      <div className="card">
        <table>
          <thead><tr>{t.adminUserCols.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
          <tbody>
            {(data?.items ?? []).map((u) => (
              <tr key={u.id}>
                <td><b>{u.login}</b></td>
                <td>{loc(u.displayName)}</td>
                <td>{u.role}</td>
                <td className="row">
                  {(['desk.issue', 'desk.priority'] as const).map((cap) => (
                    <label key={cap} className="row" style={{ margin: 0, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={u.capabilities.includes(cap)}
                        onChange={() => {
                          const caps = new Set(u.capabilities);
                          if (caps.has(cap)) caps.delete(cap);
                          else caps.add(cap);
                          void call(() => api('PATCH', `/api/admin/users/${u.id}`, { capabilities: [...caps] }));
                        }}
                      />
                      {cap}
                    </label>
                  ))}
                </td>
                <td>
                  <select value={u.windowId ?? ''} onChange={(e) => void call(() => api('PATCH', `/api/admin/users/${u.id}`, { windowId: e.target.value || null }))}>
                    <option value="">—</option>
                    {(windows.data?.items ?? []).map((w) => <option key={w.id} value={w.id}>{t.displayWindow} {w.number}</option>)}
                  </select>
                </td>
                <td>{u.enabled ? '✅' : '⛔'}</td>
                <td className="row">
                  <button onClick={() => {
                    const pw = window.prompt('New temporary password (min. 8 chars)');
                    if (!pw) return;
                    void call(() => api('POST', `/api/admin/users/${u.id}/reset-password`, { newPassword: pw }));
                  }}>{t.adminResetPw}</button>
                  <button onClick={() => void call(() => api('PATCH', `/api/admin/users/${u.id}`, { enabled: !u.enabled }))}>{u.enabled ? t.adminDisable : t.adminEnable}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 12 }}>
          <button onClick={() => {
            const login = window.prompt('Username (ASCII letters/digits)');
            if (!login) return;
            const displayName = window.prompt('Display Name', login) ?? login;
            const role = window.prompt('Role: operator or admin', 'operator') === 'admin' ? 'admin' : 'operator';
            const pw = window.prompt('Temporary password (min. 8 chars)');
            if (!pw) return;
            void call(() => api('POST', '/api/admin/users', { login, displayName, role, password: pw }));
          }}>{t.adminNewUser}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- Settings ----------

function SettingsSection(): JSX.Element {
  const { t } = useI18n();
  const { data, reload, error } = useAsync<{ settings: Record<string, Record<string, unknown>>; versions: Record<string, number> }>(() => api('GET', '/api/admin/settings'), []);
  const [form, setForm] = useState<string>('');
  useEffect(() => { if (data) setForm(JSON.stringify(data.settings, null, 2)); }, [data]);
  const save = async () => {
    let parsed: Record<string, Record<string, unknown>>;
    try { parsed = JSON.parse(form); } catch { return alert('Invalid JSON syntax'); }
    try {
      await api('PATCH', '/api/admin/settings', { settings: parsed, versions: data?.versions });
      reload();
    } catch (e) { alert(e instanceof ApiError2 ? e.message : 'Error'); }
  };
  return (
    <div>
      <h2>{t.adminSettingsHeading}</h2>
      <FaviconEditor url={String(data?.settings?.organization?.faviconUrl || '/favicon.ico')} onSaved={reload} />
      {data?.settings && data?.versions && <PrintTemplateEditor settings={data.settings} versions={data.versions} onSaved={reload} />}
      <h3>{t.adminAdvancedJson}</h3>
      <Err error={error} />
      <div className="card">
        <label><input type="checkbox" checked={(() => { try { return JSON.parse(form).kiosk?.autoPrint !== false; } catch { return false; } })()} onChange={e => {
          try { const parsed = JSON.parse(form); parsed.kiosk = { ...parsed.kiosk, autoPrint: e.target.checked }; setForm(JSON.stringify(parsed, null, 2)); } catch { alert('Fix JSON syntax first'); }
        }} /> {t.adminAutoPrintKiosk}</label>
        <label>{t.adminPrintMethod}<select value={(() => { try { return JSON.parse(form).kiosk?.printMethod ?? 'server'; } catch { return 'server'; } })()} onChange={e => {
          try { const parsed = JSON.parse(form); parsed.kiosk = { ...parsed.kiosk, printMethod: e.target.value }; setForm(JSON.stringify(parsed, null, 2)); } catch { alert('Fix JSON syntax first'); }
        }}>
          <option value="server">Server-side PrintDriver (ESC/POS, System, Mock)</option>
          <option value="browser">Silent Browser / Native WebView2 Print</option>
          <option value="both">Both Server &amp; Browser</option>
        </select></label>
        <label>{t.adminPrintDriver}<select value={(() => { try { return JSON.parse(form).print?.driver ?? 'mock'; } catch { return 'mock'; } })()} onChange={e => {
          try { const parsed = JSON.parse(form); parsed.print = { ...parsed.print, driver: e.target.value }; setForm(JSON.stringify(parsed, null, 2)); } catch { alert('Fix JSON syntax first'); }
        }}>
          <option value="mock">Mock Driver (log-only demo mode)</option>
          <option value="system">OS System Spooler (Windows PowerShell / Linux CUPS lpr)</option>
          <option value="escpos">Direct ESC/POS Thermal Printer (TCP:9100 or USB/Serial)</option>
        </select></label>
        <textarea rows={20} style={{ width: '100%', fontFamily: 'monospace' }} value={form} onChange={(e) => setForm(e.target.value)} />
        <div style={{ marginTop: 10 }}>
          <button className="primary" onClick={() => void save()}>{t.adminSaveSettings}</button>
        </div>
      </div>
    </div>
  );
}

const PRINT_FLAG_KEYS = ['showService', 'showReason', 'showDateTime', 'showPosition', 'showEta'] as const;

function PrintTemplateEditor({ settings, versions, onSaved }: {
  settings: Record<string, Record<string, unknown>>; versions: Record<string, number>; onSaved: () => void;
}): JSX.Element {
  const { lang, t } = useI18n();
  const [draft, setDraft] = useState(() => settings.print as unknown as PrintSettings);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sampleDate] = useState(() => new Date());
  useEffect(() => { setDraft(settings.print as unknown as PrintSettings); }, [settings]);
  const update = <K extends keyof PrintSettings>(key: K, value: PrintSettings[K]) => {
    setDraft(current => ({ ...current, [key]: value })); setMessage(''); setError('');
  };
  const designLabels = RECEIPT_STRINGS[lang].designs;
  return (
    <section className="card print-template">
      <h3>{t.adminReceiptTemplate}</h3>
      <div className="print-template-grid">
        <form onSubmit={async e => {
          e.preventDefault(); if (busy) return; setBusy(true); setMessage(''); setError('');
          try {
            const { ticketDesign, paperWidth, headerText, subHeaderText, footer, customText, showService, showReason, showDateTime, showPosition, showEta } = draft;
            await api('PATCH', '/api/admin/settings', { settings: { print: { ticketDesign, paperWidth, headerText, subHeaderText, footer, customText, showService, showReason, showDateTime, showPosition, showEta } }, versions: { print: versions.print } });
            setMessage(t.adminSaved); onSaved();
          } catch (err) { setError(err instanceof Error ? err.message : 'Save failed'); }
          finally { setBusy(false); }
        }}>
          <fieldset disabled={busy}>
            <legend>{t.adminLayoutLegend}</legend>
            <div className="ticket-design-options" role="radiogroup" aria-label={t.adminLayoutLegend}>
              {(Object.keys(ticketDesigns) as Array<keyof typeof ticketDesigns>).map(design => {
                const option = ticketDesigns[design];
                return (
                  <label className={`ticket-design-card ${draft.ticketDesign === design ? 'selected' : ''}`} key={design}>
                    <input type="radio" name="ticket-design" checked={draft.ticketDesign === design} onChange={() => update('ticketDesign', design)} />
                    <strong>{designLabels[design].title}</strong><span>~{option.range} mm</span>
                    <span className="tape-saving">{design === 'standard' ? t.adminBaseline : t.adminPaperSavings(Math.round((1 - option.mm / 120) * 100))}</span>
                    <small>{designLabels[design].description}</small>
                  </label>
                );
              })}
            </div>
            <div>{t.adminRollWidth}</div>
            <div className="row">{(['80mm', '58mm'] as const).map(width => <label className="row" key={width}><input type="radio" name="paper-width" checked={draft.paperWidth === width} onChange={() => update('paperWidth', width)} />{width}</label>)}</div>
            <label>{t.adminReceiptHeader}<input maxLength={300} placeholder="Defaults to organization name" value={draft.headerText} onChange={e => update('headerText', e.target.value)} /></label>
            <label>{t.adminReceiptSubheader}<input maxLength={300} placeholder="Central Medical Wing" value={draft.subHeaderText} onChange={e => update('subHeaderText', e.target.value)} /></label>
            {PRINT_FLAG_KEYS.map((key) => <label className="row" key={key}><input type="checkbox" checked={draft[key]} onChange={e => update(key, e.target.checked)} />{t.adminPrintFlags[key]}</label>)}
            <label>{t.adminReceiptCustom}<textarea rows={2} maxLength={300} placeholder="Please have your ID card ready" value={draft.customText} onChange={e => update('customText', e.target.value)} /></label>
            <label>{t.adminReceiptFooter}<input maxLength={300} value={draft.footer} onChange={e => update('footer', e.target.value)} /></label>
            <button className="primary" type="submit">{busy ? t.adminSaving : t.adminSave}</button>
          </fieldset>
          {error && <p className="err" role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
        </form>
        <div className="receipt-preview-area">
          <h4>{t.adminReceiptPreview} · {draft.paperWidth}</h4>
          <div className={`receipt-preview paper-${draft.paperWidth} ticket-design-${draft.ticketDesign ?? 'standard'}`}>
            <Receipt document={{ ...draft, locale: lang, organization: String(settings.organization.name), timezone: String(settings.organization.timezone), number: 'EC-004', service: 'Express: Medical Certificate', reason: 'Medical Certificate', issuedAt: sampleDate.getTime(), position: 2, etaText: fmtEta(180, lang) }} />
          </div>
          <div className="row" style={{ marginTop: '0.75rem', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="primary" disabled={busy} onClick={async () => {
              setMessage(''); setError('');
              try {
                const result = await printCalibration(draft.paperWidth === '58mm' ? 58 : 80, 4, lang);
                setMessage(`Calibration sheet sent: ${result.widthMm}×${result.heightMm} mm`);
              } catch (err) { setError(err instanceof Error ? err.message : 'Print failed'); }
            }}>{t.adminCalibrationBtn}</button>
          </div>
          <p role="status">Estimated roll feed: ~{ticketDesigns[draft.ticketDesign ?? 'standard'].mm} mm per ticket ({ticketDesigns[draft.ticketDesign ?? 'standard'].range} mm).</p>
        </div>
      </div>
    </section>
  );
}

// ---------- Analytics & Stats ----------

interface StatsRow {
  date: string;
  issued: number;
  done: number;
  noShow: number;
  cancelled: number;
  noShowRate: number;
  avgWaitSec: number | null;
  avgServiceSec: number | null;
}

function StatsSection(): JSX.Element {
  const { lang, t } = useI18n();
  const [from, setFrom] = useState(() => new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const { data, error } = useAsync<{ items: StatsRow[] }>(() => api('GET', `/api/admin/stats?from=${from}&to=${to}`), [from, to]);
  const fmtMin = (sec: number | null) => sec === null ? '—' : lang === 'zh-HK' ? `${Math.round(sec / 60)} 分鐘` : lang === 'ru' ? `${Math.round(sec / 60)} мин` : `${Math.round(sec / 60)} min`;
  return (
    <div>
      <h2>{t.adminStatsHeading}</h2>
      <Err error={error} />
      <div className="row" style={{ marginBottom: 10 }}>
        <label style={{ margin: 0 }}>{t.adminFrom} <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label style={{ margin: 0 }}>{t.adminTo} <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <a href={`/api/admin/stats.csv?from=${from}&to=${to}`}><button>{t.adminExportCsv}</button></a>
      </div>
      <div className="card" style={{ padding: 6 }}>
        <table>
          <thead><tr>{t.adminStatsCols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {(data?.items ?? []).map((r) => (
              <tr key={r.date}>
                <td><b>{r.date}</b></td><td>{r.issued}</td><td>{r.done}</td><td>{r.noShow}</td><td>{r.cancelled}</td><td>{r.noShowRate}%</td>
                <td>{fmtMin(r.avgWaitSec)}</td>
                <td>{fmtMin(r.avgServiceSec)}</td>
              </tr>
            ))}
            {(data?.items ?? []).length === 0 && <tr><td colSpan={8} className="muted">{t.adminNoData}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Audit Log ----------

interface AuditRow {
  id: string;
  actorLogin: string;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: number;
}

function AuditSection(): JSX.Element {
  const { intl, t } = useI18n();
  const { data, reload, error } = useAsync<{ items: AuditRow[] }>(() => api('GET', '/api/admin/audit?limit=100'), []);
  return (
    <div>
      <div className="row"><h2>{t.adminAuditHeading}</h2><button onClick={reload}>{t.adminRefresh}</button></div>
      <Err error={error} />
      <div className="card" style={{ padding: 6 }}>
        <table>
          <thead><tr>{t.adminAuditCols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {(data?.items ?? []).map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.createdAt).toLocaleString(intl)}</td>
                <td>{r.actorLogin}</td>
                <td><code>{r.action}</code></td>
                <td className="muted">{r.entityType} {r.entityId.slice(0, 8)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FaviconEditor({ url, onSaved }: { url: string; onSaved: () => unknown }): JSX.Element {
  const { t } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const save = async (reset: boolean) => {
    setBusy(true); setMessage('');
    try {
      let dataUrl: string | undefined;
      if (!reset) {
        if (!file || file.size > 256 * 1024) throw new Error('Select an icon file up to 256 KB');
        dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.onerror = () => reject(new Error('Failed to read file'));
          r.readAsDataURL(file);
        });
      }
      await api('POST', '/api/admin/favicon', reset ? { reset: true } : { dataUrl });
      setMessage(t.adminSaved); onSaved();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Upload failed'); }
    finally { setBusy(false); }
  };
  return (
    <section className="card">
      <h3>{t.adminFaviconHeading}</h3>
      <img src={url} alt="Current favicon" width={48} height={48} style={{ background: '#202838', padding: 8, borderRadius: 8 }} />
      <label>{t.adminFaviconFileLabel}<input type="file" accept=".ico,.png,.svg,.jpg,.jpeg" disabled={busy} onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
      <div className="row">
        <button disabled={busy || !file} onClick={() => void save(false)}>{t.adminUploadApply}</button>
        <button disabled={busy} onClick={() => void save(true)}>{t.adminResetDefault}</button>
      </div>
      <p role="status">{busy ? t.adminSaving : message}</p>
    </section>
  );
}
