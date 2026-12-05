import type { ScoreFactor } from "@repo-doctor/shared";

interface ScoreBreakdownProps {
  factors: ScoreFactor[];
  total: number;
  /** Summary line of the disclosure. */
  title?: string;
}

/**
 * Shows how a score was calculated: each factor's evidence and its points out of its cap,
 * so a reader can check a number instead of trusting it.
 */
export function ScoreBreakdown({ factors, total, title = "How this score is calculated" }: ScoreBreakdownProps) {
  const sum = factors.reduce((acc, factor) => acc + factor.points, 0);
  return (
    <details className="score-breakdown">
      <summary>{title}</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">Factor</th>
            <th scope="col">Evidence</th>
            <th scope="col">Points</th>
          </tr>
        </thead>
        <tbody>
          {factors.map((factor) => (
            <tr key={factor.label}>
              <th scope="row">{factor.label}</th>
              <td>{factor.evidence}</td>
              <td className="score-points">
                <span className="score-bar" aria-hidden="true">
                  <span style={{ width: `${factor.maxPoints ? (factor.points / factor.maxPoints) * 100 : 0}%` }} />
                </span>
                {factor.points}/{factor.maxPoints}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <td>{sum > total ? `${sum} points, capped at 100` : "sum of the factors above"}</td>
            <td className="score-points">{total}/100</td>
          </tr>
        </tfoot>
      </table>
    </details>
  );
}
