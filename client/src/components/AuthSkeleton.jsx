import React from "react";

export function Skeleton({ width = "100%", height = 14, style = {} }) {
  return <div className="skeleton" style={{ width, height, ...style }} aria-hidden="true" />;
}

export default function AuthSkeleton() {
  return (
    <div className="container" style={{ paddingTop: 52 }}>
      <div className="dashboard-grid">
        <div>
          <Skeleton width={220} height={34} style={{ marginBottom: 18 }} />
          {[1, 2, 3].map((i) => (
            <div key={i} className="card" style={{ marginBottom: 14 }}>
              <Skeleton width="55%" height={18} style={{ marginBottom: 10 }} />
              <Skeleton width="35%" height={12} style={{ marginBottom: 8 }} />
              <Skeleton width="45%" height={12} />
            </div>
          ))}
        </div>
        <div>
          <Skeleton width={140} height={28} style={{ marginBottom: 18 }} />
          <div className="card">
            <Skeleton width="100%" height={42} style={{ marginBottom: 14 }} />
            <Skeleton width="100%" height={72} style={{ marginBottom: 14 }} />
            <Skeleton width="100%" height={42} />
          </div>
        </div>
      </div>
    </div>
  );
}

