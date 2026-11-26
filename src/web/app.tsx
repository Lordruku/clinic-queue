// Мини-роутер по pathname: пять панелей + лендинг.
import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import { KioskPanel } from './panels/Kiosk';
import { OperatorPanel } from './panels/Operator';
import { DisplayPanel } from './panels/Display';
import { AdminPanel } from './panels/Admin';
import { DeskPanel } from './panels/Desk';
import { api } from './api/http';
import { Landing } from './Landing';

function currentPath(): string {
  return location.pathname.replace(/\/+$/, '') || '/';
}

export function App(): JSX.Element {
  const updateIcon = async () => {
    try {
      const data = await api<{ settings: { organization: { faviconUrl?: string } } }>('GET', '/api/public/config');
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? document.createElement('link');
      link.rel = 'icon'; link.href = data?.settings?.organization?.faviconUrl || '/favicon.ico'; document.head.appendChild(link);
    } catch { /* Keep the last icon during outages. */ }
  };
  useEffect(() => { void updateIcon(); const timer = setInterval(() => void updateIcon(), 120000); return () => clearInterval(timer); }, []);
  const [path, setPath] = useState(currentPath());
  useEffect(() => {
    const onPop = () => setPath(currentPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  switch (path) {
    case '/kiosk':
      return <KioskPanel />;
    case '/operator':
      return <OperatorPanel />;
    case '/display':
      return <DisplayPanel />;
    case '/admin':
      return <AdminPanel />;
    case '/desk':
      return <DeskPanel />;
    default:
      return <Landing />;
  }
}

export function navigate(to: string): void {
  history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}