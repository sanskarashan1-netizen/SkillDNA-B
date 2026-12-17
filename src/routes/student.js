import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  Assessment,
  AssessmentAttempt,
  AssessmentResult,
  CareerRole,
  Feedback,
  Institution,
  ProgressRecord,
  Project,
  ProjectReview,
  RoadmapTask,
  SkillProfile,
  StudentProfile,
  User,
} from '../models/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { evaluateAssessmentAttempt } from '../services/aiAndScoringService.js';
import {
  buildGapAnalysis,
  generateOrUpdateRoadmap,
  getStudentRoadmap,
  getStudentSkillDna,
  recordProgressEvent,
} from '../services/skillIntelligenceService.js';

const uploadDir = process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const router = Router();
router.use(authenticate, requireRole('student'));

router.get('/dashboard', async (req, res) => {
  const studentId = req.user.userId;
  const institutionId = req.user.institutionId;

  const [profile, skillDna, gapAnalysis, roadmapData, recentResults] = await Promise.all([
    StudentProfile.findOne({ userId: studentId }).populate('targetCareerId').lean(),
    getStudentSkillDna(studentId),
    buildGapAnalysis(studentId),
    getStudentRoadmap(studentId, institutionId),
    AssessmentResult.find({ studentId }).populate('skillId', 'name').sort({ createdAt: -1 }).limit(5).lean(),
  ]);

  const recommendedTasks = (roadmapData?.tasks || []).filter((t) => !t.isCompleted).slice(0, 4);

  res.json({
    selectedCareer: profile?.targetCareerId
      ? { id: String(profile.targetCareerId._id), title: profile.targetCareerId.title }
      : null,
    readinessPercentage: gapAnalysis?.readinessPercentage ?? 0,
    summary: skillDna.summary,
    radarData: skillDna.radarData,
    strongSkills: gapAnalysis?.strongSkills || [],
    weakSkills: [...(gapAnalysis?.weakSkills || []), ...(gapAnalysis?.missingSkills || [])],
    roadmapProgress: {
      completedCount: roadmapData?.completedCount ?? 0,
      totalCount: roadmapData?.totalCount ?? 0,
      progressPercentage: roadmapData?.progressPercentage ?? 0,
    },
    recentResults: recentResults.map((r) => ({
      id: String(r._id),
      skillName: r.skillId?.name || 'Skill',
      scorePercentage: r.scorePercentage,
      proficiencyLevel: r.proficiencyLevel,
      createdAt: r.createdAt,
    })),
    recommendedTasks,
  });
});

router.get('/profile', async (req, res) => {
  const [user, profile, institution, skillDna] = await Promise.all([
    User.findById(req.user.userId).lean(),
    StudentProfile.findOne({ userId: req.user.userId }).populate('targetCareerId', 'title').lean(),
    Institution.findById(req.user.institutionId).lean(),
    getStudentSkillDna(req.user.userId),
  ]);

  res.json({
    user: {
      id: String(user._id),
      fullName: user.fullName,
      email: user.email,
    },
    profile: {
      college: profile?.college || institution?.name || '',
      department: profile?.department || '',
      course: profile?.course || '',
      semester: profile?.semester || '',
      educationSummary: profile?.educationSummary || '',
      interests: profile?.interests || [],
      targetCareerId: profile?.targetCareerId?._id ? String(profile.targetCareerId._id) : '',
      targetCareerTitle: profile?.targetCareerId?.title || '',
    },
    institutionOptions: {
      departments: institution?.departments || [],
      courses: institution?.courses || [],
      semesters: institution?.semesters || [],
    },
    skills: skillDna.skills,
  });
});

