import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ui/ErrorBoundary.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    console.error('[ActivePMO Global Error]', event.message, event.error || event.filename);
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.error('[ActivePMO Unhandled Promise Rejection]', event.reason);
  });
}

const rootEl = document.getElementById('root');

if (!rootEl) {
  console.error('[ActivePMO Bootstrap Error] Elemento #root não encontrado no index.html.');
} else {
  createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
