import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { ToastProvider } from './components/Toasts.js';
import { ApiError } from './lib/api.js';
import { I18nProvider } from './lib/i18n/I18nProvider.js';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './index.css';

/**
 * A session that expires mid-use should return you to the login screen rather
 * than leaving a shell that 401s on every action. Re-reading auth status is
 * enough: App gates on it, so the screen follows.
 */
function onUnauthorized(error: unknown): void {
  if (error instanceof ApiError && error.status === 401) {
    void queryClient.invalidateQueries({ queryKey: ['auth'] });
  }
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 5_000 } },
  queryCache: new QueryCache({ onError: onUnauthorized }),
  mutationCache: new MutationCache({ onError: onUnauthorized }),
});

/*
 * Paper is white. tokens.css follows the system colour scheme unless <html>
 * has the class `light`, so the page takes the light colours for the time of
 * a print and gives them back after.
 */
let forcedLight = false;
window.addEventListener('beforeprint', () => {
  forcedLight = !document.documentElement.classList.contains('light');
  if (forcedLight) document.documentElement.classList.add('light');
});
window.addEventListener('afterprint', () => {
  if (forcedLight) document.documentElement.classList.remove('light');
  forcedLight = false;
});

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <I18nProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </I18nProvider>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
