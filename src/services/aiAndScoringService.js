/**
 * Deterministic scoring + rubric-bounded evaluation + optional LLM explanations.
 * IMPORTANT: An LLM never arbitrarily assigns proficiency levels.
 */

export function scoreToLevel(scorePercentage) {
  if (scorePercentage >= 80) return 'Advanced';
  if (scorePercentage >= 50) return 'Intermediate';
  return 'Beginner';
}

export function levelToRank(level) {
  if (level === 'Advanced') return 3;
  if (level === 'Intermediate') return 2;
  if (level === 'Beginner') return 1;
  return 0;
}

export function evaluateAssessmentAttempt(questions, submittedAnswers) {
  const answerMap = new Map(submittedAnswers.map((a) => [a.questionId, a.studentAnswer || '']));

  let earnedTotal = 0;
  let maxTotal = 0;
  const evaluatedAnswers = [];
  const strengths = [];
  const weakAreas = [];

  for (const q of questions) {
    const maxPoints = q.points || 20;
    maxTotal += maxPoints;
    const studentAnswer = String(answerMap.get(q.questionId) || '').trim();

    if (q.type === 'mcq') {
      const isCorrect = studentAnswer.toLowerCase() === String(q.correctAnswer || '').trim().toLowerCase();
      const earnedPoints = isCorrect ? maxPoints : 0;
      earnedTotal += earnedPoints;

      evaluatedAnswers.push({
        questionId: q.questionId,
        studentAnswer,
        isCorrect,
        earnedPoints,
        maxPoints,
        feedback: isCorrect ? `Correct. ${q.explanation}` : `Expected "${q.correctAnswer}". ${q.explanation}`,
      });

      if (isCorrect) strengths.push(q.prompt.slice(0, 70));
      else weakAreas.push(q.explanation || q.prompt.slice(0, 80));
    } else {
      // Deterministic rubric evaluation for technical & practical questions
      const keywords = q.rubricKeywords || [];
      const lower = studentAnswer.toLowerCase();
      const matched = keywords.filter((kw) => lower.includes(kw.toLowerCase()));
      const wordCount = studentAnswer.split(/\s+/).filter(Boolean).length;

      let ratio = 0;
      if (keywords.length > 0) {
        const kwScore = Math.min(1, matched.length / Math.max(1, Math.ceil(keywords.length * 0.6)));
        const depthBonus = wordCount >= 20 ? 0.15 : wordCount >= 10 ? 0.05 : 0;
        ratio = Math.min(1, kwScore + (matched.length > 0 ? depthBonus : 0));
      } else {
        ratio = wordCount >= 25 ? 0.9 : wordCount >= 12 ? 0.6 : wordCount >= 4 ? 0.3 : 0;
      }

      const earnedPoints = Math.round(maxPoints * ratio);
      const isCorrect = ratio >= 0.6;
      earnedTotal += earnedPoints;

      const missing = keywords.filter((k) => !matched.includes(k));
      const feedback = isCorrect
        ? `Rubric criteria satisfied (${matched.length}/${keywords.length} key concepts covered). ${q.explanation}`
        : `Partial/missing rubric evidence. Cover: ${missing.slice(0, 3).join(', ') || 'more implementation detail'}. ${q.explanation}`;

      evaluatedAnswers.push({
        questionId: q.questionId,
        studentAnswer,
        isCorrect,
        earnedPoints,
        maxPoints,
        feedback,
      });

      if (isCorrect) strengths.push(`Applied ${matched.slice(0, 3).join(', ') || 'practical reasoning'}`);
      else weakAreas.push(`Practical/Technical gap: ${missing.slice(0, 3).join(', ') || q.prompt.slice(0, 60)}`);
    }
  }

  const scorePercentage = maxTotal > 0 ? Math.round((earnedTotal / maxTotal) * 100) : 0;
  const determinedLevel = scoreToLevel(scorePercentage);

  return {
    evaluatedAnswers,
    scorePercentage,
    determinedLevel,
    strengths: strengths.slice(0, 4),
    weakAreas: weakAreas.slice(0, 4),
    explanation: `Deterministic & rubric-based evaluation across ${questions.length} questions yielded ${scorePercentage}% (${determinedLevel}).`,
  };
}

export async function generateGapExplanation(careerTitle, strongSkills, weakSkills, missingSkills) {
  const deterministicSummary = [
    `For ${careerTitle}, ${strongSkills.length} required skill(s) meet target benchmarks.`,
    weakSkills.length > 0
      ? `Focus on raising ${weakSkills.map((s) => s.skillName).join(', ')} to the target proficiency.`
      : null,
    missingSkills.length > 0
      ? `Start by assessing and practicing ${missingSkills.map((s) => s.skillName).join(', ')} since no assessment evidence exists yet.`
      : null,
  ]
    .filter(Boolean)
    .join(' ');

  // Optional Gemini enhancement when GEMINI_API_KEY is configured
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey && (weakSkills.length > 0 || missingSkills.length > 0)) {
    try {
      const prompt = `In 2 clear, encouraging sentences for a student targeting "${careerTitle}", explain why closing these skill gaps matters: Weak: ${weakSkills.map((s) => s.skillName).join(', ') || 'None'}; Missing: ${missingSkills.map((s) => s.skillName).join(', ') || 'None'}.`;
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        }
      );
      if (resp.ok) {
        const json = await resp.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return `${deterministicSummary} ${text}`;
      }
    } catch {
      // Fall back gracefully to deterministic explanation
    }
  }

  return deterministicSummary;
}
