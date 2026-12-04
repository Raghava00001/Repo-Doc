import OpenAI from "openai";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { env } from "../config/env.js";
import { logger } from "../logger.js";
import type { DeterministicAnalysis } from "./analyzer.js";

const openaiClient = env.OPENAI_API_KEY ? new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 30_000, maxRetries: 1 }) : null;

export interface AiReport {
  explanation: string;
}

export async function generateAiReport(model: NormalizedRepoModel, analysis: DeterministicAnalysis): Promise<AiReport> {
  const prompt = buildPrompt(model, analysis);

  // 1. Try Gemini
  if (env.GEMINI_API_KEY) {
    try {
      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        {
          method: "POST",
          // Key in a header, not the query string, so it never lands in proxy or access logs.
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 1000 }
          })
        }
      );

      if (!response.ok) {
        logger.warn({ status: response.status }, "Gemini API returned an error, falling back");
      } else {
        const data = await response.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          return { explanation: text.slice(0, 1400) };
        }
      }
    } catch (err) {
      logger.warn({ err }, "Gemini API call failed, falling back");
    }
  }

  // 2. Try OpenAI
  if (openaiClient) {
    try {
      const response = await openaiClient.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2
      });

      const text = response.choices[0]?.message.content ?? "";
      if (text) {
        return { explanation: text.slice(0, 1400) };
      }
    } catch (err) {
      logger.warn({ err }, "OpenAI API call failed, falling back");
    }
  }

  // 3. Deterministic Fallback
  return fallbackReport(model, analysis);
}

function buildPrompt(model: NormalizedRepoModel, analysis: DeterministicAnalysis): string {
  return [
    "Explain these deterministic repository analysis findings in clear plain English.",
    "Do not add new facts, scores, files, or risks. Summarize what the calculated findings mean for a new contributor.",
    JSON.stringify({
      repository: model.metadata,
      stack: analysis.stack,
      entryPoints: analysis.entryPoints,
      debtScore: analysis.debtScore,
      readFirst: analysis.readFirst,
      fixFirst: analysis.fixFirst
    })
  ].join("\n\n");
}

export function fallbackReport(model: NormalizedRepoModel, analysis: DeterministicAnalysis): AiReport {
  const readTarget = analysis.readFirst[0]?.target ?? "the README";
  const readReason = analysis.readFirst[0]?.reason ?? "orient yourself with the repository structure.";
  const fixTarget = analysis.fixFirst[0]?.target ?? "the highest-risk module";
  const fixReason = analysis.fixFirst[0]?.reason ?? "refactor to reduce complexity.";

  const explanation = [
    `### Overview`,
    `${model.metadata.fullName} is built using ${analysis.stack.languages.join(", ") || "various technologies"}. ` +
      `The workspace includes ${model.files.length} files with a tech stack confidence of ${analysis.stack.confidence}%.`,
    ``,
    `### Suggested Reading`,
    `We recommend starting by reading **${readTarget}** because:`,
    `> ${readReason}`,
    ``,
    `### Recommended Action`,
    `The repository has a technical debt score of **${analysis.debtScore}/100** (${analysis.debtBand.toUpperCase()}). ` +
      `Your priority fix should target **${fixTarget}**:`,
    `> ${fixReason}`
  ].join("\n");

  return { explanation };
}

