import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, parseJson, toJson } from '../db/connection.js';
import { authenticate, AuthedRequest, requireRole } from '../middleware/auth.js';
import { evaluateOpenResponseWithRubric } from '../services/rubricEvaluator.js';
import { RubricCriterion } from '../types/index.js';

const router = Router();
router.use(authenticate, requireRole('student'));

// --- REAL-WORLD CAREER SIMULATOR ---

router.get('/simulations', (req: AuthedRequest, res) => {
  const sims = db
    .prepare(
      `SELECT cs.*, c.name as career_name
       FROM career_simulations cs
       JOIN careers c ON c.id = cs.career_id
       ORDER BY cs.title`
    )
    .all() as Array<Record<string, unknown>>;

  const submissions = db
    .prepare('SELECT * FROM simulation_submissions WHERE student_id = ? ORDER BY submitted_at DESC')
    .all(req.user!.userId) as Array<Record<string, unknown>>;

  res.json({
    simulations: sims.map((s) => ({
      id: s.id,
      careerId: s.career_id,
      careerName: s.career_name,
      title: s.title,
      scenarioBrief: s.scenario_brief,
      dataset: parseJson(s.dataset_json as string, {}),
      tasks: parseJson(s.tasks_json as string, []),
      rubric: parseJson<RubricCriterion[]>(s.rubric_json as string, []).map((r) => ({
        criterion: r.criterion,
        maxPoints: r.maxPoints,
        description: r.description,
      })),
      difficulty: s.difficulty,
    })),
    submissions: submissions.map((sub) => ({
      ...sub,
      responses: parseJson(sub.responses_json as string, {}),
      rubricScores: parseJson(sub.rubric_scores_json as string, []),
      feedback: parseJson(sub.feedback_json as string, {}),
    })),
  });
});

