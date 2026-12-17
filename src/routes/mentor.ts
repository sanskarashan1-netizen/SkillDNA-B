import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, parseJson, toJson } from '../db/connection.js';
import { assertMentorAccessToStudent, authenticate, AuthedRequest, requireRole } from '../middleware/auth.js';
import { buildCareerGapAnalysis, buildStudentSkillDna } from '../services/skillDnaService.js';
import { generatePersonalizedRoadmap, getRoadmapForStudent } from '../services/roadmapEngine.js';
import { createNotification } from '../services/notificationService.js';

const router = Router();
router.use(authenticate, requireRole('mentor'));

router.get('/overview', (req: AuthedRequest, res) => {
  const mentorId = req.user!.userId;
  const instId = req.user!.institutionId;

  const assignedStudents = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, sp.enrollment_number, sp.primary_career_id,
              car.name as primary_career_name, d.name as department_name
       FROM mentor_assignments ma
       JOIN users u ON u.id = ma.student_id
       JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN careers car ON car.id = sp.primary_career_id
       LEFT JOIN departments d ON d.id = sp.department_id
       WHERE ma.mentor_id = ? AND ma.institution_id = ? AND u.institution_id = ?
       ORDER BY u.full_name`
    )
    .all(mentorId, instId, instId) as Array<Record<string, unknown>>;

  const pendingEvidences = db
    .prepare(
      `SELECT COUNT(*) as c FROM skill_evidences se
       JOIN mentor_assignments ma ON ma.student_id = se.student_id
       WHERE ma.mentor_id = ? AND ma.institution_id = ? AND se.status = 'pending'`
    )
    .get(mentorId, instId) as { c: number };

  const pendingProjects = db
    .prepare(
      `SELECT COUNT(*) as c FROM projects p
       JOIN mentor_assignments ma ON ma.student_id = p.student_id
       WHERE ma.mentor_id = ? AND ma.institution_id = ? AND p.status IN ('submitted', 'under_review')`
    )
    .get(mentorId, instId) as { c: number };

  const enrichedStudents = assignedStudents.map((st) => {
    const dna = buildStudentSkillDna(st.id as string);
    const gap = st.primary_career_id ? buildCareerGapAnalysis(st.id as string, st.primary_career_id as string) : null;
    const roadmap = st.primary_career_id ? getRoadmapForStudent(st.id as string, st.primary_career_id as string) : null;
    return {
      ...st,
      verifiedSkillsCount: dna.summary.verifiedCount,
      assessedSkillsCount: dna.summary.assessedOnlyCount + dna.summary.verifiedCount,
      weakSkillsCount: dna.weakSkills.length,
      careerReadinessPercentage: gap?.readinessPercentage ?? 0,
      roadmapProgressPercentage: roadmap?.progressPercentage ?? 0,
    };
  });

  res.json({
    metrics: {
      assignedStudentsCount: enrichedStudents.length,
      pendingEvidencesCount: pendingEvidences.c,
      pendingProjectsCount: pendingProjects.c,
      avgReadiness:
        enrichedStudents.length > 0
          ? Math.round(
              enrichedStudents.reduce((s, st) => s + Number(st.careerReadinessPercentage), 0) /
                enrichedStudents.length
            )
          : 0,
    },
    students: enrichedStudents,
  });
});

router.get('/students/:studentId', (req: AuthedRequest, res) => {
  const studentId = String(req.params.studentId);
  if (!assertMentorAccessToStudent(req.user!.userId, studentId, req.user!.institutionId)) {
    res.status(403).json({ error: 'Access denied: student is not assigned to you' });
    return;
  }

  const profile = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, sp.*, d.name as department_name, c.name as course_name,
              s.label as semester_label, car.name as primary_career_name
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN departments d ON d.id = sp.department_id
       LEFT JOIN courses c ON c.id = sp.course_id
       LEFT JOIN semesters s ON s.id = sp.semester_id
       LEFT JOIN careers car ON car.id = sp.primary_career_id
       WHERE u.id = ? AND u.institution_id = ?`
    )
    .get(studentId, req.user!.institutionId) as Record<string, unknown> | undefined;

  if (!profile) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }

  const skillDna = buildStudentSkillDna(studentId);
  const gapAnalysis = profile.primary_career_id
    ? buildCareerGapAnalysis(studentId, profile.primary_career_id as string)
    : null;
  const roadmap = profile.primary_career_id
    ? getRoadmapForStudent(studentId, profile.primary_career_id as string)
    : null;

  const assessments = db
    .prepare(
      `SELECT id, career_id, skill_ids_json, score_percentage, determined_proficiencies_json, weak_areas_json, completed_at
       FROM assessments WHERE student_id = ? AND status = 'completed' ORDER BY completed_at DESC`
    )
    .all(studentId) as Array<Record<string, unknown>>;

  const projects = db
    .prepare('SELECT * FROM projects WHERE student_id = ? ORDER BY created_at DESC')
    .all(studentId) as Array<Record<string, unknown>>;

  res.json({
    profile: {
      ...profile,
      education: parseJson(profile.education_json as string, []),
      certifications: parseJson(profile.certifications_json as string, []),
      experience: parseJson(profile.experience_json as string, []),
    },
    skillDna,
    gapAnalysis,
    roadmap,
    assessments: assessments.map((a) => ({
      ...a,
      skillIds: parseJson(a.skill_ids_json as string, []),
      weakAreas: parseJson(a.weak_areas_json as string, []),
    })),
    projects: projects.map((p) => ({
      ...p,
      skillIds: parseJson(p.skill_ids_json as string, []),
    })),
  });
});

