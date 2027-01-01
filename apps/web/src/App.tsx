import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useApp } from './state';
import { Layout } from './components/Layout';
import { BrandLockup, BrandMark } from './components/icons';
import { AuthPage } from './pages/AuthPage';
import { OverviewPage } from './pages/OverviewPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ReviewPage } from './pages/ReviewPage';
import { ReviewRunPage } from './pages/ReviewRunPage';
import { GhostPage } from './pages/GhostPage';
import { GhostRunPage } from './pages/GhostRunPage';
import { SecurityPage } from './pages/SecurityPage';
import { SecurityDetailPage } from './pages/SecurityDetailPage';
import { CommunityPage } from './pages/CommunityPage';
import { InterviewPage } from './pages/InterviewPage';
import { SimulationPage } from './pages/SimulationPage';
import { FindingsPage } from './pages/FindingsPage';
import { ReportsPage } from './pages/ReportsPage';
import { ReportDetailPage } from './pages/ReportDetailPage';
import { AiPage } from './pages/AiPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { SettingsPage } from './pages/SettingsPage';

function Splash() {
  return (
    <div className="splash" role="status" aria-live="polite">
      <div className="splash-mark" aria-hidden><BrandMark height={42} tone="dark" /></div>
      <BrandLockup height={23} className="splash-title" />
      <div className="splash-sub">Checking your session…</div>
      <div className="splash-bar" aria-hidden="true"><span /></div>
    </div>
  );
}

export function App() {
  const { authLoading, user, needsSetup } = useApp();
  if (authLoading) return <Splash />;
  if (needsSetup || !user) return <AuthPage />;

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/review/:runId" element={<ReviewRunPage />} />
          <Route path="/ghost" element={<GhostPage />} />
          <Route path="/ghost/:runId" element={<GhostRunPage />} />
          <Route path="/security" element={<SecurityPage />} />
          <Route path="/security/:assessmentId" element={<SecurityDetailPage />} />
          <Route path="/community" element={<CommunityPage />} />
          <Route path="/community/interviews/:interviewId" element={<InterviewPage />} />
          <Route path="/community/simulations/:simId" element={<SimulationPage />} />
          <Route path="/findings" element={<FindingsPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/reports/:reportId" element={<ReportDetailPage />} />
          <Route path="/ai" element={<AiPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
