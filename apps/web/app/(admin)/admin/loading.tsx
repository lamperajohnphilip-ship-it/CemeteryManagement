export default function AdminModuleLoading() {
  return (
    <div
      style={{
        padding: '28px 24px',
        display: 'flex',
        flexDirection: 'column',
        gap: '18px',
        animation: 'fadeIn 150ms ease-out',
      }}
      aria-busy="true"
      aria-label="Loading module"
    >
      <div
        style={{
          height: '32px',
          width: '240px',
          borderRadius: '10px',
          background: 'var(--bg-hover, rgba(20, 83, 45, 0.08))',
        }}
      />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: '14px',
        }}
      >
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            style={{
              height: '92px',
              borderRadius: '14px',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-color)',
            }}
          />
        ))}
      </div>
      <div
        style={{
          height: '280px',
          borderRadius: '14px',
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
        }}
      />
    </div>
  );
}
