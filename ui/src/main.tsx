import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from './i18n';
import { initializeAppearanceBeforePaint } from './app/theme';
import { AppErrorBoundary } from './app/AppErrorBoundary';
import App from './app/App';
import './styles.css';

initializeAppearanceBeforePaint();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nextProvider i18n={i18n}>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </I18nextProvider>
  </React.StrictMode>,
);