router.get('/reviews', (req: AuthedRequest, res) => {
  const mentorId = req.user!.userId;
  const instId = req.user!.institutionId;

  const projects = db
    .prepare(
      `SELECT p.*, u.full_name as student_name, u.email as student_email, c.name as career_name
       FROM projects p
       JOIN mentor_assignments ma ON ma.student_id = p.student_id
       JOIN users u ON u.id = p.student_id
       LEFT JOIN careers c ON c.id = p.career_id
       WHERE ma.mentor_id = ? AND ma.institution_id = ?
       ORDER BY p.created_at DESC`
    )
    .all(mentorId, instId) as Array<Record<string, unknown>>;

  const evidences = db
    .prepare(
      `SELECT se.*, u.full_name as student_name, s.name as skill_name, p.title as project_title
       FROM skill_evidences se
       JOIN mentor_assignments ma ON ma.student_id = se.student_id
       JOIN users u ON u.id = se.student_id
       JOIN skills s ON s.id = se.skill_id
       LEFT JOIN projects p ON p.id = se.project_id
       WHERE ma.mentor_id = ? AND ma.institution_id = ?
       ORDER BY se.created_at DESC`
    )
    .all(mentorId, instId);

  res.json({
    projects: projects.map((p) => ({
      ...p,
      skillIds: parseJson(p.skill_ids_json as string, []),
    })),
    evidences,
  });
});

