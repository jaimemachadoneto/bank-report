import { createContext, useContext } from 'react';
import { en, type Messages } from './en.js';
import { es } from './es.js';
import { pt } from './pt.js';

export type LanguageCode = 'en' | 'es' | 'pt';

export const LANGUAGES: Record<LanguageCode, Messages> = { en, es, pt };
export const LANGUAGE_ORDER: readonly LanguageCode[] = ['en', 'es', 'pt'];

const STORAGE_KEY = 'bank-report:lang';

/** A stored choice wins; otherwise follow the browser, then fall back to English. */
export function detectLanguage(): LanguageCode {
  if (typeof window === 'undefined') return 'en';

  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored && isLanguageCode(stored)) return stored;

  for (const tag of window.navigator.languages ?? [window.navigator.language]) {
    const base = tag?.split('-')[0]?.toLowerCase();
    if (base && isLanguageCode(base)) return base;
  }
  return 'en';
}

export function storeLanguage(code: LanguageCode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Private mode or blocked storage: the choice simply does not persist.
  }
}

function isLanguageCode(value: string): value is LanguageCode {
  return value === 'en' || value === 'es' || value === 'pt';
}

export interface I18nValue {
  readonly code: LanguageCode;
  readonly t: Messages;
  readonly setLanguage: (code: LanguageCode) => void;
}

export const I18nContext = createContext<I18nValue | null>(null);

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}

export type { Messages };
