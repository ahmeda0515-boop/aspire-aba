import { createRoot } from 'react-dom/client';

import App from './App';
import { resolveGeneratedDeploymentRedirect } from './lib/appOrigin';

import './index.css';

const canonicalRedirect = resolveGeneratedDeploymentRedirect(window.location.href);

if (canonicalRedirect) {
  window.location.replace(canonicalRedirect);
} else {
  createRoot(document.getElementById('root')!).render(<App />);
}
