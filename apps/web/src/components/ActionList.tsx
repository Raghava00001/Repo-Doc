import { ArrowRight, CheckCircle2 } from "lucide-react";
import type { ActionSuggestion } from "@repo-doctor/shared";

interface ActionListProps {
  items: ActionSuggestion[];
}

export function ActionList({ items }: ActionListProps) {
  return (
    <div className="action-list">
      {items.map((item) => (
        <article className="action-item" key={item.title}>
          <CheckCircle2 aria-hidden="true" />
          <div>
            <div className="action-heading">
              <h3>{item.title}</h3>
              <span>{item.priority}</span>
            </div>
            <strong>{item.target}</strong>
            <p>{item.reason}</p>
          </div>
          <ArrowRight aria-hidden="true" />
        </article>
      ))}
    </div>
  );
}
