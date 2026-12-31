import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { enforceFrameBusting } from './utils/securityShield';

enforceFrameBusting();

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          className="notranslate"
          style={{
            width: '100%',
            height: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            background: '#0f1115',
            color: '#f3f4f6',
            padding: 24,
            textAlign: 'center',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          <strong style={{ fontSize: 18 }}>r/place Online</strong>
          <p style={{ fontSize: 13.5, color: '#9ca3af', maxWidth: 360 }}>
            Un module du navigateur (ex. traduction automatique) a interrompu l'affichage. Cliquez ci dessous pour recharger proprement la toile.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              background: '#ff4500',
              color: '#fff',
              border: 'none',
              borderRadius: 999,
              padding: '11px 24px',
              fontWeight: 800,
              fontSize: 14,
              cursor: 'pointer',
            }}
          >
            Recharger la toile
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  rootEl.setAttribute('data-mounted', '1');
  createRoot(rootEl).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>
  );
}
