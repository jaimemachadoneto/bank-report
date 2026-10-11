import { useState, type FormEvent } from 'react';
import { useI18n } from '../lib/i18n/index.js';
import { Button, Notice, Spinner } from './primitives.js';

export function LoginScreen({
  onSubmit,
  busy,
  failed,
}: {
  onSubmit: (password: string) => void;
  busy: boolean;
  failed: boolean;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password.length > 0 && !busy) onSubmit(password);
  };

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-xs">
        <h1 className="text-lg font-semibold tracking-tight">{t.app.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t.login.subtitle}</p>

        <label htmlFor="password" className="sr-only">
          {t.login.password}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t.login.password}
          className="mt-5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
        />

        <Button
          type="submit"
          variant="primary"
          className="mt-3 w-full"
          disabled={busy || password.length === 0}
        >
          {busy && <Spinner />}
          {busy ? t.login.signingIn : t.login.signIn}
        </Button>

        {failed && (
          <div className="mt-3">
            <Notice tone="danger">{t.login.failed}</Notice>
          </div>
        )}
      </form>
    </div>
  );
}
