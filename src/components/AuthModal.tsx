import { useEffect, useState, type FormEvent, type MouseEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { Lock, X } from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  signInWithSocialProvider,
  auth,
  type SocialAuthProviderId,
} from '../lib/firebase.ts';
import { BrandMark } from './BrandMark.tsx';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'signup' | 'signin';
  subtitle?: string | null;
  queuedPrompt?: string | null;
  onClose: () => void;
  onSuccess?: () => void;
}

const PROVIDER_LABELS: Record<SocialAuthProviderId | 'email', string> = {
  google: 'Google',
  github: 'GitHub',
  apple: 'Apple',
  twitter: 'X (Twitter)',
  email: 'Email/Password',
};

function mapAuthError(err: unknown, provider: SocialAuthProviderId | 'email'): string {
  const code = (err as { code?: string })?.code || '';
  const label = PROVIDER_LABELS[provider];
  const projectId = firebaseConfig.projectId || 'your Firebase project';
  const currentHost =
    typeof window !== 'undefined' && window.location.hostname
      ? window.location.hostname
      : 'this domain';

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in window was closed before finishing. Please try again.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.';
    case 'auth/operation-not-allowed':
      return `${label} sign-in is not enabled yet. In Firebase Console (${projectId}) → Authentication → Sign-in method, turn on ${label}. Only Google sign-in is enabled automatically.`;
    case 'auth/unauthorized-domain':
      return `Add “${currentHost}” to Firebase Console (${projectId}) → Authentication → Settings → Authorized domains to allow login on this URL.`;
    case 'auth/network-request-failed':
      return 'Could not reach the sign-in service. Check your connection and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in provider. Sign in with your original method.';
    case 'auth/email-already-in-use':
      return 'An account already exists for that email. Try logging in instead.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    default:
      return err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
  }
}