router.put('/profile', async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).optional(),
    department: z.string().optional(),
    course: z.string().optional(),
    semester: z.string().optional(),
    educationSummary: z.string().optional(),
    interests: z.array(z.string()).optional(),
    targetCareerId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update payload' });
    return;
  }

  const d = parsed.data;
  if (d.fullName) {
    await User.findByIdAndUpdate(req.user.userId, { fullName: d.fullName });
  }

  const profile = await StudentProfile.findOne({ userId: req.user.userId });
  if (profile) {
    if (d.department !== undefined) profile.department = d.department;
    if (d.course !== undefined) profile.course = d.course;
    if (d.semester !== undefined) profile.semester = d.semester;
    if (d.educationSummary !== undefined) profile.educationSummary = d.educationSummary;
    if (d.interests !== undefined) profile.interests = d.interests;
    if (d.targetCareerId !== undefined) {
      if (d.targetCareerId) {
        const career = await CareerRole.findById(d.targetCareerId);
        if (!career) {
          res.status(404).json({ error: 'Selected career not found' });
          return;
        }
        profile.targetCareerId = career._id;
      } else {
        profile.targetCareerId = null;
      }
    }
    await profile.save();
  }

  if (d.targetCareerId) {
    await generateOrUpdateRoadmap(req.user.userId, req.user.institutionId, d.targetCareerId);
  }

  res.json({ message: 'Profile updated successfully' });
});

