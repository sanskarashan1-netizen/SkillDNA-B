import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, parseJson, toJson } from '../db/connection.js';
import { authenticate, AuthedRequest, requireRole } from '../middleware/auth.js';
import { evaluateMcqAnswer, evaluateOpenResponseWithRubric } from '../services/rubricEvaluator.js';
import { generatePersonalizedRoadmap } from '../services/roadmapEngine.js';
import { createNotification } from '../services/notificationService.js';
import { PROFICIENCY_LABELS, RubricCriterion } from '../types/index.js';

const router = Router();
router.use(authenticate, requireRole('student'));

const TARGET_QUESTIONS_PER_ASSESSMENT = 5;

function pickAdaptiveQuestion(
  skillIds: string[],
  preferredTypes: string[],
  targetDifficulty: number,
  alreadyAskedIds: string[]
) {
  const placeholders = skillIds.map(() => '?').join(',');
  const candidates = db
    .prepare(`SELECT * FROM question_bank WHERE skill_id IN (${placeholders})`)
    .all(...skillIds) as Array<Record<string, unknown>>;

  const unseen = candidates.filter((q) => !alreadyAskedIds.includes(q.id as string));
  if (unseen.length === 0) return null;

  // Score candidates by closeness to targetDifficulty & matching preferredTypes
  unseen.sort((a, b) => {
    const aTypeMatch = preferredTypes.length === 0 || preferredTypes.includes(a.question_type as string) ? 0 : 1;
    const bTypeMatch = preferredTypes.length === 0 || preferredTypes.includes(b.question_type as string) ? 0 : 1;
    if (aTypeMatch !== bTypeMatch) return aTypeMatch - bTypeMatch;
    return (
      Math.abs(Number(a.difficulty) - targetDifficulty) - Math.abs(Number(b.difficulty) - targetDifficulty)
    );
  });

  return unseen[0];
}

function buildFallbackAdaptiveQuestion(skillId: string, difficulty: number, questionType: string) {
  const skill = db.prepare('SELECT id, name, assessment_criteria_json, practical_criteria_json FROM skills WHERE id = ?').get(skillId) as
    | { id: string; name: string; assessment_criteria_json: string; practical_criteria_json: string }
    | undefined;
  const criteria = parseJson<string[]>(skill?.assessment_criteria_json, ['Core architecture & trade-offs']);
  const levelLabel = PROFICIENCY_LABELS[difficulty] || 'Intermediate';

  return {
    id: `dyn-${crypto.randomUUID().slice(0, 8)}`,
    skill_id: skillId,
    question_type: questionType || 'technical',
    difficulty,
    prompt: `[Adaptive ${levelLabel} - ${skill?.name || 'Skill'}] Describe how you would design, test, and verify a real-world solution involving ${criteria[0] || skill?.name}. Include potential edge cases and validation checks.`,
    options_json: '[]',
    correct_answer: null,
    rubric_json: toJson([
      {
        criterion: 'Technical Accuracy & Criteria Coverage',
        maxPoints: 50,
        keywords: [skill?.name?.toLowerCase().split(' ')[0] || 'design', 'test', 'edge', 'validate', 'data', 'error'],
        description: 'Demonstrates practical mastery at the target difficulty.',
      },
      {
        criterion: 'Reasoning & Edge-Case Handling',
        maxPoints: 50,
        keywords: ['because', 'step', 'monitor', 'scale', 'verify', 'performance'],
        description: 'Explains trade-offs and verification steps clearly.',
      },
    ]),
    explanation: `Evaluated against ${skill?.name} (${levelLabel}) criteria: ${criteria.join('; ')}.`,
    starter_code: null,
    expected_keywords_json: toJson(['test', 'edge', 'validate']),
  };
}

function sanitizeQuestionForClient(q: Record<string, unknown>) {
  const skill = db.prepare('SELECT name FROM skills WHERE id = ?').get(q.skill_id as string) as
    | { name: string }
    | undefined;
  return {
    id: q.id,
    skillId: q.skill_id,
    skillName: skill?.name || 'Skill',
    questionType: q.question_type,
    difficulty: q.difficulty,
    difficultyLabel: PROFICIENCY_LABELS[Number(q.difficulty)] || 'Intermediate',
    prompt: q.prompt,
    options: parseJson<string[]>(q.options_json as string, []),
    starterCode: q.starter_code || null,
    rubric: parseJson<RubricCriterion[]>(q.rubric_json as string, []).map((r) => ({
      criterion: r.criterion,
      maxPoints: r.maxPoints,
      description: r.description,
    })),
  };
}

