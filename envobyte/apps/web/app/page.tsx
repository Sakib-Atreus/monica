'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { getToken, login, setToken, uploadImport } from '../lib/api-client';

interface PanelProps {
  onError: (message: string | null) => void;
}

/**
 * Sign-in panel.
 *
 * Deliberately a separate component from UploadPanel rather than two branches
 * of one JSX ternary. Both panels render a <form> whose first child is an
 * <input>, so React would reconcile them as the same element and patch it in
 * place — turning a controlled text input into an uncontrolled file input and
 * warning about it. Distinct component types make React unmount and remount.
 */
function LoginPanel({
  onError,
  onAuthenticated,
}: PanelProps & { onAuthenticated: () => void }) {
  const [email, setEmail] = useState('demo@envobyte.test');
  const [password, setPassword] = useState('password');
  const [busy, setBusy] = useState(false);

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    onError(null);
    setBusy(true);

    try {
      const { access_token } = await login(email, password);
      setToken(access_token);
      onAuthenticated();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={handleLogin}>
      <label htmlFor="email">Email</label>
      <input
        id="email"
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        required
      />

      <label htmlFor="password">Password</label>
      <input
        id="password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        required
      />

      <button type="submit" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

/** Upload panel: picks a file, starts the import, then hands off to progress. */
function UploadPanel({ onError }: PanelProps) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleUpload(event: React.SyntheticEvent, force = false) {
    event.preventDefault();

    if (!file) {
      return;
    }

    onError(null);
    setBusy(true);

    try {
      const created = await uploadImport(file, force);
      // The response arrives before a single row has been parsed; the progress
      // page picks it up from there.
      router.push(`/imports/${created.id}`);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={handleUpload}>
      <label htmlFor="file">CSV file</label>
      <input
        id="file"
        type="file"
        accept=".csv,text/csv"
        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
      />

      <div className="row">
        <button type="submit" disabled={busy || !file}>
          {busy ? 'Uploading…' : 'Start import'}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy || !file}
          onClick={(event) => handleUpload(event, true)}
        >
          Import anyway (skip duplicate check)
        </button>
      </div>

      <p className="subtitle" style={{ margin: '16px 0 0' }}>
        Supported columns: first_name, last_name, middle_name, nickname, email,
        phone, job_position, gender, birthdate.
      </p>
    </form>
  );
}

export default function HomePage() {
  const [authenticated, setAuthenticated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // localStorage is not available during the server render, so the token is
  // read after mount. Starting from `false` keeps the first client render
  // identical to the server's and avoids a hydration mismatch.
  useEffect(() => {
    setAuthenticated(Boolean(getToken()));
  }, []);

  return (
    <>
      <h1>Contact import</h1>
      <p className="subtitle">
        Upload a CSV. Processing happens in the background — the request returns
        immediately and progress is tracked on the import record.
      </p>

      {authenticated ? (
        <UploadPanel onError={setError} />
      ) : (
        <LoginPanel
          onError={setError}
          onAuthenticated={() => setAuthenticated(true)}
        />
      )}

      {error ? <p className="error-text">{error}</p> : null}
    </>
  );
}
