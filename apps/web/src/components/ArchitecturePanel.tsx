import { ArrowRight, Ban, Eye, Folder, Layers, Map, Play } from "lucide-react";
import type { ArchitectureExplanation } from "@repo-doctor/shared";
import { Markdown } from "./Markdown";

interface ArchitecturePanelProps {
  architecture: ArchitectureExplanation;
  onFileClick?: (filePath: string) => void;
}

export function ArchitecturePanel({ architecture, onFileClick }: ArchitecturePanelProps) {
  if (!architecture.summary) return null;

  return (
    <div className="architecture-panel" id="architecture">
      <div className="arch-header">
        <Map aria-hidden="true" />
        <div>
          <span className="eyebrow">Senior engineer view</span>
          <h2>How this repo works</h2>
        </div>
      </div>

      <div className="arch-summary">
        <p>{architecture.summary}</p>
      </div>

      {architecture.riskNarrative && (
        <div className="arch-risk-narrative">
          <span className="eyebrow">Risk assessment</span>
          {/* The narrative quotes repository file paths, which anyone can name: render it as React
              elements, never as HTML. */}
          <Markdown text={architecture.riskNarrative} />
        </div>
      )}

      {architecture.dataFlow.length > 0 && (
        <section className="arch-section">
          <h3>
            <Layers aria-hidden="true" />
            Data flow
          </h3>
          <div className="arch-flow-steps">
            {architecture.dataFlow.map((step, index) => (
              <div key={step.order} className="arch-flow-step">
                <div className="flow-step-number">{step.order}</div>
                <div className="flow-step-content">
                  <strong>{step.label}</strong>
                  <button
                    className="flow-step-file"
                    onClick={() => onFileClick?.(step.file)}
                    title="Click to analyze impact"
                  >
                    {step.file.split("/").pop()}
                  </button>
                  <p>{step.description}</p>
                  {step.evidence && (
                    <p className={`flow-step-evidence${step.verified ? " verified" : ""}`}>
                      {step.verified ? "Verified: " : "Unverified: "}
                      {step.evidence}
                    </p>
                  )}
                </div>
                {index < architecture.dataFlow.length - 1 && (
                  <ArrowRight className="flow-arrow" aria-hidden="true" />
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {architecture.domains.length > 0 && (
        <section className="arch-section">
          <h3>
            <Folder aria-hidden="true" />
            Domain map
          </h3>
          <div className="arch-domain-grid">
            {architecture.domains.map((domain) => (
              <article key={domain.name} className={`arch-domain-card ${domain.isEntryDomain ? "entry-domain" : ""}`}>
                <div className="domain-card-header">
                  <strong>{domain.name}</strong>
                  {domain.isEntryDomain && <span className="entry-badge">Entry</span>}
                  <span className="domain-file-count">{domain.files.length} file{domain.files.length !== 1 ? "s" : ""}</span>
                </div>
                <p className="domain-purpose">{domain.purpose}</p>
                <ul className="domain-files">
                  {domain.files.slice(0, 4).map((file) => (
                    <li key={file}>
                      <button
                        className="file-link-button"
                        onClick={() => onFileClick?.(file)}
                        title="Click to analyze impact"
                      >
                        {file.split("/").pop()}
                      </button>
                    </li>
                  ))}
                  {domain.files.length > 4 && (
                    <li className="more-files">+{domain.files.length - 4} more</li>
                  )}
                </ul>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="arch-recommendations">
        {architecture.startHere.length > 0 && (
          <section className="arch-rec-section">
            <h3>
              <Play aria-hidden="true" />
              Start here
            </h3>
            <ul>
              {architecture.startHere.map((file) => (
                <li key={file}>
                  <Eye aria-hidden="true" />
                  <button className="file-link-button" onClick={() => onFileClick?.(file)}>
                    {file}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {architecture.avoidFirst.length > 0 && (
          <section className="arch-rec-section avoid">
            <h3>
              <Ban aria-hidden="true" />
              Skip on first read
            </h3>
            <ul>
              {architecture.avoidFirst.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

