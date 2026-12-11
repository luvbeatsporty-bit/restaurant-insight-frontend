import { Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './components/layout/AppLayout'
import { useApp } from './state/AppContext'
import Overview from './pages/Overview'
import AspectAnalysis from './pages/AspectAnalysis'
import ReviewExplorer from './pages/ReviewExplorer'
import CustomerInsights from './pages/CustomerInsights'
import IssueAlerts from './pages/IssueAlerts'
import ActionTracking from './pages/ActionTracking'
import Reports from './pages/Reports'
import DataManagement from './pages/DataManagement'

function Toast() {
  const { toast } = useApp()
  if (!toast) return null
  return <div className="toast" role="status">{toast}</div>
}

export default function App() {
  return (
    <>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<Overview />} />
          <Route path="aspects" element={<AspectAnalysis />} />
          <Route path="reviews" element={<ReviewExplorer />} />
          <Route path="customers" element={<CustomerInsights />} />
          <Route path="alerts" element={<IssueAlerts />} />
          <Route path="actions" element={<ActionTracking />} />
          <Route path="reports" element={<Reports />} />
          <Route path="data" element={<DataManagement />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toast />
    </>
  )
}
