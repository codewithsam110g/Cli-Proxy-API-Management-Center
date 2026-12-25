import { createHashRouter, Navigate, RouterProvider } from 'react-router-dom';
import { AccountsPage } from '@/prox/pages/AccountsPage';
import { ConfigPage } from '@/prox/pages/ConfigPage';
import { LivePage } from '@/prox/pages/LivePage';
import { LogsPage } from '@/prox/pages/LogsPage';
import { StatsPage } from '@/prox/pages/StatsPage';
import { ProxLoginPage } from '@/prox/ProxLoginPage';
import { ProxFrame, ProxRoot } from '@/prox/ProxRoot';

const router = createHashRouter([
  {
    element: <ProxFrame />,
    children: [
      { path: '/login', element: <ProxLoginPage /> },
      {
        path: '/',
        element: <ProxRoot />,
        children: [
          { index: true, element: <Navigate to="/live" replace /> },
          { path: 'live', element: <LivePage /> },
          { path: 'logs', element: <LogsPage /> },
          { path: 'stats', element: <StatsPage /> },
          { path: 'accounts', element: <AccountsPage /> },
          { path: 'config', element: <ConfigPage /> },
          { path: '*', element: <Navigate to="/live" replace /> },
        ],
      },
    ],
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
