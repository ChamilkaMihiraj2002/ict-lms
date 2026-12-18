'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, BookOpen, Eye, EyeOff, Globe2, GraduationCap, KeyRound, LoaderCircle, ShieldCheck } from 'lucide-react';
import { saveStoredUser } from '@/features/auth/lib/user-storage';

type Mode = 'student' | 'admin' | 'register';

export function AccountAccess({ mode }: { mode: Mode }) {
  const router = useRouter();
  const admin = mode === 'admin';
  const registering = mode === 'register';
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    setBusy(true);
    try {
      const response = await fetch(registering ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(registering ? fields : { ...fields, portal: admin ? 'ADMIN' : 'STUDENT' }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(response.status === 429 ? 'Too many attempts. Please try again in 15 minutes.' : data.error || 'Please check your details and try again.');
        setBusy(false);
        return;
      }
      saveStoredUser(data.user);
      router.replace(data.user.role === 'ADMIN' ? '/admin' : '/');
      router.refresh();
    } catch {
      setError('Unable to connect. Please try again.');
      setBusy(false);
    }
  }

  return (
    <div className="access">
      <section className="access-form-panel" aria-labelledby="access-title">
        {registering && <Link className="access-back" href="/login"><ArrowLeft size={16} aria-hidden /> Student sign in</Link>}
        <h1 id="access-title">{admin ? 'Administrator sign in' : registering ? 'Create your account' : 'Student sign in'}</h1>
        <p className="access-intro">{admin ? 'Sign in with your staff account and authenticator.' : registering ? 'Set up your student profile to join your classroom.' : 'Welcome back. Pick up where you left off.'}</p>
        {!registering && <nav aria-label="Choose sign-in portal" className="portal-links">
          <Link href="/login" aria-current={!admin ? 'page' : undefined}><BookOpen size={17} aria-hidden />Student</Link>
          <Link href="/login/admin" aria-current={admin ? 'page' : undefined}><ShieldCheck size={17} aria-hidden />Administrator</Link>
        </nav>}
        <form onSubmit={submit} className="access-form" aria-busy={busy}>
          {registering && <label>Full name<input placeholder="Your full name" name="name" autoComplete="name" maxLength={100} required /></label>}
          <label>Email address<input name="email" type="email" autoComplete="username" placeholder="you@example.com" maxLength={254} required /></label>
          <div>
            <label htmlFor="access-password">Password</label>
            <div className="access-password">
              <input id="access-password" placeholder={registering ? "Choose a password" : "Enter your password"} name="password" type={visible ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 12 : undefined} aria-describedby={registering ? 'password-help' : undefined} required />
              <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>
            {registering && <small id="password-help">Use at least 12 characters.</small>}
          </div>
          {registering && (
            <div className="access-pair">
              <label>Grade<select name="grade" defaultValue="10">{[6,7,8,9,10,11,12,13].map(grade => <option value={grade} key={grade}>Grade {grade}</option>)}</select></label>
              <label>Teaching medium<select name="medium" defaultValue="ENGLISH"><option value="ENGLISH">English</option><option value="SINHALA">සිංහල</option></select></label>
            </div>
          )}
          {admin && <div className="factor-field">
            <label htmlFor="auth-code"><KeyRound size={15} aria-hidden />Authenticator code</label>
            <input id="auth-code" name="totp" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} placeholder="000000" aria-describedby="code-help" required />
            <small id="code-help">Enter the six-digit code from your authenticator app.</small>
          </div>}
          {error && <p className="access-error" role="alert">{error}</p>}
          <button className="access-submit" type="submit" disabled={busy}>
            {busy ? (registering ? 'Creating account…' : 'Signing in…') : registering ? 'Create student account' : 'Sign in'}
            {busy ? <LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden /> : <ArrowRight size={18} aria-hidden />}
          </button>
        </form>
        {mode === 'student' && <p className="access-foot">New to ICT LMS? <Link href="/register">Create a student account</Link></p>}
      </section>
      <aside className="study-panel" aria-label={admin ? 'Teaching workspace' : 'Student workspace'}>
        <div className="study-detail">
          {admin ? <ShieldCheck size={29} aria-hidden /> : <BookOpen size={29} aria-hidden />}
          <h2>{admin ? 'Your teaching workspace' : 'Your ICT classroom'}</h2>
          <p>{admin ? 'Manage lessons, assignments and student progress.' : 'Lessons, quizzes and past papers for your grade.'}</p>
          <div className="study-caption">
            <span><GraduationCap size={16} aria-hidden />Grades 6–13</span>
            <span><Globe2 size={16} aria-hidden />English &amp; Sinhala</span>
          </div>
        </div>
      </aside>
    </div>
  );
}
