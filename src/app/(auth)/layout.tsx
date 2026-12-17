import Link from 'next/link';
import { GraduationCap } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import './auth.css';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell min-h-svh">
      <header className="border-b border-slate-200/80 bg-white/70 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link className="flex items-center gap-3 font-bold" href="/login">
            <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-tr from-indigo-600 via-blue-500 to-cyan-400 text-white shadow-md shadow-indigo-500/25">
              <GraduationCap size={20} aria-hidden />
            </span>
            ICT LMS
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto grid min-h-[calc(100svh-4rem)] max-w-6xl content-start px-5 py-4 sm:content-center sm:px-6 lg:px-8 lg:py-10">
        {children}
      </main>
    </div>
  );
}
