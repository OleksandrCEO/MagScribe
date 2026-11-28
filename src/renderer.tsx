import { createRoot } from 'react-dom/client';
import App from '@/App';
import { mirrorSettings } from '@/storage';
import './index.css';

// The command line runs the same bundle in a hidden window; it needs the piece loop, not the interface.
if (location.hash === '#cli') {
  void import('@/headless');
} else {
  mirrorSettings(); // settings saved before the command line read settings.json reach it without waiting for a change
  const container = document.getElementById('root');
  if (!container) throw new Error('Root element #root not found in index.html');
  createRoot(container).render(<App />);
}
