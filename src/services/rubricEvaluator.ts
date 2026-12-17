import { RubricCriterion } from '../types/index.js';

export interface RubricEvaluationResult {
  scorePercent: number;
  pointsEarned: number;
  maxPoints: number;
  breakdown: Array<{
    criterion: string;
    points: number;
    maxPoints: number;
    matchedKeywords: string[];
    feedback: string;
  }>;
  strengths: string[];
  improvements: string[];
  evaluationMethod: 'deterministic_mcq' | 'rubric_evidence_engine';
}

export function evaluateMcqAnswer(selected: string, correct: string): { isCorrect: boolean; scorePercent: number } {
  const normSelected = (selected || '').trim().toLowerCase();
  const normCorrect = (correct || '').trim().toLowerCase();
  const isCorrect = normSelected === normCorrect;
  return { isCorrect, scorePercent: isCorrect ? 100 : 0 };
}

export function evaluateOpenResponseWithRubric(
  responseText: string,
  rubric: RubricCriterion[],
  expectedKeywords: string[] = []
): RubricEvaluationResult {
  const normalized = (responseText || '').toLowerCase();
  const wordCount = normalized.split(/\s+/).filter(Boolean).length;

  const effectiveRubric: RubricCriterion[] =
    rubric.length > 0
      ? rubric
      : [
          {
            criterion: 'Core Technical Concepts & Terminology',
            maxPoints: 50,
            keywords: expectedKeywords,
            description: 'Demonstrates accurate understanding of required concepts.',
          },
          {
            criterion: 'Practical Reasoning & Structure',
            maxPoints: 30,
            keywords: ['because', 'step', 'example', 'query', 'function', 'data', 'metric', 'error', 'test', 'design'],
            description: 'Provides clear reasoning, concrete steps, or implementation details.',
          },
          {
            criterion: 'Clarity & Completeness',
            maxPoints: 20,
            keywords: [],
            description: 'Sufficiently detailed and well-structured explanation.',
          },
        ];

  let totalEarned = 0;
  let totalMax = 0;
  const breakdown: RubricEvaluationResult['breakdown'] = [];
  const strengths: string[] = [];
  const improvements: string[] = [];

  for (const item of effectiveRubric) {
    totalMax += item.maxPoints;
    const matched = item.keywords.filter((kw) => normalized.includes(kw.toLowerCase()));
    let ratio = 0;

    if (item.keywords.length > 0) {
      const keywordRatio = Math.min(1, matched.length / Math.max(1, Math.ceil(item.keywords.length * 0.6)));
      const depthBonus = wordCount >= 25 ? 0.15 : wordCount >= 12 ? 0.05 : 0;
      ratio = Math.min(1, keywordRatio + (matched.length > 0 ? depthBonus : 0));
    } else {
      // Completeness / structure criterion based on substance length
      if (wordCount >= 45) ratio = 1;
      else if (wordCount >= 25) ratio = 0.8;
      else if (wordCount >= 12) ratio = 0.55;
      else if (wordCount >= 5) ratio = 0.25;
      else ratio = 0;
    }

    const points = Math.round(item.maxPoints * ratio * 10) / 10;
    totalEarned += points;

    const feedback =
      ratio >= 0.75
        ? `Strong coverage of ${item.criterion.toLowerCase()}.`
        : ratio >= 0.4
          ? `Partial coverage of ${item.criterion.toLowerCase()}; include deeper specifics.`
          : `Missing key evidence for ${item.criterion.toLowerCase()}.`;

    breakdown.push({
      criterion: item.criterion,
      points,
      maxPoints: item.maxPoints,
      matchedKeywords: matched,
      feedback,
    });

    if (ratio >= 0.7) {
      strengths.push(`${item.criterion}: ${matched.length > 0 ? `Addressed ${matched.join(', ')}` : 'Well-explained response'}`);
    } else {
      const missing = item.keywords.filter((k) => !matched.includes(k)).slice(0, 3);
      improvements.push(
        missing.length > 0
          ? `${item.criterion}: Cover concepts such as ${missing.join(', ')}.`
          : `${item.criterion}: Expand your explanation with concrete examples and reasoning.`
      );
    }
  }

  const scorePercent = totalMax > 0 ? Math.round((totalEarned / totalMax) * 100) : 0;
  return {
    scorePercent,
    pointsEarned: Math.round(totalEarned * 10) / 10,
    maxPoints: totalMax,
    breakdown,
    strengths,
    improvements,
    evaluationMethod: 'rubric_evidence_engine',
  };
}
