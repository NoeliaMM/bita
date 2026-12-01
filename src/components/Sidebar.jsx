import { NavLink } from 'react-router-dom'
import { Activity, CalendarDays, ListChecks, NotebookPen, Radar, Settings, Timer, X } from 'lucide-react'

const links = [
  { to: '/', label: 'Mi actividad', icon: Activity, end: true },
  { to: '/radar', label: 'Radar', icon: Radar, badge: true },
  { to: '/anotaciones', label: 'Anotaciones', icon: NotebookPen },
  { to: '/pendientes', label: 'Pendientes', icon: ListChecks },
]

/**
 * En escritorio se puede plegar a una barra de iconos. En movil siempre es un
 * cajon completo: ahi no hay ancho que ahorrar.
 */
export default function Sidebar({ open, onClose, mentionsUnread = 0, collapsed = false }) {
  const hideLabel = collapsed ? 'lg:hidden' : ''

  return (
    <>
      {open && <button aria-label="Cerrar menú" onClick={onClose} className="fixed inset-0 z-30 bg-slate-950/30 lg:hidden" />}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white px-5 py-6 transition-[transform,width,padding] duration-200 lg:translate-x-0 ${collapsed ? 'lg:w-[76px] lg:px-3' : 'lg:px-5'} ${open ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className={`mb-10 flex items-center justify-between ${collapsed ? 'lg:justify-center' : ''}`}>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-600/20"><Timer size={21} /></div>
            <div className={hideLabel}>
              <div className="text-lg font-bold tracking-tight text-slate-900">Bita</div>
              <div className="text-xs text-slate-400">Personal workspace</div>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 lg:hidden"><X size={18}/></button>
        </div>

        <div className={`mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 ${collapsed ? 'lg:hidden' : ''}`}>Workspace</div>
        <nav className="space-y-1">
          {links.map(({ to, label, icon: Icon, end, badge }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onClose}
              title={collapsed ? label : undefined}
              aria-label={label}
              className={({ isActive }) => `relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${isActive ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'}`}
            >
              <Icon size={18} className="shrink-0" />
              <span className={hideLabel}>{label}</span>
              {badge && mentionsUnread > 0 && (
                <>
                  <span className={`ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white ${hideLabel}`}>
                    {mentionsUnread > 9 ? '9+' : mentionsUnread}
                  </span>
                  {collapsed && (
                    <span className="absolute right-2 top-2 hidden h-2 w-2 rounded-full bg-red-500 lg:block" aria-hidden="true" />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className={`mb-3 mt-9 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 ${collapsed ? 'lg:hidden' : ''}`}>Preferencias</div>
        <NavLink
          to="/configuracion"
          onClick={onClose}
          title={collapsed ? 'Configuración' : undefined}
          aria-label="Configuración"
          className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${isActive ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50'}`}
        >
          <Settings size={18} className="shrink-0" />
          <span className={hideLabel}>Configuración</span>
        </NavLink>

        <div className={`mt-auto rounded-2xl bg-slate-50 p-4 ${collapsed ? 'lg:hidden' : ''}`}>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700"><CalendarDays size={16} className="text-blue-600"/> Tu espacio personal</div>
          <p className="text-xs leading-5 text-slate-500">Organiza tu tiempo y entiende mejor en qué trabajas cada día.</p>
        </div>
        <div className={`mt-4 text-center text-[11px] text-slate-400 ${collapsed ? 'lg:hidden' : ''}`}>Bita · v0.1.0</div>
      </aside>
    </>
  )
}