export function AuthModal({
  open,
  initialMode = 'signup',
  subtitle,
  queuedPrompt,
  onClose,
  onSuccess,
}: AuthModalProps) {
  const [mode, setMode] = useState<'signup' | 'signin'>(initialMode);
  const [step, setStep] = useState<'email' | 'password'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setStep('email');
      setPassword('');
      setError(null);
      setNotice(null);
    }
  }, [open, initialMode]);

  if (!open) return null;

  function resetAndClose() {
    setStep('email');
    setPassword('');
    setError(null);
    setNotice(null);
    onClose();
  }

  async function runSocial(provider: SocialAuthProviderId, e?: MouseEvent<HTMLButtonElement>) {
    e?.preventDefault();
    e?.stopPropagation();
    if (busy !== null) return;
    setError(null);
    setNotice(null);
    setBusy(provider);
    try {
      await signInWithSocialProvider(provider);
      onSuccess?.();
      resetAndClose();
    } catch (err) {
      setError(mapAuthError(err, provider));
    } finally {
      setBusy(null);
    }
  }

  async function handleEmailSubmit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (notice) {
      resetAndClose();
      return;
    }
    setError(null);
    setNotice(null);

    if (step === 'email') {
      if (!email.trim().includes('@')) {
        setError('Please enter a valid email address.');
        return;
      }
      setStep('password');
      return;
    }

    setBusy('email');
    try {
      if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await sendEmailVerification(cred.user).catch(() => undefined);
        setNotice(
          'Account created. Check your email for the verification link to unlock cloud saves.'
        );
        onSuccess?.();
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        onSuccess?.();
        resetAndClose();
      }
    } catch (err) {
      setError(mapAuthError(err, 'email'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-white dark:bg-black sm:bg-black/50 sm:backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="relative w-full h-full sm:h-auto sm:max-w-[440px] sm:rounded-[10px] bg-white dark:bg-[#0A0A0A] sm:border sm:border-neutral-200 sm:dark:border-neutral-800 px-6 py-8 sm:p-9 flex flex-col justify-center overflow-y-auto text-black dark:text-white">
        <button
          type="button"
          onClick={resetAndClose}
          aria-label="Close"
          className="absolute right-5 top-5 w-9 h-9 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="mb-7">
          <BrandMark className="w-10 h-10 mb-5" />
          <h2
            id="auth-modal-title"
            className="font-display text-[28px] font-bold tracking-tight leading-tight"
          >
            {mode === 'signup' ? 'Create your account' : 'Log in to web2js'}
          </h2>
          {subtitle && (
            <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
              {subtitle}
            </p>
          )}
          {queuedPrompt && (
            <div className="mt-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 px-3.5 py-2.5 text-xs text-neutral-700 dark:text-neutral-300 line-clamp-2">
              “{queuedPrompt}”
            </div>
          )}
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={(e) => void runSocial('google', e)}
            disabled={busy !== null}
            className="w-full h-11 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0D0D0D] hover:bg-neutral-100 dark:hover:bg-neutral-900 px-5 flex items-center justify-center relative text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            <svg className="w-4 h-4 absolute left-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="currentColor"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="currentColor"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
              />
              <path
                fill="currentColor"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>{busy === 'google' ? 'Connecting...' : 'Continue with Google'}</span>
          </button>

          <button
            type="button"
            onClick={(e) => void runSocial('github', e)}
            disabled={busy !== null}
            className="w-full h-11 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0D0D0D] hover:bg-neutral-100 dark:hover:bg-neutral-900 px-5 flex items-center justify-center relative text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            <svg className="w-4 h-4 absolute left-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55v-2.16c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.19 1.84 1.19 3.1 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
            </svg>
            <span>{busy === 'github' ? 'Connecting...' : 'Continue with GitHub'}</span>
          </button>

          <button
            type="button"
            onClick={(e) => void runSocial('apple', e)}
            disabled={busy !== null}
            className="w-full h-11 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0D0D0D] hover:bg-neutral-100 dark:hover:bg-neutral-900 px-5 flex items-center justify-center relative text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            <svg className="w-4 h-4 absolute left-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09ZM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25Z" />
            </svg>
            <span>{busy === 'apple' ? 'Connecting...' : 'Continue with Apple'}</span>
          </button>

          <button
            type="button"
            onClick={(e) => void runSocial('twitter', e)}
            disabled={busy !== null}
            className="w-full h-11 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0D0D0D] hover:bg-neutral-100 dark:hover:bg-neutral-900 px-5 flex items-center justify-center relative text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            <svg className="w-4 h-4 absolute left-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
            <span>{busy === 'twitter' ? 'Connecting...' : 'Continue with X'}</span>
          </button>
        </div>

        <div className="my-5 flex items-center gap-3 text-[11px] font-medium text-neutral-500">
          <div className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
          <span>OR</span>
          <div className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
        </div>

        <form onSubmit={handleEmailSubmit} className="space-y-3">
          <div className="block text-xs font-semibold">
            <div className="flex items-center justify-between">
              <label htmlFor="auth-email-input">Email</label>
              {step === 'password' && !notice && (
                <button
                  type="button"
                  onClick={() => {
                    setStep('email');
                    setPassword('');
                    setError(null);
                  }}
                  className="text-[11px] font-medium text-neutral-500 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer"
                >
                  Change
                </button>
              )}
            </div>
            <input
              id="auth-email-input"
              type="email"
              required
              readOnly={Boolean(notice)}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="mt-1.5 w-full h-11 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black px-3.5 text-sm font-normal placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-white read-only:opacity-70"
            />
          </div>

          {step === 'password' && !notice && (
            <label className="block text-xs font-semibold">
              Password
              <input
                type="password"
                required
                minLength={6}
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="mt-1.5 w-full h-11 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black px-3.5 text-sm font-normal placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-white"
              />
            </label>
          )}

          {error && (
            <p className="text-xs text-black dark:text-white border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900 rounded-[10px] px-3 py-2 leading-relaxed">
              {error}
            </p>
          )}
          {notice && (
            <p className="text-xs text-neutral-700 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700 rounded-[10px] px-3 py-2 leading-relaxed">
              {notice}
            </p>
          )}

          {notice ? (
            <button
              type="button"
              onClick={resetAndClose}
              className="primary-btn w-full h-11 text-sm font-semibold cursor-pointer"
            >
              Continue to web2js
            </button>
          ) : (
            <button
              type="submit"
              disabled={busy !== null}
              className="primary-btn w-full h-11 text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {busy === 'email'
                ? 'Please wait...'
                : step === 'email'
                ? 'Continue'
                : mode === 'signup'
                ? 'Create account'
                : 'Log in'}
            </button>
          )}
        </form>

        <div className="mt-6 text-center text-sm text-neutral-500">
          {mode === 'signup' ? 'Already have an account?' : 'New to web2js?'}{' '}
          <button
            type="button"
            onClick={() => {
              setMode(mode === 'signup' ? 'signin' : 'signup');
              setStep('email');
              setError(null);
              setNotice(null);
            }}
            className="font-semibold text-black dark:text-white underline underline-offset-4 cursor-pointer"
          >
            {mode === 'signup' ? 'Log in' : 'Create account'}
          </button>
        </div>

        <div className="mt-6 pt-5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-center gap-2 text-xs text-neutral-500">
          <Lock className="w-3.5 h-3.5" />
          <span>Secured by web2js account authentication</span>
        </div>
      </div>
    </div>
  );
}
