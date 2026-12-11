'use client'

import Link from 'next/link'
import AppHeader from '@/components/AppHeader'
import { Logo } from '@/components/Logo'
import { ThemeToggle } from '@/components/ThemeToggle'
import { useAuth } from '@/lib/auth-context'

interface PublicAwareHeaderProps {
  title?: string
  showNav?: boolean
}

/**
 * Signed-out public chrome for marketing/support surfaces.
 * Swaps to AppHeader only after auth resolves and the session is real so the
 * authenticated shell (sidebar, account links, profile search) never flashes
 * for visitors (Muse dual-agent sweep v2.3.143 item A2 / v2.3.144 family).
 */
export default function PublicAwareHeader({ title, showNav }: PublicAwareHeaderProps) {
  const { isAuthenticated, isLoading } = useAuth()

  if (!isLoading && isAuthenticated) {
    return <AppHeader title={title} showNav={showNav} />
  }

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-800 bg-black/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4">
        <Link href="/" aria-label="Go home">
          <Logo className="text-2xl" />
        </Link>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Link
            href="/login"
            className="text-sm font-medium text-zinc-300 transition-colors hover:text-white"
          >
            Log in
          </Link>
          <Link
            href="/register"
            className="rounded-full bg-gradient-to-r from-pink-500 to-purple-500 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-105"
          >
            Sign up
          </Link>
        </div>
      </div>
    </header>
  )
}
