import React, { useState } from 'react';
import { X, Bookmark } from 'lucide-react';
import { Account, loginAccount, registerAccount } from '../account';

interface AuthModalProps {
  onClose: () => void;
  onSignedIn: (account: Account) => void;
}

// ফ্রি account — পছন্দের কন্টেন্ট সেভ করে রাখার জন্য।
export function AuthModal({ onClose, onSignedIn }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const account =
        mode === 'register'
          ? await registerAccount(name.trim(), email.trim(), password)
          : await loginAccount(email.trim(), password);
      onSignedIn(account);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'কিছু একটা ভুল হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F5132]/40';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm bg-[#FAF9F6] rounded-2xl shadow-xl p-6 relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="বন্ধ করুন"
          className="absolute top-3 right-3 p-1 text-stone-500 hover:text-stone-800"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-[#0F5132]">
          <Bookmark className="w-5 h-5" />
          <h2 className="text-lg font-bold">{mode === 'register' ? 'ফ্রি account খুলুন' : 'লগিন করুন'}</h2>
        </div>
        <p className="mt-1 text-sm text-stone-600">
          সম্পূর্ণ ফ্রি। পছন্দের কন্টেন্ট সেভ করে রাখুন, যেকোনো ডিভাইস থেকে দেখুন।
        </p>
        <form onSubmit={submit} className="mt-4 space-y-3">
          {mode === 'register' && (
            <input
              className={inputClass}
              placeholder="আপনার নাম"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoComplete="name"
            />
          )}
          <input
            className={inputClass}
            type="email"
            placeholder="ইমেইল"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
          <input
            className={inputClass}
            type="password"
            placeholder="পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          />
          {error && <p className="text-sm text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F5132] rounded-lg hover:bg-[#0b3e26] disabled:opacity-60 transition-colors"
          >
            {busy ? 'অপেক্ষা করুন…' : mode === 'register' ? 'Account খুলুন' : 'লগিন করুন'}
          </button>
        </form>
        <p className="mt-4 text-sm text-stone-600 text-center">
          {mode === 'login' ? (
            <>
              Account নেই?{' '}
              <button type="button" className="text-[#0F5132] font-semibold" onClick={() => setMode('register')}>
                ফ্রি account খুলুন
              </button>
            </>
          ) : (
            <>
              আগেই account আছে?{' '}
              <button type="button" className="text-[#0F5132] font-semibold" onClick={() => setMode('login')}>
                লগিন করুন
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
