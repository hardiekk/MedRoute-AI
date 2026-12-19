import PatientPortal from './pages/PatientPortal.jsx'
import HospitalDashboard from './pages/HospitalDashboard.jsx'

// Two views, no router needed: "/" is the patient dashboard, "/staff" is the hospital dashboard.
export default function App() {
  return window.location.pathname.startsWith('/staff') ? <HospitalDashboard /> : <PatientPortal />
}