router.get('/', (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT a.*, c.name as career_name
       FROM assessments a
       LEFT JOIN careers c ON c.id = a.career_id
       WHERE a.student_id = ?
       ORDER BY a.started_at DESC`
    )
    .all(req.user!.userId) as Array<Record<string, unknown>>;

  res.json({
    assessments: rows.map((r) => ({
      ...r,
      skillIds: parseJson(r.skill_ids_json as string, []),
      assessmentTypes: parseJson(r.assessment_types_json as string, []),
      determinedProficiencies: parseJson(r.determined_proficiencies_json as string, {}),
      weakAreas: parseJson(r.weak_areas_json as string, []),
      answersCount: parseJson<unknown[]>(r.answers_json as string, []).length,
    })),
  });
});

router.get('/:id', (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM assessments WHERE id = ? AND student_id = ?')
    .get(String(req.params.id), req.user!.userId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Assessment not found' });
    return;
  }

  res.json({
    assessment: {
      ...row,
      skillIds: parseJson(row.skill_ids_json as string, []),
      assessmentTypes: parseJson(row.assessment_types_json as string, []),
      answers: parseJson(row.answers_json as string, []),
      determinedProficiencies: parseJson(row.determined_proficiencies_json as string, {}),
      weakAreas: parseJson(row.weak_areas_json as string, []),
    },
  });
});

router.post('/start', (req: AuthedRequest, res) => {
  const schema = z.object({
    careerId: z.string().optional(),
    skillIds: z.array(z.string()).min(1),
    assessmentTypes: z.array(z.string()).default(['mcq', 'technical', 'coding', 'scenario']),
    durationMinutes: z.number().int().min(5).max(90).default(20),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select at least 1 skill to start an assessment' });
    return;
  }

  const { careerId, skillIds, assessmentTypes, durationMinutes } = parsed.data;
  const id = `asmt-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  // Adaptive rule: always start with Beginner difficulty (level 1)
  const initialDifficulty = 1;
  let firstQ = pickAdaptiveQuestion(skillIds, assessmentTypes, initialDifficulty, []);
  if (!firstQ) {
    firstQ = buildFallbackAdaptiveQuestion(skillIds[0], initialDifficulty, assessmentTypes[0] || 'technical');
  }

  db.prepare(
    `INSERT INTO assessments
     (id, student_id, career_id, skill_ids_json, assessment_types_json, duration_minutes, status, current_difficulty, consecutive_correct, consecutive_wrong, questions_asked_json, answers_json, started_at)
     VALUES (?, ?, ?, ?, ?, ?, 'in_progress', ?, 0, 0, ?, '[]', ?)`
  ).run(
    id,
    req.user!.userId,
    careerId || null,
    toJson(skillIds),
    toJson(assessmentTypes),
    durationMinutes,
    initialDifficulty,
    toJson([firstQ]),
    now
  );

  res.status(201).json({
    assessmentId: id,
    totalQuestions: TARGET_QUESTIONS_PER_ASSESSMENT,
    currentDifficulty: initialDifficulty,
    questionNumber: 1,
    question: sanitizeQuestionForClient(firstQ),
  });
});

