import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './components/Toast';
import { PageSkeleton } from './components/Skeleton';
import { AppLayout } from './layouts/AppLayout';

const OverviewPage = lazy(() =>
  import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage }))
);
const LiveMonitoringPage = lazy(() =>
  import('./pages/LiveMonitoringPage').then((m) => ({ default: m.LiveMonitoringPage }))
);
const VideoIntelligencePage = lazy(() =>
  import('./pages/VideoIntelligencePage').then((m) => ({ default: m.VideoIntelligencePage }))
);
const SecurityAlertsPage = lazy(() =>
  import('./pages/SecurityAlertsPage').then((m) => ({ default: m.SecurityAlertsPage }))
);
const AIAgentPage = lazy(() =>
  import('./pages/AIAgentPage').then((m) => ({ default: m.AIAgentPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Suspense fallback={<PageSkeleton />}>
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
        </Suspense>
      </BrowserRouter>
    </ToastProvider>
  );
}

export default App;