router.post('/skills', async (req, res) => {
  const schema = z.object({
    skillId: z.string(),
    selfDeclaredLevel: z.enum(['Beginner', 'Intermediate', 'Advanced']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid skillId and selfDeclaredLevel required' });
    return;
  }

  const existing = await SkillProfile.findOne({
    studentId: req.user.userId,
    skillId: parsed.data.skillId,
  });

  if (existing) {
    existing.selfDeclaredLevel = parsed.data.selfDeclaredLevel;
    await existing.save();
  } else {
    await SkillProfile.create({
      studentId: req.user.userId,
      institutionId: req.user.institutionId,
      skillId: parsed.data.skillId,
      selfDeclaredLevel: parsed.data.selfDeclaredLevel,
      assessedLevel: 'None',
      assessedScore: 0,
      verificationStatus: 'self_declared',
      evidenceSourceType: 'manual',
      evidenceSummary: 'Self-declared by student (unassessed).',
    });
  }

  await recordProgressEvent({
    studentId: req.user.userId,
    institutionId: req.user.institutionId,
    skillId: parsed.data.skillId,
    eventType: 'self_declared',
    score: 0,
    note: `Self-declared as ${parsed.data.selfDeclaredLevel}`,
  });

  res.json({ message: 'Skill saved as self-declared (unverified)' });
});

router.get('/assessments', async (req, res) => {
  const [assessments, results] = await Promise.all([
    Assessment.find().populate('skillId', 'name category').lean(),
    AssessmentResult.find({ studentId: req.user.userId })
      .populate('skillId', 'name')
      .populate('attemptId')
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  res.json({
    assessments: assessments.map((a) => ({
      id: String(a._id),
      skillId: String(a.skillId._id),
      skillName: a.skillId.name,
      category: a.skillId.category,
      title: a.title,
      description: a.description,
      questions: a.questions.map((q) => ({
        questionId: q.questionId,
        type: q.type,
        difficulty: q.difficulty,
        prompt: q.prompt,
        options: q.options,
        points: q.points,
      })),
    })),
    history: results.map((r) => ({
      id: String(r._id),
      skillId: String(r.skillId._id),
      skillName: r.skillId.name,
      scorePercentage: r.scorePercentage,
      proficiencyLevel: r.proficiencyLevel,
      strengths: r.strengths,
      weakAreas: r.weakAreas,
      explanation: r.explanation,
      answers: r.attemptId?.answers || [],
      createdAt: r.createdAt,
    })),
  });
});

router.post('/assessments/:id/submit', async (req, res) => {
  const schema = z.object({
    answers: z.array(
      z.object({
        questionId: z.string(),
        studentAnswer: z.string(),
      })
    ),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid answers array required' });
    return;
  }

  const assessment = await Assessment.findById(req.params.id).populate('skillId', 'name').lean();
  if (!assessment) {
    res.status(404).json({ error: 'Assessment not found' });
    return;
  }

  const evaluation = evaluateAssessmentAttempt(assessment.questions, parsed.data.answers);

  const attempt = await AssessmentAttempt.create({
    studentId: req.user.userId,
    institutionId: req.user.institutionId,
    assessmentId: assessment._id,
    skillId: assessment.skillId._id,
    answers: evaluation.evaluatedAnswers,
    scorePercentage: evaluation.scorePercentage,
    determinedLevel: evaluation.determinedLevel,
  });

  const result = await AssessmentResult.create({
    attemptId: attempt._id,
    studentId: req.user.userId,
    institutionId: req.user.institutionId,
    skillId: assessment.skillId._id,
    scorePercentage: evaluation.scorePercentage,
    proficiencyLevel: evaluation.determinedLevel,
    strengths: evaluation.strengths,
    weakAreas: evaluation.weakAreas,
    explanation: evaluation.explanation,
  });

  // Update SkillProfile cleanly (keeps mentor_verified only if already verified by mentor, or updates score)
  const sp = await SkillProfile.findOne({
    studentId: req.user.userId,
    skillId: assessment.skillId._id,
  });

  if (sp) {
    sp.assessedLevel = evaluation.determinedLevel;
    sp.assessedScore = evaluation.scorePercentage;
    if (sp.verificationStatus !== 'mentor_verified') {
      sp.verificationStatus = 'assessed_unverified';
    }
    sp.evidenceSourceType = sp.verificationStatus === 'mentor_verified' ? 'project_review' : 'assessment';
    sp.evidenceReferenceId = String(result._id);
    sp.evidenceSummary = `Assessment score ${evaluation.scorePercentage}% (${evaluation.determinedLevel})`;
    await sp.save();
  } else {
    await SkillProfile.create({
      studentId: req.user.userId,
      institutionId: req.user.institutionId,
      skillId: assessment.skillId._id,
      selfDeclaredLevel: 'None',
      assessedLevel: evaluation.determinedLevel,
      assessedScore: evaluation.scorePercentage,
      verificationStatus: 'assessed_unverified',
      evidenceSourceType: 'assessment',
      evidenceReferenceId: String(result._id),
      evidenceSummary: `Assessment score ${evaluation.scorePercentage}% (${evaluation.determinedLevel})`,
    });
  }

  await recordProgressEvent({
    studentId: req.user.userId,
    institutionId: req.user.institutionId,
    skillId: assessment.skillId._id,
    eventType: 'assessment',
    score: evaluation.scorePercentage,
    note: `${assessment.skillId.name} assessed at ${evaluation.scorePercentage}% (${evaluation.determinedLevel})`,
  });

  // Automatically regenerate roadmap to adapt to new scores
  await generateOrUpdateRoadmap(req.user.userId, req.user.institutionId);

  res.status(201).json({
    result: {
      id: String(result._id),
      skillName: assessment.skillId.name,
      scorePercentage: evaluation.scorePercentage,
      proficiencyLevel: evaluation.determinedLevel,
      strengths: evaluation.strengths,
      weakAreas: evaluation.weakAreas,
      explanation: evaluation.explanation,
      answers: evaluation.evaluatedAnswers,
    },
  });
});

router.get('/skill-dna', async (req, res) => {
  const dna = await getStudentSkillDna(req.user.userId);
  res.json(dna);
});

router.get('/gap-analysis', async (req, res) => {
  const careerId = req.query.careerId ? String(req.query.careerId) : null;
  const gap = await buildGapAnalysis(req.user.userId, careerId);
  if (!gap) {
    res.json({ empty: true, message: 'Select a target career first to view Skill Gap Analysis.' });
    return;
  }
  res.json(gap);
});

router.get('/roadmap', async (req, res) => {
  const roadmap = await getStudentRoadmap(req.user.userId, req.user.institutionId);
  if (!roadmap) {
    res.json({ empty: true, message: 'Select a target career first to generate a personalized Learning Roadmap.' });
    return;
  }
  res.json(roadmap);
});

router.post('/roadmap/regenerate', async (req, res) => {
  const roadmap = await generateOrUpdateRoadmap(req.user.userId, req.user.institutionId);
  res.json(roadmap || { empty: true });
});

router.patch('/roadmap/tasks/:taskId', async (req, res) => {
  const task = await RoadmapTask.findOne({ _id: req.params.taskId, studentId: req.user.userId });
  if (!task) {
    res.status(404).json({ error: 'Roadmap task not found' });
    return;
  }

  task.isCompleted = Boolean(req.body.isCompleted);
  task.completedAt = task.isCompleted ? new Date() : null;
  await task.save();

  if (task.isCompleted) {
    await recordProgressEvent({
      studentId: req.user.userId,
      institutionId: req.user.institutionId,
      skillId: task.skillId,
      eventType: 'task_completed',
      score: 100,
      note: `Completed task: ${task.title}`,
    });
  }

  res.json({ message: 'Task updated', task });
});

router.get('/progress', async (req, res) => {
  const studentId = req.user.userId;
  const [records, results, roadmapData, projects, reviews, feedbacks] = await Promise.all([
    ProgressRecord.find({ studentId }).populate('skillId', 'name').sort({ createdAt: 1 }).lean(),
    AssessmentResult.find({ studentId }).populate('skillId', 'name').sort({ createdAt: 1 }).lean(),
    getStudentRoadmap(studentId, req.user.institutionId),
    Project.find({ studentId }).populate('skillIds', 'name').sort({ createdAt: -1 }).lean(),
    ProjectReview.find({ studentId }).populate('mentorId', 'fullName').sort({ createdAt: -1 }).lean(),
    Feedback.find({ studentId }).populate('mentorId', 'fullName').sort({ createdAt: -1 }).lean(),
  ]);

  const reviewByProject = new Map(reviews.map((r) => [String(r.projectId), r]));

  res.json({
    roadmapProgress: {
      completedCount: roadmapData?.completedCount ?? 0,
      totalCount: roadmapData?.totalCount ?? 0,
      progressPercentage: roadmapData?.progressPercentage ?? 0,
    },
    scoreTrend: results.map((r) => ({
      date: new Date(r.createdAt).toLocaleDateString(),
      skill: r.skillId?.name || 'Skill',
      score: r.scorePercentage,
    })),
    timeline: records.slice(-20).reverse(),
    projects: projects.map((p) => {
      const rev = reviewByProject.get(String(p._id));
      return {
        id: String(p._id),
        title: p.title,
        description: p.description,
        repoOrLiveUrl: p.repoOrLiveUrl,
        uploadedEvidencePath: p.uploadedEvidencePath,
        skills: p.skillIds.map((s) => s.name),
        status: p.status,
        review: rev
          ? {
              decision: rev.decision,
              reason: rev.reason,
              mentorName: rev.mentorId?.fullName || 'Mentor',
              reviewedAt: rev.createdAt,
            }
          : null,
        createdAt: p.createdAt,
      };
    }),
    mentorFeedback: feedbacks.map((f) => ({
      id: String(f._id),
      mentorName: f.mentorId?.fullName || 'Mentor',
      recommendedSkills: f.recommendedSkills,
      message: f.message,
      improvementSuggestions: f.improvementSuggestions,
      createdAt: f.createdAt,
    })),
  });
});

router.post('/projects', upload.single('evidence'), async (req, res) => {
  const { title, description, repoOrLiveUrl } = req.body;
  let skillIds = [];
  try {
    skillIds = typeof req.body.skillIds === 'string' ? JSON.parse(req.body.skillIds) : req.body.skillIds || [];
  } catch {
    skillIds = [];
  }

  if (!title || !description) {
    res.status(400).json({ error: 'Project title and description are required' });
    return;
  }

  const uploadedEvidencePath = req.file ? `/uploads/${req.file.filename}` : '';
  const project = await Project.create({
    studentId: req.user.userId,
    institutionId: req.user.institutionId,
    title,
    description,
    repoOrLiveUrl: repoOrLiveUrl || '',
    uploadedEvidencePath,
    skillIds,
    status: 'submitted',
  });

  res.status(201).json({ id: String(project._id), message: 'Project submitted for mentor review' });
});

export default router;
