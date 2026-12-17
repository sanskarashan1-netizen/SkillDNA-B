import { Router } from 'express';
import { z } from 'zod';
import {
  AssessmentResult,
  Feedback,
  MentorAssignment,
  Project,
  ProjectReview,
  SkillProfile,
  StudentProfile,
  User,
} from '../models/index.js';
import { assertMentorAccess, authenticate, requireRole } from '../middleware/auth.js';
import {
  buildGapAnalysis,
  getStudentRoadmap,
  getStudentSkillDna,
  recordProgressEvent,
} from '../services/skillIntelligenceService.js';

const router = Router();
router.use(authenticate, requireRole('mentor'));

router.get('/dashboard', async (req, res) => {
  const mentorId = req.user.userId;
  const institutionId = req.user.institutionId;

  const assignments = await MentorAssignment.find({ mentorId, institutionId }).lean();
  const studentIds = assignments.map((a) => a.studentId);

  const [students, profiles, pendingProjects, recentFeedback] = await Promise.all([
    User.find({ _id: { $in: studentIds }, institutionId, role: 'student' }).lean(),
    StudentProfile.find({ userId: { $in: studentIds } }).populate('targetCareerId', 'title').lean(),
    Project.find({ studentId: { $in: studentIds }, institutionId, status: 'submitted' })
      .populate('studentId', 'fullName')
      .sort({ createdAt: -1 })
      .lean(),
    Feedback.find({ mentorId, institutionId })
      .populate('studentId', 'fullName')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean(),
  ]);

  const profMap = new Map(profiles.map((p) => [String(p.userId), p]));

  const studentOverview = await Promise.all(
    students.map(async (st) => {
      const p = profMap.get(String(st._id));
      const [dna, gap, roadmap] = await Promise.all([
        getStudentSkillDna(String(st._id)),
        buildGapAnalysis(String(st._id)),
        getStudentRoadmap(String(st._id), institutionId),
      ]);
      const readiness = gap?.readinessPercentage ?? 0;
      const weakCount = (gap?.weakSkills.length || 0) + (gap?.missingSkills.length || 0);
      return {
        id: String(st._id),
        fullName: st.fullName,
        email: st.email,
        department: p?.department || st.department,
        targetCareer: p?.targetCareerId?.title || 'Not Selected',
        assessedCount: dna.summary.assessedCount,
        verifiedCount: dna.summary.verifiedCount,
        readinessPercentage: readiness,
        roadmapProgress: roadmap?.progressPercentage ?? 0,
        weakCount,
        needsAttention: readiness < 60 || weakCount >= 2,
      };
    })
  );

  res.json({
    metrics: {
      assignedStudentsCount: studentOverview.length,
      needingAttentionCount: studentOverview.filter((s) => s.needsAttention).length,
      pendingReviewsCount: pendingProjects.length,
      avgReadiness:
        studentOverview.length > 0
          ? Math.round(studentOverview.reduce((sum, s) => sum + s.readinessPercentage, 0) / studentOverview.length)
          : 0,
    },
    students: studentOverview,
    pendingProjects: pendingProjects.map((pr) => ({
      id: String(pr._id),
      title: pr.title,
      studentName: pr.studentId?.fullName || 'Student',
      createdAt: pr.createdAt,
    })),
    recentFeedback: recentFeedback.map((f) => ({
      id: String(f._id),
      studentName: f.studentId?.fullName || 'Student',
      recommendedSkills: f.recommendedSkills,
      message: f.message,
      createdAt: f.createdAt,
    })),
  });
});

