import OpenAI from "openai";
import type { NormalizedRepoModel } from "@repo-doctor/shared";
import { env } from "../config/env.js";
import { logger } from "../logger.js";
import type { DeterministicAnalysis } from "./analyzer.js";

const openaiClient = env.OPENAI_API_KEY ? new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 30_000, maxRetries: 1 }) : null;

export interface AiReport {
  explanation: string;
  /** Who wrote the text: a model, or the deterministic template when no model output passed the checks. */
  source: "gemini" | "openai" | "deterministic";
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
        const accepted = text && acceptGrounded(text, model, analysis, "gemini");
        if (accepted) return { explanation: accepted, source: "gemini" };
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
      const accepted = text && acceptGrounded(text, model, analysis, "openai");
      if (accepted) return { explanation: accepted, source: "openai" };
    } catch (err) {
      logger.warn({ err }, "OpenAI API call failed, falling back");
    }
  }

  // 3. Deterministic Fallback
  return fallbackReport(model, analysis);
}

function acceptGrounded(text: string, model: NormalizedRepoModel, analysis: DeterministicAnalysis, provider: string): string | null {
  const explanation = text.slice(0, 1400);
  const problems = findUnsupportedClaims(explanation, model, analysis);
  if (problems.length === 0) return explanation;
  logger.warn({ provider, problems: problems.slice(0, 5) }, "AI summary cited facts the analysis does not contain; discarding it");
  return null;
}

/** Technology names that look like file names but are not claims about the repository. */
const TECH_NAMES = new Set(["node.js", "next.js", "nuxt.js", "vue.js", "react.js", "express.js", "nest.js", "d3.js", "three.js", "chart.js", "deno.json"]);
const FILE_TOKEN = /(?:[\w@-][\w@.-]*\/)*[\w@-][\w@.-]*\.(?:tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|rb|php|cs|json|toml|ya?ml|md|lock|prisma|sql)\b/gi;

/**
 * The AI may only rephrase the analysis. This lists what it said that the analysis cannot
 * back up: file paths that are not in the repository, and "N/100" scores that were never
 * computed. Any finding means the text is discarded, not patched.
 */
export function findUnsupportedClaims(text: string, model: NormalizedRepoModel, analysis: DeterministicAnalysis): string[] {
  const problems: string[] = [];
  const paths = model.files.map((file) => file.path);
  for (const token of new Set(text.match(FILE_TOKEN) ?? [])) {
    if (TECH_NAMES.has(token.toLowerCase())) continue;
    const known = paths.some((path) => path === token || path.endsWith(`/${token}`));
    if (!known) problems.push(`unknown file "${token}"`);
  }

  const scores = new Set([analysis.debtScore, analysis.stack.confidence, ...analysis.fragileModules.map((module) => module.risk)]);
  for (const match of text.matchAll(/\b(\d{1,3})\s*\/\s*100\b/g)) {
    if (!scores.has(Number(match[1]))) problems.push(`uncomputed score "${match[0]}"`);
  }
  return problems;
}

function buildPrompt(model: NormalizedRepoModel, analysis: DeterministicAnalysis): string {
  return [
    "You explain a deterministic repository analysis to a new contributor, in clear plain English (at most 250 words, Markdown).",
    "Rules:",
    "- Use only the facts in the JSON below. Mention a file only if its path appears in the JSON, and a score only if it appears there.",
    "- Do not describe how code calls other code beyond the dataFlow steps. Describe steps with verified=false as guesses.",
    "- If something a reader would want to know is not in the JSON, say it could not be determined. Never guess.",
    JSON.stringify({
      repository: { fullName: model.metadata.fullName, description: model.metadata.description },
      stack: analysis.stack,
      entryPoints: analysis.entryPoints,
      debtScore: analysis.debtScore,
      debtBand: analysis.debtBand,
      fragileModules: analysis.fragileModules.slice(0, 5).map((module) => ({ path: module.path, risk: module.risk, breakdown: module.breakdown })),
      dataFlow: analysis.architecture?.dataFlow.map(({ file, label, evidence, verified }) => ({ file, label, evidence, verified })),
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

  return { explanation, source: "deterministic" };
}

