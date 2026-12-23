import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// the editor never runs inside another site's frame, so no one can trick a click on it
if (window.top !== window.self) {
  document.body.textContent = 'The Pustak editor opens only in its own window.';
  throw new Error('framed');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
