import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  detectLanguage,
  I18nContext,
  LANGUAGES,
  storeLanguage,
  type LanguageCode,
} from './index.js';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [code, setCode] = useState<LanguageCode>(() => detectLanguage());

  // Keep the document language in sync, so screen readers and the browser's own
  // hyphenation use the right locale.
  useEffect(() => {
    document.documentElement.lang = code;
  }, [code]);

  const setLanguage = useCallback((next: LanguageCode) => {
    setCode(next);
    storeLanguage(next);
  }, []);

  const value = useMemo(() => ({ code, t: LANGUAGES[code], setLanguage }), [code, setLanguage]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
