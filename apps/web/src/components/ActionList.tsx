import { ArrowRight, CheckCircle2 } from "lucide-react";
import type { ActionSuggestion } from "@repo-doctor/shared";

interface ActionListProps {
  items: ActionSuggestion[];
  onFileClick: (path: string) => void;
}

export function ActionList({ items, onFileClick }: ActionListProps) {
  return (
    <div className="action-list">
      {items.map((item) => (
        <button type="button" className="action-item clickable" key={item.target} onClick={() => onFileClick(item.target)} title="Open impact analysis">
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
        </button>
      ))}
    </div>
  );
}