router.post('/:id/answer', (req: AuthedRequest, res) => {
  const schema = z.object({
    questionId: z.string(),
    response: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide an answer before submitting' });
    return;
  }

  const assessment = db
    .prepare('SELECT * FROM assessments WHERE id = ? AND student_id = ?')
    .get(String(req.params.id), req.user!.userId) as Record<string, unknown> | undefined;

  if (!assessment || assessment.status !== 'in_progress') {
    res.status(400).json({ error: 'Active assessment not found' });
    return;
  }

  const askedQuestions = parseJson<Array<Record<string, unknown>>>(assessment.questions_asked_json as string, []);
  const currentQ = askedQuestions.find((q) => q.id === parsed.data.questionId) || askedQuestions[askedQuestions.length - 1];
  if (!currentQ) {
    res.status(400).json({ error: 'Question not found in session' });
    return;
  }

  const answers = parseJson<Array<Record<string, unknown>>>(assessment.answers_json as string, []);
  const qDifficulty = Number(currentQ.difficulty) || 1;
  const qType = currentQ.question_type as string;

  let scorePercent = 0;
  let isCorrect = false;
  let evaluationDetails: unknown = null;

  if (qType === 'mcq' && currentQ.correct_answer) {
    const mcqRes = evaluateMcqAnswer(parsed.data.response, currentQ.correct_answer as string);
    scorePercent = mcqRes.scorePercent;
    isCorrect = mcqRes.isCorrect;
    evaluationDetails = {
      method: 'deterministic_mcq',
      selected: parsed.data.response,
      correctAnswer: currentQ.correct_answer,
    };
  } else {
    const rubric = parseJson<RubricCriterion[]>(currentQ.rubric_json as string, []);
    const keywords = parseJson<string[]>(currentQ.expected_keywords_json as string, []);
    const rubricRes = evaluateOpenResponseWithRubric(parsed.data.response, rubric, keywords);
    scorePercent = rubricRes.scorePercent;
    isCorrect = scorePercent >= 65;
    evaluationDetails = rubricRes;
  }

  const answerRecord = {
    questionId: currentQ.id,
    skillId: currentQ.skill_id,
    questionType: qType,
    difficulty: qDifficulty,
    prompt: currentQ.prompt,
    studentResponse: parsed.data.response,
    scorePercent,
    isCorrect,
    explanation: currentQ.explanation,
    evaluationDetails,
  };
  answers.push(answerRecord);

  // Adaptive Difficulty Adjustment
  let consecutiveCorrect = Number(assessment.consecutive_correct);
  let consecutiveWrong = Number(assessment.consecutive_wrong);
  let nextDifficulty = Number(assessment.current_difficulty);

  if (isCorrect) {
    consecutiveCorrect += 1;
    consecutiveWrong = 0;
    if (scorePercent >= 75 && nextDifficulty < 5) {
      nextDifficulty += 1;
    }
  } else {
    consecutiveWrong += 1;
    consecutiveCorrect = 0;
    if (consecutiveWrong >= 2 && nextDifficulty > 1) {
      nextDifficulty -= 1;
    }
  }

  const isCompleted = answers.length >= TARGET_QUESTIONS_PER_ASSESSMENT;

  if (!isCompleted) {
    const skillIds = parseJson<string[]>(assessment.skill_ids_json as string, []);
    const types = parseJson<string[]>(assessment.assessment_types_json as string, []);
    const askedIds = askedQuestions.map((q) => q.id as string);
    // Rotate skills evenly
    const nextSkillId = skillIds[answers.length % skillIds.length];
    let nextQ = pickAdaptiveQuestion([nextSkillId], types, nextDifficulty, askedIds);
    if (!nextQ) {
      nextQ = pickAdaptiveQuestion(skillIds, types, nextDifficulty, askedIds);
    }
    if (!nextQ) {
      nextQ = buildFallbackAdaptiveQuestion(nextSkillId, nextDifficulty, types[answers.length % types.length] || 'technical');
    }
    askedQuestions.push(nextQ);

    db.prepare(
      `UPDATE assessments
       SET current_difficulty = ?, consecutive_correct = ?, consecutive_wrong = ?, questions_asked_json = ?, answers_json = ?
       WHERE id = ?`
    ).run(nextDifficulty, consecutiveCorrect, consecutiveWrong, toJson(askedQuestions), toJson(answers), String(assessment.id));

    res.json({
      completed: false,
      lastEvaluation: answerRecord,
      nextQuestionNumber: answers.length + 1,
      totalQuestions: TARGET_QUESTIONS_PER_ASSESSMENT,
      currentDifficulty: nextDifficulty,
      question: sanitizeQuestionForClient(nextQ),
    });
    return;
  }

  // Finalize Assessment: compute deterministic overall score & per-skill actual proficiency
  const overallScore = Math.round(
    answers.reduce((acc, a) => acc + Number(a.scorePercent), 0) / Math.max(1, answers.length)
  );

  const skillIds = parseJson<string[]>(assessment.skill_ids_json as string, []);
  const determinedProficiencies: Record<string, number> = {};
  const weakAreas: string[] = [];
  const now = new Date().toISOString();

  for (const sId of skillIds) {
    const skillAnswers = answers.filter((a) => a.skillId === sId);
    const skillRow = db.prepare('SELECT name FROM skills WHERE id = ?').get(sId) as { name: string } | undefined;

    if (skillAnswers.length === 0) continue;

    // Proficiency determined by highest difficulty passed (>=65%) or weighted score
    const passedDifficulties = skillAnswers.filter((a) => Boolean(a.isCorrect)).map((a) => Number(a.difficulty));
    const avgSkillScore =
      skillAnswers.reduce((s, a) => s + Number(a.scorePercent), 0) / skillAnswers.length;

    let determinedLevel = 1;
    if (passedDifficulties.length > 0) {
      determinedLevel = Math.max(...passedDifficulties);
    } else if (avgSkillScore >= 50) {
      determinedLevel = 1;
    }

    determinedProficiencies[sId] = determinedLevel;

    if (avgSkillScore < 65 || determinedLevel <= 2) {
      weakAreas.push(`${skillRow?.name || sId}: Avg ${Math.round(avgSkillScore)}% (Assessed Level ${determinedLevel})`);
    }

    // Update student_skills assessed_proficiency (NEVER automatically mark verified!)
    const existingSS = db
      .prepare('SELECT id, verification_status FROM student_skills WHERE student_id = ? AND skill_id = ?')
      .get(req.user!.userId, sId) as { id: string; verification_status: string } | undefined;

    if (existingSS) {
      const nextStatus = existingSS.verification_status === 'verified' ? 'verified' : 'assessed';
      db.prepare(
        `UPDATE student_skills
         SET assessed_proficiency = ?, verification_status = ?, last_assessed_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(determinedLevel, nextStatus, now, now, existingSS.id);
    } else {
      db.prepare(
        `INSERT INTO student_skills
         (id, student_id, skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status, source, last_assessed_at, updated_at)
         VALUES (?, ?, ?, 0, ?, 0, 'assessed', 'assessment', ?, ?)`
      ).run(crypto.randomUUID(), req.user!.userId, sId, determinedLevel, now, now);
    }

    db.prepare(
      `INSERT INTO skill_history (id, student_id, skill_id, event_type, score, details_json, reference_id, created_at)
       VALUES (?, ?, ?, 'assessed', ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      req.user!.userId,
      sId,
      determinedLevel,
      toJson({ assessmentScore: Math.round(avgSkillScore) }),
      assessment.id as string,
      now
    );
  }

  db.prepare(
    `UPDATE assessments
     SET status = 'completed', current_difficulty = ?, consecutive_correct = ?, consecutive_wrong = ?,
         answers_json = ?, score_percentage = ?, determined_proficiencies_json = ?, weak_areas_json = ?, completed_at = ?
     WHERE id = ?`
  ).run(
    nextDifficulty,
    consecutiveCorrect,
    consecutiveWrong,
    toJson(answers),
    overallScore,
    toJson(determinedProficiencies),
    toJson(weakAreas),
    now,
    String(assessment.id)
  );

  // Dynamically adapt the student's personalized learning roadmap based on new evidence
  const profile = db
    .prepare('SELECT primary_career_id, weekly_hours_available FROM student_profiles WHERE user_id = ?')
    .get(req.user!.userId) as { primary_career_id: string; weekly_hours_available: number } | undefined;
  const targetCareerId = (assessment.career_id as string) || profile?.primary_career_id;
  if (targetCareerId) {
    generatePersonalizedRoadmap(req.user!.userId, targetCareerId, profile?.weekly_hours_available || 12);
  }

  createNotification({
    userId: req.user!.userId,
    type: 'assessment',
    title: `Assessment Completed (${overallScore}%)`,
    message: 'Your Skill DNA proficiencies and personalized learning roadmap have been updated.',
    link: '/student/skill-dna',
  });

  res.json({
    completed: true,
    lastEvaluation: answerRecord,
    summary: {
      assessmentId: assessment.id,
      scorePercentage: overallScore,
      determinedProficiencies,
      weakAreas,
      answers,
    },
  });
});

export default router;
