import { MusicIcon } from 'lucide-react'
import { AuthGate } from './modules/auth/AuthGate'
import Dashboard from './components/Dashboard'

export default function App() {
  return (
    <AuthGate>
      {({ user, onLogout }) => <Dashboard user={user} onLogout={onLogout} />}
    </AuthGate>
  )
}
