import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './components/Toast';
import { AppLayout } from './layouts/AppLayout';
import { OverviewPage } from './pages/OverviewPage';
import { LiveMonitoringPage } from './pages/LiveMonitoringPage';
import { VideoIntelligencePage } from './pages/VideoIntelligencePage';
import { SecurityAlertsPage } from './pages/SecurityAlertsPage';
import { AIAgentPage } from './pages/AIAgentPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/live" element={<LiveMonitoringPage />} />
            <Route path="/videos" element={<VideoIntelligencePage />} />
            <Route path="/alerts" element={<SecurityAlertsPage />} />
            <Route path="/agent" element={<AIAgentPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

export default App;
