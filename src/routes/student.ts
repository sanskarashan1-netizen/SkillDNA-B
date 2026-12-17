import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { db, parseJson, toJson } from '../db/connection.js';
import { authenticate, AuthedRequest, requireRole } from '../middleware/auth.js';
import { analyzeResumeBuffer } from '../services/resumeParser.js';
import { buildCareerGapAnalysis, buildStudentSkillDna } from '../services/skillDnaService.js';
import { generatePersonalizedRoadmap, getRoadmapForStudent } from '../services/roadmapEngine.js';
import { createNotification } from '../services/notificationService.js';

const uploadDir = process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 6)}-${safeName}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const router = Router();
router.use(authenticate, requireRole('student'));

router.get('/overview', (req: AuthedRequest, res) => {
  const studentId = req.user!.userId;
  const profile = db
    .prepare(
      `SELECT sp.*, d.name as department_name, c.name as course_name, s.label as semester_label,
              car.name as primary_career_name, i.name as institution_name
       FROM student_profiles sp
       LEFT JOIN departments d ON d.id = sp.department_id
       LEFT JOIN courses c ON c.id = sp.course_id
       LEFT JOIN semesters s ON s.id = sp.semester_id
       LEFT JOIN careers car ON car.id = sp.primary_career_id
       LEFT JOIN institutions i ON i.id = sp.institution_id
       WHERE sp.user_id = ?`
    )
    .get(studentId) as Record<string, unknown> | undefined;

  const skillDna = buildStudentSkillDna(studentId);
  const primaryCareerId = (profile?.primary_career_id as string) || 'car-data-analytics';
  const gapAnalysis = buildCareerGapAnalysis(studentId, primaryCareerId);
  let roadmap = getRoadmapForStudent(studentId, primaryCareerId);
  if (!roadmap) {
    roadmap = generatePersonalizedRoadmap(studentId, primaryCareerId);
  }

  const completedAssessments = db
    .prepare(
      `SELECT id, career_id, skill_ids_json, score_percentage, completed_at
       FROM assessments WHERE student_id = ? AND status = 'completed' ORDER BY completed_at DESC LIMIT 5`
    )
    .all(studentId) as Array<Record<string, unknown>>;

  const pendingTasks = (roadmap?.tasks || []).filter((t: Record<string, unknown>) => !t.is_completed).slice(0, 5);

  const recommendedActions: Array<{ title: string; description: string; route: string; priority: 'high' | 'medium' }> = [];
  if (skillDna.summary.unverifiedCount > 0) {
    recommendedActions.push({
      title: `Assess ${skillDna.summary.unverifiedCount} unverified self-declared skill(s)`,
      description: 'Resume or manual claims do not count toward career readiness until assessed or verified.',
      route: '/student/assessments',
      priority: 'high',
    });
  }
  if (gapAnalysis && gapAnalysis.missingSkills.length > 0) {
    recommendedActions.push({
      title: `Close critical gap: ${gapAnalysis.missingSkills[0].skillName}`,
      description: gapAnalysis.missingSkills[0].reason,
      route: '/student/roadmap',
      priority: 'high',
    });
  }
  if (skillDna.summary.assessedOnlyCount > 0) {
    recommendedActions.push({
      title: 'Submit project evidence for mentor verification',
      description: 'Convert assessed skills into employer-grade verified competencies.',
      route: '/student/verification',
      priority: 'medium',
    });
  }
  if (!profile?.resume_filename) {
    recommendedActions.push({
      title: 'Upload your PDF resume for AI gap detection',
      description: 'Check missing portfolio sections and map resume skills to the SkillDNA library.',
      route: '/student/profile',
      priority: 'medium',
    });
  }

  res.json({
    profile: {
      ...profile,
      interestCareerIds: parseJson(profile?.interest_career_ids_json as string, []),
    },
    metrics: {
      overallSkillDevelopment: skillDna.summary.overallSkillDevelopment,
      verifiedSkillsCount: skillDna.summary.verifiedCount,
      assessedOnlyCount: skillDna.summary.assessedOnlyCount,
      unverifiedSkillsCount: skillDna.summary.unverifiedCount,
      careerReadinessPercentage: gapAnalysis?.readinessPercentage ?? 0,
      completedAssessmentsCount: completedAssessments.length,
      roadmapProgressPercentage: roadmap?.progressPercentage ?? 0,
    },
    skillDnaSummary: skillDna.summary,
    topSkills: skillDna.skills.slice(0, 8),
    gapHighlights: gapAnalysis?.priorityImprovements.slice(0, 4) || [],
    currentLearningTasks: pendingTasks,
    upcomingMilestones: (roadmap?.milestones || []).slice(0, 3),
    recentAssessments: completedAssessments.map((a) => ({
      ...a,
      skillIds: parseJson(a.skill_ids_json as string, []),
    })),
    recommendedActions,
  });
});

