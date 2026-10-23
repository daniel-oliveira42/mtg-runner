import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ConfirmationProvider } from './ui/Confirmation';
import { reloadForNewBuild, sessionStore } from './game/staleBuild';
import './styles.css';

// a lazy chunk (the 3D die) from the build this tab loaded, gone after a Pages deploy
window.addEventListener('vite:preloadError', (event) => {
  if (reloadForNewBuild(sessionStore(), Date.now(), () => window.location.reload())) event.preventDefault();
});

const root = document.getElementById('root');
if (!root) throw new Error('#root missing from index.html');
createRoot(root).render(
  <StrictMode>
    <ConfirmationProvider><App /></ConfirmationProvider>
  </StrictMode>,
);
