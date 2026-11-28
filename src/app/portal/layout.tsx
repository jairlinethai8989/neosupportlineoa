import React from 'react';
import { PortalLiffProvider } from '@/contexts/PortalLiffContext';
import { readPortalSessionFromCookies } from '@/lib/auth/portalSession';
import { getPortalPublicConfigBundle } from '@/lib/server/portalConfig';

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [initialConfig, initialSession] = await Promise.all([
    getPortalPublicConfigBundle().catch(() => null),
    readPortalSessionFromCookies().catch(() => null),
  ]);

  return (
    <PortalLiffProvider
      initialConfig={initialConfig}
      initialSession={initialSession}
    >
      <div className="portal-container">
        <header className="portal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div className="portal-logo-box">
              <span className="portal-logo-text">NEO</span>
            </div>
            <h1 className="portal-title-text">Support Center</h1>
          </div>
          <div id="portal-header-action"></div>
        </header>

        <main className="portal-main">
          {children}
        </main>

        <footer className="portal-footer">
          <p className="portal-footer-text">© 2026 NEO Support. Powered by Omni AI.</p>
        </footer>
      </div>
    </PortalLiffProvider>
  );
}