router.get('/profile', (req: AuthedRequest, res) => {
  const studentId = req.user!.userId;
  const profile = db
    .prepare(
      `SELECT sp.*, u.full_name, u.email, i.name as institution_name,
              d.name as department_name, c.name as course_name, s.label as semester_label
       FROM student_profiles sp
       JOIN users u ON u.id = sp.user_id
       JOIN institutions i ON i.id = sp.institution_id
       LEFT JOIN departments d ON d.id = sp.department_id
       LEFT JOIN courses c ON c.id = sp.course_id
       LEFT JOIN semesters s ON s.id = sp.semester_id
       WHERE sp.user_id = ?`
    )
    .get(studentId) as Record<string, unknown> | undefined;

  const departments = db
    .prepare('SELECT id, name, code FROM departments WHERE institution_id = ?')
    .all(req.user!.institutionId);
  const courses = db
    .prepare('SELECT id, name, code, department_id FROM courses WHERE institution_id = ?')
    .all(req.user!.institutionId);
  const semesters = db
    .prepare('SELECT id, label, number, course_id FROM semesters WHERE institution_id = ?')
    .all(req.user!.institutionId);

  const skills = db
    .prepare(
      `SELECT ss.*, s.name, s.category, s.is_soft_skill
       FROM student_skills ss
       JOIN skills s ON s.id = ss.skill_id
       WHERE ss.student_id = ?
       ORDER BY s.name`
    )
    .all(studentId);

  res.json({
    profile: profile
      ? {
          ...profile,
          interestCareerIds: parseJson(profile.interest_career_ids_json as string, []),
          education: parseJson(profile.education_json as string, []),
          certifications: parseJson(profile.certifications_json as string, []),
          experience: parseJson(profile.experience_json as string, []),
          resumeExtracted: parseJson(profile.resume_extracted_json as string, null),
        }
      : null,
    academicsOptions: { departments, courses, semesters },
    skills,
  });
});

