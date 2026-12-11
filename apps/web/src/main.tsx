import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import './styles/globals.css';
import i18n from './i18n';
import { App } from './app/App';
import { applyDocumentPreferences, applyUrlOverrides, useUiStore } from './stores/ui.store';
import { installLocalizedValidation } from './lib/native-validation';

// The inline script in index.html already set dir/lang/theme; re-apply from the store so a
// returning visitor with a different stored locale lands on the right direction.
applyUrlOverrides();
const { theme, locale } = useUiStore.getState();
applyDocumentPreferences(theme, locale);
// Set the language before the first render so nothing paints in the other locale.
void i18n.changeLanguage(locale);
installLocalizedValidation();

const container = document.getElementById('root');
if (!container) throw new Error('Root container #root is missing from index.html');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
);
