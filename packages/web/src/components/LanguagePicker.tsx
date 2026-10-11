import { LANGUAGE_ORDER, LANGUAGES, useI18n } from '../lib/i18n/index.js';

export function LanguagePicker() {
  const { code, t, setLanguage } = useI18n();

  return (
    <label className="flex items-center">
      <span className="sr-only">{t.app.language}</span>
      <select
        value={code}
        onChange={(e) => setLanguage(e.target.value as typeof code)}
        className="h-8 cursor-pointer rounded-md border border-transparent bg-transparent pl-1.5 pr-1 text-sm text-muted-foreground transition-colors hover:border-input hover:text-foreground"
      >
        {LANGUAGE_ORDER.map((c) => (
          <option key={c} value={c}>
            {LANGUAGES[c].languageName}
          </option>
        ))}
      </select>
    </label>
  );
}
