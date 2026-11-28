import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import 'leaflet/dist/leaflet.css';
import App from './App.tsx';
import { FirebaseErrorBoundary } from './components/FirebaseErrorBoundary.tsx';
import { MusicPlayerWorkspace } from './components/MusicPlayerWorkspace.tsx';
import { MusicPlayerProvider } from './context/MusicPlayerContext.tsx';
import { FirebaseProvider } from './firebase/FirebaseProvider.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FirebaseErrorBoundary>
      <FirebaseProvider>
        <MusicPlayerProvider>
          <App />
          <MusicPlayerWorkspace />
        </MusicPlayerProvider>
      </FirebaseProvider>
    </FirebaseErrorBoundary>
  </StrictMode>
);
