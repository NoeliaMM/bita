import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { AtSign, Bell, Menu, X } from 'lucide-react'
import Sidebar from './Sidebar'
import { useMentionsContext } from '../lib/MentionsProvider'

const TITLES = {
  '/': 'Mi actividad',
  '/menciones': 'Menciones',
  '/configuracion': 'Configuración',
}

export default function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [toast, setToast] = useState(null)
  const { pathname } = useLocation()
  const { unread, fresh } = useMentionsContext()

  useEffect(() => {
    if (fresh.length === 0) return undefined
    setToast({ count: fresh.length, first: fresh[0] })
    const timer = setTimeout(() => setToast(null), 12000)
    return () => clearTimeout(timer)
  }, [fresh])

  return (
    <div className="min-h-screen bg-[#f7f8fc]">
      <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} mentionsUnread={unread} />
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between border-b border-slate-200/80 bg-white/90 px-5 backdrop-blur md:px-8">
          <div className="flex items-center gap-3">
            <button onClick={() => setMenuOpen(true)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden"><Menu size={20}/></button>
            <div className="text-sm text-slate-400">Bita <span className="mx-2">/</span><span className="font-medium text-slate-700">{TITLES[pathname] ?? 'Mi actividad'}</span></div>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/menciones"
              className="relative rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-50"
              aria-label={unread > 0 ? `${unread} menciones sin leer` : 'Menciones'}
              title={unread > 0 ? `${unread} menciones sin leer` : 'Menciones'}
            >
              <Bell size={17} />
              {unread > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </Link>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">YO</div>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] p-5 md:p-8"><Outlet /></main>
      </div>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 w-[min(360px,calc(100vw-2.5rem))] rounded-2xl border border-blue-200 bg-white p-4 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-blue-50 p-2 text-blue-600"><AtSign size={16} /></div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-800">
                {toast.count === 1 ? 'Mención nueva' : `${toast.count} menciones nuevas`}
              </p>
              <p className="mt-1 truncate text-xs text-slate-500">
                {toast.first.issueKey}{toast.first.author ? ` · ${toast.first.author}` : ''}
              </p>
              <div className="mt-3 flex gap-2">
                <Link
                  to="/menciones"
                  onClick={() => setToast(null)}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Ver
                </Link>
                <button onClick={() => setToast(null)} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100">
                  Descartar
                </button>
              </div>
            </div>
            <button onClick={() => setToast(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="Cerrar aviso"><X size={14} /></button>
          </div>
        </div>
      )}
    </div>
  )
}