router.post('/simulations/:id/submit', (req: AuthedRequest, res) => {
  const schema = z.object({
    responses: z.record(z.string().min(1)),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all simulation task responses' });
    return;
  }

  const sim = db.prepare('SELECT * FROM career_simulations WHERE id = ?').get(String(req.params.id)) as
    | Record<string, unknown>
    | undefined;
  if (!sim) {
    res.status(404).json({ error: 'Simulation not found' });
    return;
  }

  const rubric = parseJson<RubricCriterion[]>(sim.rubric_json as string, []);
  const combinedText = Object.values(parsed.data.responses).join('\n');
  const evalResult = evaluateOpenResponseWithRubric(combinedText, rubric);

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO simulation_submissions
     (id, simulation_id, student_id, responses_json, rubric_scores_json, overall_score, feedback_json, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    String(sim.id),
    req.user!.userId,
    toJson(parsed.data.responses),
    toJson(evalResult.breakdown),
    evalResult.scorePercent,
    toJson({
      strengths: evalResult.strengths,
      improvements: evalResult.improvements,
      evaluationMethod: evalResult.evaluationMethod,
    }),
    now
  );

  res.status(201).json({
    submission: {
      id,
      simulationId: sim.id,
      overallScore: evalResult.scorePercent,
      rubricScores: evalResult.breakdown,
      feedback: {
        strengths: evalResult.strengths,
        improvements: evalResult.improvements,
      },
      submittedAt: now,
    },
  });
});

// --- AI MOCK INTERVIEW ---

router.get('/interviews', (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT mi.*, c.name as career_name
       FROM mock_interviews mi
       LEFT JOIN careers c ON c.id = mi.career_id
       WHERE mi.student_id = ?
       ORDER BY mi.created_at DESC`
    )
    .all(req.user!.userId) as Array<Record<string, unknown>>;

  res.json({
    interviews: rows.map((r) => ({
      ...r,
      questions: parseJson(r.questions_json as string, []),
      responses: parseJson(r.responses_json as string, []),
      evaluations: parseJson(r.evaluations_json as string, []),
      communicationFeedback: parseJson(r.communication_feedback_json as string, {}),
    })),
  });
});

router.post('/interviews/start', (req: AuthedRequest, res) => {
  const schema = z.object({
    careerId: z.string(),
    interviewType: z.enum(['technical', 'hr', 'scenario', 'mixed']).default('mixed'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid careerId and interviewType required' });
    return;
  }

  const career = db.prepare('SELECT id, name, required_technical_skills_json FROM careers WHERE id = ?').get(parsed.data.careerId) as
    | { id: string; name: string; required_technical_skills_json: string }
    | undefined;
  if (!career) {
    res.status(404).json({ error: 'Career not found' });
    return;
  }

  const reqSkills = parseJson<Array<{ skillName: string }>>(career.required_technical_skills_json, []);
  const topSkill = reqSkills[0]?.skillName || 'core technical fundamentals';
  const secondSkill = reqSkills[1]?.skillName || 'system design';

  const pool = [
    {
      id: 'iq-tech-1',
      type: 'technical',
      prompt: `For a ${career.name} role, how do you validate accuracy, edge cases, and reliability when working with ${topSkill}? Give a concrete example.`,
      keywords: ['test', 'edge', 'validate', 'data', 'error', 'metric', 'check', 'example'],
    },
    {
      id: 'iq-tech-2',
      type: 'technical',
      prompt: `Explain a trade-off you have faced (or would evaluate) when combining ${topSkill} and ${secondSkill} in a real project.`,
      keywords: ['trade-off', 'performance', 'maintain', 'scale', 'simple', 'latency', 'cost'],
    },
    {
      id: 'iq-scen-1',
      type: 'scenario',
      prompt: `Imagine a critical stakeholder reports unexpected results from a ${career.name} deliverable you shipped yesterday. Walk me through your step-by-step triage and communication plan.`,
      keywords: ['reproduce', 'logs', 'root cause', 'communicate', 'stakeholder', 'verify', 'fix', 'timeline'],
    },
    {
      id: 'iq-hr-1',
      type: 'hr',
      prompt: 'Tell me about a challenging project or skill gap you had to overcome independently. Use Situation, Task, Action, and Result (STAR).',
      keywords: ['situation', 'task', 'action', 'result', 'learned', 'improved', 'built', 'impact'],
    },
  ];

  const filtered =
    parsed.data.interviewType === 'mixed'
      ? [pool[0], pool[2], pool[3]]
      : pool.filter((q) => q.type === parsed.data.interviewType);
  const questions = filtered.length > 0 ? filtered : pool.slice(0, 3);

  const id = `int-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO mock_interviews
     (id, student_id, career_id, interview_type, status, questions_json, responses_json, evaluations_json, created_at)
     VALUES (?, ?, ?, ?, 'in_progress', ?, '[]', '[]', ?)`
  ).run(id, req.user!.userId, career.id, parsed.data.interviewType, toJson(questions), now);

  res.status(201).json({
    interviewId: id,
    careerName: career.name,
    practiceDisclaimer:
      'Practice Feedback Only: AI mock interview evaluations help you rehearse structure and technical clarity; they are not an employer evaluation.',
    questions: questions.map((q) => ({ id: q.id, type: q.type, prompt: q.prompt })),
  });
});

router.post('/interviews/:id/submit', (req: AuthedRequest, res) => {
  const schema = z.object({
    responses: z.array(z.string().min(5)).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please answer each interview prompt thoroughly' });
    return;
  }

  const interview = db
    .prepare('SELECT * FROM mock_interviews WHERE id = ? AND student_id = ?')
    .get(String(req.params.id), req.user!.userId) as Record<string, unknown> | undefined;
  if (!interview) {
    res.status(404).json({ error: 'Mock interview not found' });
    return;
  }

  const questions = parseJson<Array<{ id: string; type: string; prompt: string; keywords: string[] }>>(
    interview.questions_json as string,
    []
  );

  const evaluations = questions.map((q, idx) => {
    const answer = parsed.data.responses[idx] || '';
    const resEval = evaluateOpenResponseWithRubric(
      answer,
      [
        {
          criterion: 'Technical / Role Relevance',
          maxPoints: 50,
          keywords: q.keywords || [],
          description: 'Covers key domain concepts and actionable details.',
        },
        {
          criterion: 'Structured Communication (STAR / Step-by-Step)',
          maxPoints: 30,
          keywords: ['first', 'then', 'because', 'result', 'metric', 'example'],
          description: 'Uses logical sequencing and concrete examples.',
        },
        {
          criterion: 'Response Depth',
          maxPoints: 20,
          keywords: [],
          description: 'Provides sufficient detail without fluff.',
        },
      ],
      q.keywords
    );

    return {
      questionId: q.id,
      type: q.type,
      scorePercent: resEval.scorePercent,
      strengths: resEval.strengths,
      improvements: resEval.improvements,
    };
  });

  const overallScore = Math.round(
    evaluations.reduce((sum, e) => sum + e.scorePercent, 0) / Math.max(1, evaluations.length)
  );

  const avgWords = Math.round(
    parsed.data.responses.reduce((s, r) => s + r.trim().split(/\s+/).length, 0) / parsed.data.responses.length
  );

  const communicationFeedback = {
    clarity:
      avgWords >= 30
        ? 'Good detail depth — responses include context and reasoning.'
        : 'Responses are brief; aim for 40-80 words using STAR (Situation, Task, Action, Result).',
    structure:
      overallScore >= 75
        ? 'Strong structured reasoning across technical and scenario prompts.'
        : 'Structure answers explicitly into Problem -> Action -> Measurable Outcome.',
    practiceDisclaimer:
      'Practice Feedback Only — AI-generated evaluation for interview preparation, not a guaranteed employer assessment.',
  };

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE mock_interviews
     SET status = 'completed', responses_json = ?, evaluations_json = ?, overall_score = ?, communication_feedback_json = ?, completed_at = ?
     WHERE id = ?`
  ).run(
    toJson(parsed.data.responses),
    toJson(evaluations),
    overallScore,
    toJson(communicationFeedback),
    now,
    String(interview.id)
  );

  res.json({
    overallScore,
    evaluations,
    communicationFeedback,
    completedAt: now,
  });
});

export default router;
