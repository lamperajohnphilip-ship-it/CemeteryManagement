'use client';

import CemeteryThreeMap from '../../../components/CemeteryThreeMap';

export default function ThreeJsDemoPage() {
  return (
    <main style={{ minHeight: 'calc(100vh - 60px)', padding: 24 }}>
      <h1 style={{ marginBottom: 16 }}>3D Cemetery Map</h1>
      <CemeteryThreeMap rows={5} columns={8} height="calc(100vh - 150px)" />
    </main>
  );
}
