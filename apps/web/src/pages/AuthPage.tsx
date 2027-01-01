import React, { useState } from 'react';
import { Bot, BrandLockup, GitPullRequest, ShieldCheck, Users } from '../components/icons';
import { useApp } from '../state';
import { Button, Field, Input } from '../components/ui';

export function AuthPage() {
  const { needsSetup, login, setup } = useApp();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (needsSetup) {
      if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
      if (password !== confirm) { setError('Passwords do not match.'); return; }
    }
    setBusy(true);
    try {
      if (needsSetup) await setup(email.trim(), name.trim(), password);
      else await login(email.trim(), password);
    } catch (err: any) {
      setError(err?.message ?? 'Request failed');
    } finally { setBusy(false); }
  };

  return (
    <div className="auth-page">
      <div className="auth-hero">
        <div className="auth-brand">
          <BrandLockup height={30} tone="light" />
        </div>
        <h1>Ship with confidence,<br />not blind hope.</h1>
        <p className="auth-lede">
          One self-hostable AI engineering platform that reviews your code, tests your product like real users,
          probes your security posture and simulates your market ahead of launch day.
        </p>
        <ul className="auth-features">
          <li><span className="auth-ico"><GitPullRequest size={17} /></span><div><strong>Review</strong><span>Deterministic + AI code review with inline GitHub comments.</span></div></li>
          <li><span className="auth-ico"><Bot size={17} /></span><div><strong>Ghost Users</strong><span>Real browser runs through your own Chrome, with zero downloads.</span></div></li>
          <li><span className="auth-ico"><ShieldCheck size={17} /></span><div><strong>Security</strong><span>Authorization-first assessments with enforced scope and evidence.</span></div></li>
          <li><span className="auth-ico"><Users size={17} /></span><div><strong>Community</strong><span>Simulate 10–1,000 distinct people through a launch, in minutes.</span></div></li>
        </ul>
        <div className="auth-foot">Open source under Apache-2.0 · Bring your own model provider · Your data stays on your server.</div>
      </div>
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit}>
          <h2>{needsSetup ? 'Set up DryLaunch' : 'Welcome back'}</h2>
          <p className="auth-card-sub">
            {needsSetup ? 'Create the owner account for this server. You can invite more teammates with API tokens later.' : 'Sign in to your self-hosted DryLaunch instance.'}
          </p>
          {error ? <div className="banner banner-error">{error}</div> : null}
          <Field label="Email" required>
            <Input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" required autoFocus={typeof window === 'undefined' || window.innerWidth > 760} />
          </Field>
          {needsSetup ? (
            <>
              <Field label="Name" hint="Shown on approvals and audit entries.">
                <Input value={name} onChange={e => setName(e.target.value)} placeholder="Ada Lovelace" autoComplete="name" />
              </Field>
              <Field label="Password" required hint="At least 8 characters.">
                <Input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} required minLength={8} />
              </Field>
              <Field label="Confirm password" required>
                <Input type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} required />
              </Field>
            </>
          ) : (
            <Field label="Password" required>
              <Input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
            </Field>
          )}
          <Button type="submit" variant="primary" size="lg" loading={busy} className="btn-block">
            {needsSetup ? 'Create owner account' : 'Sign in'}
          </Button>
          <p className="auth-note">
            {needsSetup ? 'This is a fresh instance. The first account becomes the owner.' : 'Use the email and password of the account created on this server.'}
          </p>
        </form>
      </div>
    </div>
  );
}