router.get('/students', async (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const assignments = await MentorAssignment.find({
    mentorId: req.user.userId,
    institutionId: req.user.institutionId,
  }).lean();
  const studentIds = assignments.map((a) => a.studentId);

  const [students, profiles] = await Promise.all([
    User.find({ _id: { $in: studentIds }, institutionId: req.user.institutionId, role: 'student' }).lean(),
    StudentProfile.find({ userId: { $in: studentIds } }).populate('targetCareerId', 'title').lean(),
  ]);
  const profMap = new Map(profiles.map((p) => [String(p.userId), p]));

  const filtered = students.filter(
    (s) => !search || s.fullName.toLowerCase().includes(search) || s.email.toLowerCase().includes(search)
  );

  const result = await Promise.all(
    filtered.map(async (st) => {
      const p = profMap.get(String(st._id));
      const [dna, gap] = await Promise.all([getStudentSkillDna(String(st._id)), buildGapAnalysis(String(st._id))]);
      return {
        id: String(st._id),
        fullName: st.fullName,
        email: st.email,
        department: p?.department || st.department,
        course: p?.course || '',
        semester: p?.semester || '',
        targetCareer: p?.targetCareerId?.title || 'Not Selected',
        assessedCount: dna.summary.assessedCount,
        verifiedCount: dna.summary.verifiedCount,
        readinessPercentage: gap?.readinessPercentage ?? 0,
      };
    })
  );

  res.json({ students: result });
});

router.get('/students/:studentId', async (req, res) => {
  const studentId = req.params.studentId;
  const allowed = await assertMentorAccess(req.user.userId, studentId, req.user.institutionId);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied: student is not assigned to you' });
    return;
  }

  const [user, profile, dna, gap, roadmap, results, projects, feedbacks] = await Promise.all([
    User.findById(studentId).lean(),
    StudentProfile.findOne({ userId: studentId }).populate('targetCareerId', 'title').lean(),
    getStudentSkillDna(studentId),
    buildGapAnalysis(studentId),
    getStudentRoadmap(studentId, req.user.institutionId),
    AssessmentResult.find({ studentId }).populate('skillId', 'name').sort({ createdAt: -1 }).lean(),
    Project.find({ studentId }).populate('skillIds', 'name').sort({ createdAt: -1 }).lean(),
    Feedback.find({ studentId, mentorId: req.user.userId }).sort({ createdAt: -1 }).lean(),
  ]);

  res.json({
    student: {
      id: String(user._id),
      fullName: user.fullName,
      email: user.email,
      department: profile?.department || user.department,
      course: profile?.course || '',
      semester: profile?.semester || '',
      educationSummary: profile?.educationSummary || '',
      interests: profile?.interests || [],
      targetCareer: profile?.targetCareerId?.title || 'Not Selected',
    },
    skillDna: dna,
    gapAnalysis: gap,
    roadmapProgress: {
      completedCount: roadmap?.completedCount ?? 0,
      totalCount: roadmap?.totalCount ?? 0,
      progressPercentage: roadmap?.progressPercentage ?? 0,
    },
    assessmentResults: results.map((r) => ({
      id: String(r._id),
      skillName: r.skillId?.name || 'Skill',
      scorePercentage: r.scorePercentage,
      proficiencyLevel: r.proficiencyLevel,
      explanation: r.explanation,
      createdAt: r.createdAt,
    })),
    projects: projects.map((p) => ({
      id: String(p._id),
      title: p.title,
      description: p.description,
      repoOrLiveUrl: p.repoOrLiveUrl,
      uploadedEvidencePath: p.uploadedEvidencePath,
      skills: p.skillIds.map((s) => s.name),
      status: p.status,
      createdAt: p.createdAt,
    })),
    feedbacks,
  });
});

