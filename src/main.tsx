import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

// Global safety nets to keep the UI responsive on restricted WebViews / old Android browsers
window.addEventListener('error', (event) => {
  if (event.message?.includes('ResizeObserver')) {
    event.preventDefault();
  }
});

window.addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
});

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
