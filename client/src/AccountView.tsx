import { useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { validatePassword, validateUsername } from '@skate/shared';
import type { ImportResult } from './saved/store';
import { useOnline } from './online';
import { useAccount, useSignIn, useSignOut } from './saved/useSaved';
import { closeOnEscape } from './closeOnEscape';

type Mode = 'login' | 'register';
type Field = 'username' | 'password';

interface AccountViewProps {
  onClose: () => void;
}

export function AccountView({ onClose }: AccountViewProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { user } = useAccount();
  const signOut = useSignOut();
  const online = useOnline();
  const [message, setMessage] = useState('');

  // undefined while we're still asking the server who is signed in.
  const signedIn = user === undefined ? undefined : user !== null;
  const lastSignedIn = useRef(signedIn);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    // Move focus to the new content after signing in or out, but not when the first answer
    // arrives: on a slow connection that would pull focus away from someone already typing.
    const previous = lastSignedIn.current;
    if (signedIn === undefined) return;
    lastSignedIn.current = signedIn;
    if (previous !== undefined && previous !== signedIn) heading.current?.focus();
  }, [signedIn]);

  return (
    <div className="account" onKeyDown={closeOnEscape(onClose)}>
      <button type="button" className="details__back" onClick={onClose}>
        <span aria-hidden="true">← </span>Back to spots
      </button>
      <h2 id="account-heading" ref={heading} tabIndex={-1}>
        {user ? 'Your account' : 'Sign in'}
      </h2>
      <p role="status">{message}</p>
      {user ? (
        <>
          <p>
            Signed in as <strong>{user.username}</strong>. Your saved spots are kept in your
            account.
          </p>
          <button
            type="button"
            onClick={() => {
              if (signOut.isPending) return;
              if (!online) {
                setMessage('Signing out needs a connection.');
                return;
              }
              signOut.mutate(undefined, {
                onSuccess: () => setMessage('Signed out. Spots you save now stay on this device.'),
              });
            }}
            aria-disabled={signOut.isPending}
          >
            Sign out
          </button>
          {signOut.isError && <p role="alert">Couldn&apos;t sign out. Try again.</p>}
        </>
      ) : (
        <SignInForm onSignedIn={(result) => setMessage(signedInMessage(result))} />
      )}
    </div>
  );
}

function SignInForm({ onSignedIn }: { onSignedIn: (imported: ImportResult) => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  // The field the error is about: it gets focus, and the error as its description.
  const [errorField, setErrorField] = useState<Field | null>(null);
  // Only for rule failures; a rejected sign-in doesn't say which field was wrong.
  const [invalid, setInvalid] = useState(false);
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const signIn = useSignIn();
  const online = useOnline();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (signIn.isPending) return;
    // Cleared first, so the same error twice in a row is announced again.
    flushSync(() => setError(''));
    // Sign-in checks the password against the account; only new accounts need the rules.
    // Signing in only needs both fields filled; an empty one would otherwise come back from the
    // server as "Wrong username or password", which points at the wrong problem.
    const usernameError =
      mode === 'register'
        ? validateUsername(username)
        : username.trim() === ''
          ? 'Enter your username.'
          : null;
    const passwordError =
      mode === 'register'
        ? validatePassword(password)
        : password === ''
          ? 'Enter your password.'
          : null;
    const problem = usernameError ?? passwordError;
    if (!problem && !online) {
      showError(
        `${mode === 'register' ? 'Creating an account' : 'Signing in'} needs a connection. Saved spots still work on this device.`,
        'username',
        false,
      );
      return;
    }
    if (problem) {
      showError(problem, usernameError ? 'username' : 'password', true);
      return;
    }
    try {
      // mutateAsync, not mutate with callbacks: this form unmounts as soon as the user is signed
      // in, and TanStack Query skips per-call callbacks of an unmounted component.
      const { imported } = await signIn.mutateAsync({ mode, credentials: { username, password } });
      onSignedIn(imported);
    } catch (failure) {
      showError(
        failure instanceof Error ? failure.message : 'Couldn’t sign in.',
        'username',
        false,
      );
    }
  }

  function showError(message: string, field: Field, isInvalid: boolean) {
    setError(message);
    setErrorField(field);
    setInvalid(isInvalid);
    (field === 'username' ? usernameInput : passwordInput).current?.focus();
  }

  /** The hint (when registering) plus the error, if it's about this field. */
  function describedBy(field: Field): string | undefined {
    const ids = [
      isRegister ? `account-${field}-hint` : '',
      error && errorField === field ? 'account-error' : '',
    ].filter(Boolean);
    return ids.length ? ids.join(' ') : undefined;
  }

  const isRegister = mode === 'register';
  return (
    <form className="account__form" onSubmit={(event) => void handleSubmit(event)} noValidate>
      <p>
        Sign in to keep your saved spots across devices. Spots saved on this device move into your
        account.
      </p>
      <label htmlFor="account-username">Username</label>
      <input
        id="account-username"
        ref={usernameInput}
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        aria-describedby={describedBy('username')}
        aria-invalid={(invalid && errorField === 'username') || undefined}
      />
      {isRegister && (
        <p id="account-username-hint" className="field-hint">
          3 to 30 letters, numbers, hyphens or underscores.
        </p>
      )}
      <label htmlFor="account-password">Password</label>
      <input
        id="account-password"
        ref={passwordInput}
        name="password"
        type="password"
        autoComplete={isRegister ? 'new-password' : 'current-password'}
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        aria-describedby={describedBy('password')}
        aria-invalid={(invalid && errorField === 'password') || undefined}
      />
      {isRegister && (
        <p id="account-password-hint" className="field-hint">
          At least 8 characters.
        </p>
      )}
      {/* Always mounted, so the error is announced when it appears. */}
      <p id="account-error" role="alert" className="form-error">
        {error}
      </p>
      {/* aria-disabled, not disabled: disabling the focused button would drop keyboard focus. */}
      <button type="submit" className="button-primary" aria-disabled={signIn.isPending}>
        {signIn.isPending
          ? isRegister
            ? 'Creating account…'
            : 'Signing in…'
          : isRegister
            ? 'Create account'
            : 'Sign in'}
      </button>
      <p>
        {isRegister ? 'Already have an account?' : 'New here?'}{' '}
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setMode(isRegister ? 'login' : 'register');
            setError('');
          }}
        >
          {isRegister ? 'Sign in instead' : 'Create an account'}
        </button>
      </p>
    </form>
  );
}

export function signedInMessage({ moved, failed, deviceUnreadable }: ImportResult): string {
  const parts = ['Signed in.'];
  if (deviceUnreadable) {
    parts.push(
      "Couldn't read the spots saved on this device; they'll be moved next time you sign in.",
    );
  }
  if (moved > 0) {
    parts.push(`Moved ${moved} saved ${moved === 1 ? 'spot' : 'spots'} from this device.`);
  }
  if (failed > 0) {
    parts.push(
      `${failed} ${failed === 1 ? 'spot' : 'spots'} couldn't be moved yet and will be tried again next time you sign in.`,
    );
  }
  return parts.join(' ');
}