router.get('/reviews', async (req, res) => {
  const assignments = await MentorAssignment.find({
    mentorId: req.user.userId,
    institutionId: req.user.institutionId,
  }).lean();
  const studentIds = assignments.map((a) => a.studentId);

  const [projects, reviews] = await Promise.all([
    Project.find({ studentId: { $in: studentIds }, institutionId: req.user.institutionId })
      .populate('studentId', 'fullName email')
      .populate('skillIds', 'name')
      .sort({ createdAt: -1 })
      .lean(),
    ProjectReview.find({ studentId: { $in: studentIds }, institutionId: req.user.institutionId })
      .populate('mentorId', 'fullName')
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const reviewByProj = new Map(reviews.map((r) => [String(r.projectId), r]));

  res.json({
    projects: projects.map((p) => {
      const rev = reviewByProj.get(String(p._id));
      return {
        id: String(p._id),
        studentId: String(p.studentId._id),
        studentName: p.studentId.fullName,
        title: p.title,
        description: p.description,
        repoOrLiveUrl: p.repoOrLiveUrl,
        uploadedEvidencePath: p.uploadedEvidencePath,
        skills: p.skillIds.map((s) => ({ id: String(s._id), name: s.name })),
        status: p.status,
        review: rev
          ? { decision: rev.decision, reason: rev.reason, mentorName: rev.mentorId?.fullName, createdAt: rev.createdAt }
          : null,
        createdAt: p.createdAt,
      };
    }),
  });
});

router.post('/projects/:projectId/review', async (req, res) => {
  const schema = z.object({
    decision: z.enum(['approved', 'changes_requested']),
    reason: z.string().min(3),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Decision and reason are required' });
    return;
  }

  const project = await Project.findById(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  const allowed = await assertMentorAccess(
    req.user.userId,
    String(project.studentId),
    req.user.institutionId
  );
  if (!allowed) {
    res.status(403).json({ error: 'Access denied: student is not assigned to you' });
    return;
  }

  project.status = parsed.data.decision;
  await project.save();

  const review = await ProjectReview.create({
    projectId: project._id,
    mentorId: req.user.userId,
    studentId: project.studentId,
    institutionId: req.user.institutionId,
    decision: parsed.data.decision,
    reason: parsed.data.reason,
  });

  if (parsed.data.decision === 'approved') {
    for (const skId of project.skillIds) {
      const sp = await SkillProfile.findOne({ studentId: project.studentId, skillId: skId });
      if (sp) {
        sp.verificationStatus = 'mentor_verified';
        sp.evidenceSourceType = 'project_review';
        sp.evidenceReferenceId = String(review._id);
        sp.evidenceSummary = `Verified via approved project "${project.title}"`;
        await sp.save();
      } else {
        await SkillProfile.create({
          studentId: project.studentId,
          institutionId: req.user.institutionId,
          skillId: skId,
          selfDeclaredLevel: 'None',
          assessedLevel: 'Intermediate',
          assessedScore: 75,
          verificationStatus: 'mentor_verified',
          evidenceSourceType: 'project_review',
          evidenceReferenceId: String(review._id),
          evidenceSummary: `Verified via approved project "${project.title}"`,
        });
      }

      await recordProgressEvent({
        studentId: project.studentId,
        institutionId: req.user.institutionId,
        skillId: skId,
        eventType: 'project_verified',
        score: 100,
        note: `Mentor verified skill via "${project.title}"`,
      });
    }
  }

  res.json({ message: `Project ${parsed.data.decision === 'approved' ? 'approved and skills verified' : 'marked for changes'}` });
});

router.post('/feedback', async (req, res) => {
  const schema = z.object({
    studentId: z.string(),
    recommendedSkills: z.array(z.string()).default([]),
    message: z.string().min(3),
    improvementSuggestions: z.string().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Student ID and feedback message are required' });
    return;
  }

  const allowed = await assertMentorAccess(req.user.userId, parsed.data.studentId, req.user.institutionId);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied: student is not assigned to you' });
    return;
  }

  const fb = await Feedback.create({
    mentorId: req.user.userId,
    studentId: parsed.data.studentId,
    institutionId: req.user.institutionId,
    recommendedSkills: parsed.data.recommendedSkills,
    message: parsed.data.message,
    improvementSuggestions: parsed.data.improvementSuggestions,
  });

  res.status(201).json({ id: String(fb._id), message: 'Feedback sent to student' });
});

export default router;
