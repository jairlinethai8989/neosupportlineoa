'use client';

import React from 'react';
import Skeleton from '@/components/ui/Skeleton';

export default function SettingsLoading() {
  return (
    <div
      style={{
        padding: 'var(--space-6)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-5)',
      }}
      aria-busy="true"
      aria-label="Loading settings"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <Skeleton width={240} height={28} borderRadius={6} />
        <Skeleton width={360} height={16} borderRadius={4} />
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {[...Array(5)].map((_, i) => (
          <Skeleton key={i} width={110} height={34} borderRadius={8} />
        ))}
      </div>

      <div
        style={{
          padding: '20px',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--color-border)',
          background: 'var(--color-surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        {[...Array(4)].map((_, i) => (
          <Skeleton key={i} width="100%" height={44} borderRadius={8} />
        ))}
      </div>
    </div>
  );
}
