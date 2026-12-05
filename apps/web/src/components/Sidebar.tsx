import { BookOpen, Code2, Lock, Map } from "lucide-react";
import { DEMO_ONLY } from "../lib/api";

export type DashboardTab = "actions" | "architecture";

interface SidebarProps {
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  onRestartTour: () => void;
}

export function Sidebar({ activeTab, onTabChange, onRestartTour }: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="Repo Doctor navigation">
      <div className="brand">
        <div className="brand-mark">RD</div>
        <div>
          <strong>Repo Doctor</strong>
          <span>Repository onboarding</span>
        </div>
      </div>
      <nav>
        <a
          className={activeTab === "actions" ? "active" : ""}
          href="#actions"
          onClick={(e) => {
            e.preventDefault();
            onTabChange("actions");
          }}
          title="Action dashboard"
        >
          <BookOpen aria-hidden="true" />
          <span>Actions</span>
        </a>
        <a
          className={activeTab === "architecture" ? "active" : ""}
          href="#architecture"
          onClick={(e) => {
            e.preventDefault();
            onTabChange("architecture");
          }}
          title="Architecture overview"
        >
          <Map aria-hidden="true" />
          <span>Architecture</span>
        </a>
        <a href="#evidence" title="Supporting evidence">
          <Code2 aria-hidden="true" />
          <span>Evidence</span>
        </a>
      </nav>
      <div className="sidebar-footer">
        <div className="auth-state">
          <Lock aria-hidden="true" />
          <span>{DEMO_ONLY ? "Demo: sample data only" : "Private repo access ready"}</span>
        </div>
        <div className="restart-tour-box">
          <button className="restart-tour-btn" onClick={onRestartTour}>
            🎓 Restart Onboarding Tour
          </button>
        </div>
      </div>
    </aside>
  );
}