router.put('/profile', (req: AuthedRequest, res) => {
  const schema = z.object({
    fullName: z.string().min(2).optional(),
    departmentId: z.string().nullable().optional(),
    courseId: z.string().nullable().optional(),
    semesterId: z.string().nullable().optional(),
    enrollmentNumber: z.string().optional(),
    cgpa: z.number().min(0).max(10).optional(),
    phone: z.string().optional(),
    bio: z.string().optional(),
    location: z.string().optional(),
    githubUrl: z.string().optional(),
    linkedinUrl: z.string().optional(),
    portfolioUrl: z.string().optional(),
    primaryCareerId: z.string().optional(),
    interestCareerIds: z.array(z.string()).optional(),
    weeklyHoursAvailable: z.number().min(1).max(60).optional(),
    education: z.array(z.record(z.unknown())).optional(),
    certifications: z.array(z.record(z.unknown())).optional(),
    experience: z.array(z.record(z.unknown())).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile data', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const studentId = req.user!.userId;
  const now = new Date().toISOString();

  if (d.fullName) {
    db.prepare('UPDATE users SET full_name = ? WHERE id = ?').run(d.fullName, studentId);
  }

  const current = db.prepare('SELECT * FROM student_profiles WHERE user_id = ?').get(studentId) as Record<
    string,
    unknown
  >;

  db.prepare(
    `UPDATE student_profiles SET
      department_id = ?, course_id = ?, semester_id = ?, enrollment_number = ?, cgpa = ?,
      phone = ?, bio = ?, location = ?, github_url = ?, linkedin_url = ?, portfolio_url = ?,
      primary_career_id = ?, interest_career_ids_json = ?, weekly_hours_available = ?,
      education_json = ?, certifications_json = ?, experience_json = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(
    (d.departmentId !== undefined ? d.departmentId : current.department_id) as string | null,
    (d.courseId !== undefined ? d.courseId : current.course_id) as string | null,
    (d.semesterId !== undefined ? d.semesterId : current.semester_id) as string | null,
    (d.enrollmentNumber !== undefined ? d.enrollmentNumber : current.enrollment_number) as string | null,
    Number(d.cgpa !== undefined ? d.cgpa : current.cgpa || 0),
    (d.phone !== undefined ? d.phone : current.phone) as string | null,
    (d.bio !== undefined ? d.bio : current.bio) as string | null,
    (d.location !== undefined ? d.location : current.location) as string | null,
    (d.githubUrl !== undefined ? d.githubUrl : current.github_url) as string | null,
    (d.linkedinUrl !== undefined ? d.linkedinUrl : current.linkedin_url) as string | null,
    (d.portfolioUrl !== undefined ? d.portfolioUrl : current.portfolio_url) as string | null,
    (d.primaryCareerId !== undefined ? d.primaryCareerId : current.primary_career_id) as string | null,
    d.interestCareerIds !== undefined ? toJson(d.interestCareerIds) : String(current.interest_career_ids_json || '[]'),
    Number(d.weeklyHoursAvailable !== undefined ? d.weeklyHoursAvailable : current.weekly_hours_available || 12),
    d.education !== undefined ? toJson(d.education) : String(current.education_json || '[]'),
    d.certifications !== undefined ? toJson(d.certifications) : String(current.certifications_json || '[]'),
    d.experience !== undefined ? toJson(d.experience) : String(current.experience_json || '[]'),
    now,
    studentId
  );

  // If career goal or weekly hours changed, adapt roadmap automatically
  const targetCareerId = d.primaryCareerId || (current.primary_career_id as string);
  if ((d.primaryCareerId || d.weeklyHoursAvailable) && targetCareerId) {
    generatePersonalizedRoadmap(studentId, targetCareerId, d.weeklyHoursAvailable);
  }

  res.json({ message: 'Profile saved successfully' });
});

router.post('/resume', uploadMemory.single('resume'), async (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please upload a PDF resume file' });
    return;
  }

  const studentId = req.user!.userId;
  const analysis = await analyzeResumeBuffer(req.file.buffer, req.file.originalname);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE student_profiles
     SET resume_filename = ?, resume_extracted_json = ?, resume_uploaded_at = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(req.file.originalname, toJson(analysis), now, now, studentId);

  // Add newly extracted skills STRICTLY as self_declared / unverified (NEVER verified!)
  for (const det of analysis.detectedSkills) {
    const existing = db
      .prepare('SELECT id FROM student_skills WHERE student_id = ? AND skill_id = ?')
      .get(studentId, det.skillId);
    if (!existing) {
      db.prepare(
        `INSERT INTO student_skills
         (id, student_id, skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status, source, updated_at)
         VALUES (?, ?, ?, ?, 0, 0, 'self_declared', 'resume', ?)`
      ).run(crypto.randomUUID(), studentId, det.skillId, det.suggestedClaimedLevel, now);

      db.prepare(
        `INSERT INTO skill_history (id, student_id, skill_id, event_type, score, details_json, created_at)
         VALUES (?, ?, ?, 'claimed', ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        studentId,
        det.skillId,
        det.suggestedClaimedLevel,
        toJson({ source: 'resume_extraction', verified: false, filename: req.file.originalname }),
        now
      );
    }
  }

  res.json({
    message: 'Resume analyzed. Extracted skills added as unverified claims.',
    analysis,
  });
});

router.post('/skills', (req: AuthedRequest, res) => {
  const schema = z.object({
    skillId: z.string(),
    claimedProficiency: z.number().int().min(1).max(5),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid skillId and claimedProficiency (1-5) required' });
    return;
  }

  const studentId = req.user!.userId;
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id, verification_status FROM student_skills WHERE student_id = ? AND skill_id = ?')
    .get(studentId, parsed.data.skillId) as { id: string; verification_status: string } | undefined;

  if (existing) {
    db.prepare('UPDATE student_skills SET claimed_proficiency = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.claimedProficiency,
      now,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO student_skills
       (id, student_id, skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status, source, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 'self_declared', 'manual', ?)`
    ).run(crypto.randomUUID(), studentId, parsed.data.skillId, parsed.data.claimedProficiency, now);
  }

  res.json({ message: 'Skill saved as self-declared claim' });
});

router.delete('/skills/:skillId', (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM student_skills WHERE student_id = ? AND skill_id = ?').run(
    req.user!.userId,
    String(req.params.skillId)
  );
  res.json({ message: 'Skill removed from profile' });
});

router.get('/skill-dna', (req: AuthedRequest, res) => {
  res.json(buildStudentSkillDna(req.user!.userId));
});

router.get('/gap-analysis', (req: AuthedRequest, res) => {
  const studentId = req.user!.userId;
  const profile = db
    .prepare('SELECT primary_career_id FROM student_profiles WHERE user_id = ?')
    .get(studentId) as { primary_career_id: string } | undefined;
  const careerId = (req.query.careerId as string) || profile?.primary_career_id || 'car-data-analytics';
  const analysis = buildCareerGapAnalysis(studentId, careerId);
  if (!analysis) {
    res.status(404).json({ error: 'Career not found' });
    return;
  }
  res.json(analysis);
});

router.get('/roadmap', (req: AuthedRequest, res) => {
  const studentId = req.user!.userId;
  const profile = db
    .prepare('SELECT primary_career_id, weekly_hours_available FROM student_profiles WHERE user_id = ?')
    .get(studentId) as { primary_career_id: string; weekly_hours_available: number } | undefined;
  const careerId = (req.query.careerId as string) || profile?.primary_career_id || 'car-data-analytics';
  let roadmap = getRoadmapForStudent(studentId, careerId);
  if (!roadmap) {
    roadmap = generatePersonalizedRoadmap(studentId, careerId, profile?.weekly_hours_available || 12);
  }
  res.json({ roadmap });
});

router.post('/roadmap/generate', (req: AuthedRequest, res) => {
  const studentId = req.user!.userId;
  const profile = db
    .prepare('SELECT primary_career_id, weekly_hours_available FROM student_profiles WHERE user_id = ?')
    .get(studentId) as { primary_career_id: string; weekly_hours_available: number } | undefined;
  const careerId = req.body.careerId || profile?.primary_career_id || 'car-data-analytics';
  const weeklyHours = Number(req.body.weeklyHours) || profile?.weekly_hours_available || 12;

  const roadmap = generatePersonalizedRoadmap(studentId, careerId, weeklyHours);
  createNotification({
    userId: studentId,
    type: 'roadmap',
    title: 'Personalized Roadmap Regenerated',
    message: 'Your learning pathway has been adapted to your latest skill gaps and available hours.',
    link: '/student/roadmap',
  });
  res.json({ roadmap });
});

router.patch('/roadmap/tasks/:taskId', (req: AuthedRequest, res) => {
  const schema = z.object({
    isCompleted: z.boolean().optional(),
    submissionNotes: z.string().optional(),
    submissionUrl: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task update' });
    return;
  }

  const task = db
    .prepare('SELECT * FROM roadmap_tasks WHERE id = ? AND student_id = ?')
    .get(String(req.params.taskId), req.user!.userId) as Record<string, unknown> | undefined;
  if (!task) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  const isComp = parsed.data.isCompleted !== undefined ? (parsed.data.isCompleted ? 1 : 0) : Number(task.is_completed);
  const completedAt = isComp ? new Date().toISOString() : null;

  db.prepare(
    `UPDATE roadmap_tasks
     SET is_completed = ?, submission_notes = COALESCE(?, submission_notes), submission_url = COALESCE(?, submission_url), completed_at = ?
     WHERE id = ? AND student_id = ?`
  ).run(
    isComp,
    parsed.data.submissionNotes ?? null,
    parsed.data.submissionUrl ?? null,
    completedAt,
    String(req.params.taskId),
    req.user!.userId
  );

  if (parsed.data.isCompleted) {
    createNotification({
      userId: req.user!.userId,
      type: 'milestone',
      title: 'Roadmap Activity Completed',
      message: `Completed: ${task.title}`,
      link: '/student/roadmap',
    });
  }

  res.json({ message: 'Roadmap task updated' });
});

router.get('/projects', (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, c.name as career_name, u.full_name as reviewer_name
       FROM projects p
       LEFT JOIN careers c ON c.id = p.career_id
       LEFT JOIN users u ON u.id = p.reviewed_by
       WHERE p.student_id = ?
       ORDER BY p.created_at DESC`
    )
    .all(req.user!.userId) as Array<Record<string, unknown>>;

  res.json({
    projects: rows.map((r) => ({
      ...r,
      skillIds: parseJson(r.skill_ids_json as string, []),
    })),
  });
});

router.post(
  '/projects',
  uploadDisk.fields([
    { name: 'document', maxCount: 1 },
    { name: 'screenshot', maxCount: 1 },
  ]),
  (req: AuthedRequest, res) => {
    const { title, description, careerId, githubUrl, liveUrl } = req.body;
    let skillIds: string[] = [];
    try {
      skillIds = typeof req.body.skillIds === 'string' ? JSON.parse(req.body.skillIds) : req.body.skillIds || [];
    } catch {
      skillIds = [];
    }

    if (!title || !description) {
      res.status(400).json({ error: 'Project title and description are required' });
      return;
    }

    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const docPath = files.document?.[0] ? `/uploads/${files.document[0].filename}` : null;
    const screenPath = files.screenshot?.[0] ? `/uploads/${files.screenshot[0].filename}` : null;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO projects
       (id, student_id, institution_id, title, description, career_id, skill_ids_json, github_url, live_url, document_path, screenshot_path, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?)`
    ).run(
      id,
      req.user!.userId,
      req.user!.institutionId,
      title,
      description,
      careerId || null,
      toJson(skillIds),
      githubUrl || null,
      liveUrl || null,
      docPath,
      screenPath,
      now
    );

    // Notify assigned mentors
    const mentors = db
      .prepare('SELECT mentor_id FROM mentor_assignments WHERE student_id = ?')
      .all(req.user!.userId) as Array<{ mentor_id: string }>;
    for (const m of mentors) {
      createNotification({
        userId: m.mentor_id,
        type: 'assignment',
        title: 'New Project Submitted for Review',
        message: `${req.user!.fullName} submitted "${title}".`,
        link: '/mentor/reviews',
      });
    }

    res.status(201).json({ id, message: 'Project submitted for verification' });
  }
);

router.get('/evidences', (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT se.*, s.name as skill_name, p.title as project_title, u.full_name as reviewer_name
       FROM skill_evidences se
       JOIN skills s ON s.id = se.skill_id
       LEFT JOIN projects p ON p.id = se.project_id
       LEFT JOIN users u ON u.id = se.reviewer_id
       WHERE se.student_id = ?
       ORDER BY se.created_at DESC`
    )
    .all(req.user!.userId);
  res.json({ evidences: rows });
});

router.post('/evidences', uploadDisk.single('attachment'), (req: AuthedRequest, res) => {
  const { skillId, projectId, evidenceType, title, urlOrPath, description, claimedLevel } = req.body;
  const resolvedUrl = req.file ? `/uploads/${req.file.filename}` : urlOrPath;

  if (!skillId || !evidenceType || !title || !resolvedUrl) {
    res.status(400).json({ error: 'skillId, evidenceType, title, and proof link/file are required' });
    return;
  }

  const studentId = req.user!.userId;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const lvl = Math.min(5, Math.max(1, Number(claimedLevel) || 3));

  db.prepare(
    `INSERT INTO skill_evidences
     (id, student_id, skill_id, project_id, evidence_type, title, url_or_path, description, claimed_level, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(id, studentId, skillId, projectId || null, evidenceType, title, resolvedUrl, description || '', lvl, now);

  // Mark student skill as pending_verification (still NOT verified until mentor approves!)
  const existing = db
    .prepare('SELECT id, verification_status FROM student_skills WHERE student_id = ? AND skill_id = ?')
    .get(studentId, skillId) as { id: string; verification_status: string } | undefined;

  if (existing) {
    if (existing.verification_status !== 'verified') {
      db.prepare('UPDATE student_skills SET verification_status = ?, updated_at = ? WHERE id = ?').run(
        'pending_verification',
        now,
        existing.id
      );
    }
  } else {
    db.prepare(
      `INSERT INTO student_skills
       (id, student_id, skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status, source, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 'pending_verification', 'verification', ?)`
    ).run(crypto.randomUUID(), studentId, skillId, lvl, now);
  }

  db.prepare(
    `INSERT INTO skill_history (id, student_id, skill_id, event_type, score, details_json, reference_id, created_at)
     VALUES (?, ?, ?, 'evidence_submitted', ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), studentId, skillId, lvl, toJson({ title, evidenceType }), id, now);

  const mentors = db
    .prepare('SELECT mentor_id FROM mentor_assignments WHERE student_id = ?')
    .all(studentId) as Array<{ mentor_id: string }>;
  for (const m of mentors) {
    createNotification({
      userId: m.mentor_id,
      type: 'verification',
      title: 'Skill Proof Pending Verification',
      message: `${req.user!.fullName} submitted "${title}" for verification.`,
      link: '/mentor/reviews',
    });
  }

  res.status(201).json({ id, message: 'Evidence submitted for mentor verification' });
});

export default router;
