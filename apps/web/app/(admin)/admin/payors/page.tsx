'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function PayorsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const params = new URLSearchParams(search);
    const q = params.get('search');
    if (q) {
      router.replace(`/admin/payment-records?search=${encodeURIComponent(q)}`);
    } else {
      router.replace('/admin/payment-records');
    }
  }, [router]);

  return (
    <div
      style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '12px',
        color: 'var(--text-primary)',
        fontFamily: 'Jost, sans-serif',
      }}
    >
      <div style={{ fontSize: '2rem' }}>💰</div>
      <p style={{ fontSize: '1rem', margin: 0, color: 'var(--primary-text)', fontWeight: 600 }}>
        Redirecting to Payment Records &amp; Payor Accounts…
      </p>
      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
        Payor management and cemetery rental tracking have been centrally integrated into Payment Records.
      </span>
    </div>
  );
}
