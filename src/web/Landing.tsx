// Hub landing screen: quick access links to all 5 browser panels with tri-lingual switcher.
import type { JSX } from 'react';
import { LangSwitcher, useI18n } from './i18n';

export function Landing(): JSX.Element {
  const { t } = useI18n();
  const panels = [
    { href: '/kiosk', t: t.hubPanels.kiosk[0], d: t.hubPanels.kiosk[1] },
    { href: '/operator', t: t.hubPanels.operator[0], d: t.hubPanels.operator[1] },
    { href: '/display', t: t.hubPanels.display[0], d: t.hubPanels.display[1] },
    { href: '/admin', t: t.hubPanels.admin[0], d: t.hubPanels.admin[1] },
    { href: '/desk', t: t.hubPanels.desk[0], d: t.hubPanels.desk[1] },
  ];
  return (
    <div className="landing">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>{t.hubTitle}</h1>
        <div className="spacer" />
        <LangSwitcher variant="light" />
      </div>
      <p className="muted">{t.hubSub}</p>
      <div className="landing-grid">
        {panels.map((p) => (
          <a key={p.href} href={p.href}>
            <div className="t">{p.t}</div>
            <div className="d">{p.d}</div>
          </a>
        ))}
      </div>
    </div>
  );
}
