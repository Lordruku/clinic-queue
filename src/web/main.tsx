import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import { I18nProvider } from './i18n';
import { App } from './app';
import './styles/base.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary fallbackTitle="Application Display Error">
      <I18nProvider>
        <App />
      </I18nProvider>
    </ErrorBoundary>,
  );
}
