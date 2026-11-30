import { NavLink } from 'react-router-dom'
import { Activity, AtSign, CalendarDays, ListChecks, Settings, Timer, X } from 'lucide-react'

const links = [
  { to: '/', label: 'Mi actividad', icon: Activity, end: true },
  { to: '/menciones', label: 'Menciones', icon: AtSign, badge: true },
  { to: '/pendientes', label: 'Pendientes', icon: ListChecks },
]

export default function Sidebar({ open, onClose, mentionsUnread = 0 }) {
  return (
    <>
      {open && <button aria-label="Cerrar menú" onClick={onClose} className="fixed inset-0 z-30 bg-slate-950/30 lg:hidden" />}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white px-5 py-6 transition-transform lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="mb-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-600/20"><Timer size={21} /></div>
            <div><div className="text-lg font-bold tracking-tight text-slate-900">Bita</div><div className="text-xs text-slate-400">Personal workspace</div></div>
          </div>
          <button onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 lg:hidden"><X size={18}/></button>
        </div>
        <div className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Workspace</div>
        <nav className="space-y-1">
          {links.map(({ to, label, icon: Icon, end, badge }) => (
            <NavLink key={to} to={to} end={end} onClick={onClose} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'}`}>
              <Icon size={18}/>{label}
              {badge && mentionsUnread > 0 && (
                <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white">
                  {mentionsUnread > 9 ? '9+' : mentionsUnread}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="mb-3 mt-9 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Preferencias</div>
        <NavLink to="/configuracion" onClick={onClose} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${isActive ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50'}`}>
          <Settings size={18}/>Configuración
        </NavLink>
        <div className="mt-auto rounded-2xl bg-slate-50 p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700"><CalendarDays size={16} className="text-blue-600"/> Tu espacio personal</div>
          <p className="text-xs leading-5 text-slate-500">Organiza tu tiempo y entiende mejor en qué trabajas cada día.</p>
        </div>
        <div className="mt-4 text-center text-[11px] text-slate-400">Bita · v0.1.0</div>
      </aside>
    </>
  )
}