router.post('/projects/:projectId/review', (req: AuthedRequest, res) => {
  const schema = z.object({
    status: z.enum(['verified', 'changes_requested', 'rejected']),
    feedback: z.string().min(3),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid status and feedback required' });
    return;
  }

  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(String(req.params.projectId)) as
    | { id: string; student_id: string; title: string }
    | undefined;
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  if (!assertMentorAccessToStudent(req.user!.userId, project.student_id, req.user!.institutionId)) {
    res.status(403).json({ error: 'Access denied: student is not assigned to you' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE projects SET status = ?, mentor_feedback = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`
  ).run(parsed.data.status, parsed.data.feedback, req.user!.userId, now, project.id);

  createNotification({
    userId: project.student_id,
    type: 'mentor_feedback',
    title: `Project Review: ${project.title}`,
    message: `Status: ${parsed.data.status.replace('_', ' ')} — ${parsed.data.feedback}`,
    link: '/student/projects',
  });

  res.json({ message: 'Project review submitted' });
});

router.post('/evidences/:evidenceId/review', (req: AuthedRequest, res) => {
  const schema = z.object({
    decision: z.enum(['approved', 'rejected']),
    verifiedLevel: z.number().int().min(1).max(5).optional(),
    notes: z.string().min(2),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Decision and review notes are required' });
    return;
  }

  const ev = db.prepare('SELECT * FROM skill_evidences WHERE id = ?').get(String(req.params.evidenceId)) as
    | { id: string; student_id: string; skill_id: string; title: string; claimed_level: number }
    | undefined;
  if (!ev) {
    res.status(404).json({ error: 'Evidence record not found' });
    return;
  }

  if (!assertMentorAccessToStudent(req.user!.userId, ev.student_id, req.user!.institutionId)) {
    res.status(403).json({ error: 'Access denied: student is not assigned to you' });
    return;
  }

  const now = new Date().toISOString();
  const verifiedLvl = parsed.data.decision === 'approved' ? parsed.data.verifiedLevel || ev.claimed_level : 0;

  db.prepare(
    `UPDATE skill_evidences
     SET status = ?, reviewer_id = ?, reviewer_notes = ?, verified_level = ?, reviewed_at = ?
     WHERE id = ?`
  ).run(parsed.data.decision, req.user!.userId, parsed.data.notes, verifiedLvl, now, ev.id);

  const existingSS = db
    .prepare('SELECT id, assessed_proficiency FROM student_skills WHERE student_id = ? AND skill_id = ?')
    .get(ev.student_id, ev.skill_id) as { id: string; assessed_proficiency: number } | undefined;

  if (parsed.data.decision === 'approved') {
    if (existingSS) {
      db.prepare(
        `UPDATE student_skills
         SET verified_proficiency = MAX(verified_proficiency, ?), verification_status = 'verified', last_verified_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(verifiedLvl, now, now, existingSS.id);
    } else {
      db.prepare(
        `INSERT INTO student_skills
         (id, student_id, skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status, source, last_verified_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, 'verified', 'verification', ?, ?)`
      ).run(crypto.randomUUID(), ev.student_id, ev.skill_id, verifiedLvl, verifiedLvl, now, now);
    }

    db.prepare(
      `INSERT INTO skill_history (id, student_id, skill_id, event_type, score, details_json, reference_id, created_at)
       VALUES (?, ?, ?, 'verified', ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      ev.student_id,
      ev.skill_id,
      verifiedLvl,
      toJson({ mentor: req.user!.fullName, notes: parsed.data.notes }),
      ev.id,
      now
    );

    const sp = db
      .prepare('SELECT primary_career_id, weekly_hours_available FROM student_profiles WHERE user_id = ?')
      .get(ev.student_id) as { primary_career_id: string; weekly_hours_available: number } | undefined;
    if (sp?.primary_career_id) {
      generatePersonalizedRoadmap(ev.student_id, sp.primary_career_id, sp.weekly_hours_available);
    }
  } else if (existingSS) {
    const nextStatus = existingSS.assessed_proficiency > 0 ? 'assessed' : 'rejected';
    db.prepare('UPDATE student_skills SET verification_status = ?, updated_at = ? WHERE id = ?').run(
      nextStatus,
      now,
      existingSS.id
    );
  }

  const skill = db.prepare('SELECT name FROM skills WHERE id = ?').get(ev.skill_id) as { name: string } | undefined;
  createNotification({
    userId: ev.student_id,
    type: 'verification',
    title: `Evidence ${parsed.data.decision === 'approved' ? 'Verified' : 'Rejected'}: ${skill?.name || 'Skill'}`,
    message: `${req.user!.fullName}: ${parsed.data.notes}`,
    link: '/student/verification',
  });

  res.json({ message: `Skill evidence ${parsed.data.decision}` });
});

export default router;
