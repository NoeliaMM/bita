import { Navigate, Route, Routes } from 'react-router-dom'
import AppLayout from './components/AppLayout'
import Activity from './pages/Activity'
import Mentions from './pages/Mentions'
import Anotaciones from './pages/Anotaciones'
import Pendientes from './pages/Pendientes'
import Settings from './pages/Settings'
import { MentionsProvider } from './lib/MentionsProvider'

export default function App() {
  return (
    <MentionsProvider>
      <Routes>
        <Route element={<AppLayout/>}>
          <Route index element={<Activity/>}/>
          <Route path="/radar" element={<Mentions/>}/>
          <Route path="/menciones" element={<Navigate to="/radar" replace/>}/>
          <Route path="/anotaciones" element={<Anotaciones/>}/>
          <Route path="/pendientes" element={<Pendientes/>}/>
          <Route path="/configuracion" element={<Settings/>}/>
          <Route path="*" element={<Navigate to="/" replace/>}/>
        </Route>
      </Routes>
    </MentionsProvider>
  )
}
