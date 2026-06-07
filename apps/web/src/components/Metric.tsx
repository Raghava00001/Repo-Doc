import type { ReactNode } from "react";

interface MetricProps {
  label: string;
  value: string;
  tone?: "good" | "warn" | "danger";
  icon: ReactNode;
}

export function Metric({ label, value, tone = "good", icon }: MetricProps) {
  return (
    <div className={`metric metric-${tone}`}>
      <div className="metric-icon">{icon}</div>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
    </div>
  );
}

