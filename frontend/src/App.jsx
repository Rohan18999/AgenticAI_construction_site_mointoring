import { Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Sites from './pages/Sites.jsx';
import Monitoring from './pages/Monitoring.jsx';
import Hazards from './pages/Hazards.jsx';
import HazardDetail from './pages/HazardDetail.jsx';
import Safety from './pages/Safety.jsx';
import Compliance from './pages/Compliance.jsx';
import Executive from './pages/Executive.jsx';
import Reports from './pages/Reports.jsx';
import Insurance from './pages/Insurance.jsx';
import Workflows from './pages/Workflows.jsx';
import Notifications from './pages/Notifications.jsx';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/sites" element={<Sites />} />
        <Route path="/monitoring" element={<Monitoring />} />
        <Route path="/hazards" element={<Hazards />} />
        <Route path="/hazards/:id" element={<HazardDetail />} />
        <Route path="/safety" element={<Safety />} />
        <Route path="/compliance" element={<Compliance />} />
        <Route path="/insurance" element={<Insurance />} />
        <Route path="/workflows" element={<Workflows />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/executive" element={<Executive />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
