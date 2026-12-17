import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db, parseJson, toJson } from '../db/connection.js';
import { authenticate, AuthedRequest, requireRole } from '../middleware/auth.js';
import { buildCareerGapAnalysis, buildStudentSkillDna } from '../services/skillDnaService.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

router.get('/overview', (req: AuthedRequest, res) => {
  const instId = req.user!.institutionId;

  const institution = db.prepare('SELECT * FROM institutions WHERE id = ?').get(instId) as Record<string, unknown>;
  const students = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.is_active, sp.enrollment_number, sp.cgpa,
              sp.department_id, sp.course_id, sp.semester_id, sp.primary_career_id,
              d.name as department_name, c.name as course_name, s.label as semester_label,
              car.name as primary_career_name
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN departments d ON d.id = sp.department_id
       LEFT JOIN courses c ON c.id = sp.course_id
       LEFT JOIN semesters s ON s.id = sp.semester_id
       LEFT JOIN careers car ON car.id = sp.primary_career_id
       WHERE u.institution_id = ? AND u.role = 'student'
       ORDER BY u.full_name`
    )
    .all(instId) as Array<Record<string, unknown>>;

  const mentors = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, mp.department_id, mp.title, mp.specialization, d.name as department_name
       FROM users u
       JOIN mentor_profiles mp ON mp.user_id = u.id
       LEFT JOIN departments d ON d.id = mp.department_id
       WHERE u.institution_id = ? AND u.role = 'mentor'
       ORDER BY u.full_name`
    )
    .all(instId);

  const departments = db
    .prepare('SELECT * FROM departments WHERE institution_id = ? ORDER BY name')
    .all(instId);
  const courses = db
    .prepare('SELECT * FROM courses WHERE institution_id = ? ORDER BY name')
    .all(instId);
  const semesters = db
    .prepare('SELECT * FROM semesters WHERE institution_id = ? ORDER BY number')
    .all(instId);
  const assignments = db
    .prepare(
      `SELECT ma.*, m.full_name as mentor_name, s.full_name as student_name
       FROM mentor_assignments ma
       JOIN users m ON m.id = ma.mentor_id
       JOIN users s ON s.id = ma.student_id
       WHERE ma.institution_id = ?`
    )
    .all(instId);

  // Analytics strictly isolated to this institution
  const completedAssessments = db
    .prepare(
      `SELECT COUNT(*) as c FROM assessments a
       JOIN users u ON u.id = a.student_id
       WHERE u.institution_id = ? AND a.status = 'completed'`
    )
    .get(instId) as { c: number };

  const projectStats = db
    .prepare(
      `SELECT status, COUNT(*) as c FROM projects WHERE institution_id = ? GROUP BY status`
    )
    .all(instId) as Array<{ status: string; c: number }>;

  const evidenceStats = db
    .prepare(
      `SELECT se.status, COUNT(*) as c FROM skill_evidences se
       JOIN users u ON u.id = se.student_id
       WHERE u.institution_id = ?
       GROUP BY se.status`
    )
    .all(instId) as Array<{ status: string; c: number }>;

  // Student readiness & gap aggregation
  const gapCounter = new Map<string, number>();
  const deptAcc = new Map<string, { department: string; totalReadiness: number; count: number; verifiedCount: number }>();

  const enrichedStudents = students.map((st) => {
    const dna = buildStudentSkillDna(st.id as string);
    const gap = st.primary_career_id ? buildCareerGapAnalysis(st.id as string, st.primary_career_id as string) : null;
    const readiness = gap?.readinessPercentage ?? 0;

    gap?.missingSkills.forEach((m) => {
      gapCounter.set(m.skillName, (gapCounter.get(m.skillName) || 0) + 1);
    });
    gap?.weakSkills.forEach((w) => {
      gapCounter.set(w.skillName, (gapCounter.get(w.skillName) || 0) + 1);
    });

    const deptName = (st.department_name as string) || 'Unassigned';
    const dEntry = deptAcc.get(deptName) || { department: deptName, totalReadiness: 0, count: 0, verifiedCount: 0 };
    dEntry.totalReadiness += readiness;
    dEntry.count += 1;
    dEntry.verifiedCount += dna.summary.verifiedCount;
    deptAcc.set(deptName, dEntry);

    return {
      ...st,
      verifiedSkillsCount: dna.summary.verifiedCount,
      assessedSkillsCount: dna.summary.assessedOnlyCount + dna.summary.verifiedCount,
      overallSkillScore: dna.summary.overallSkillDevelopment,
      readinessPercentage: readiness,
      topGap: gap?.priorityImprovements[0]?.skillName || 'None',
    };
  });

  const commonSkillGaps = Array.from(gapCounter.entries())
    .map(([skillName, studentsWithGap]) => ({ skillName, studentsWithGap }))
    .sort((a, b) => b.studentsWithGap - a.studentsWithGap)
    .slice(0, 8);

  const departmentAnalytics = Array.from(deptAcc.values()).map((d) => ({
    department: d.department,
    studentCount: d.count,
    avgReadiness: d.count > 0 ? Math.round(d.totalReadiness / d.count) : 0,
    totalVerifiedSkills: d.verifiedCount,
  }));

  res.json({
    institution: {
      ...institution,
      settings: parseJson(institution?.settings_json as string, {}),
    },
    metrics: {
      totalStudents: students.length,
      totalMentors: mentors.length,
      totalDepartments: departments.length,
      completedAssessments: completedAssessments.c,
      avgCareerReadiness:
        enrichedStudents.length > 0
          ? Math.round(enrichedStudents.reduce((s, x) => s + x.readinessPercentage, 0) / enrichedStudents.length)
          : 0,
      verifiedEvidences: evidenceStats.find((e) => e.status === 'approved')?.c || 0,
      pendingEvidences: evidenceStats.find((e) => e.status === 'pending')?.c || 0,
    },
    analytics: {
      departmentAnalytics,
      commonSkillGaps,
      projectStats,
      evidenceStats,
    },
    students: enrichedStudents,
    mentors,
    departments,
    courses,
    semesters,
    assignments,
  });
});

router.post('/departments', (req: AuthedRequest, res) => {
  const schema = z.object({ name: z.string().min(2), code: z.string().min(2), headName: z.string().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Department name and code required' });
    return;
  }
  const id = `dept-${crypto.randomUUID().slice(0, 6)}`;
  db.prepare(
    `INSERT INTO departments (id, institution_id, name, code, head_name, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, req.user!.institutionId, parsed.data.name, parsed.data.code.toUpperCase(), parsed.data.headName || '', new Date().toISOString());
  res.status(201).json({ id, message: 'Department created' });
});

router.post('/courses', (req: AuthedRequest, res) => {
  const schema = z.object({
    departmentId: z.string(),
    name: z.string().min(2),
    code: z.string().min(2),
    degreeType: z.string().default('Undergraduate'),
    totalSemesters: z.number().int().min(1).max(12).default(8),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid course details required' });
    return;
  }
  const id = `crs-${crypto.randomUUID().slice(0, 6)}`;
  db.prepare(
    `INSERT INTO courses (id, institution_id, department_id, name, code, degree_type, total_semesters, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.user!.institutionId,
    parsed.data.departmentId,
    parsed.data.name,
    parsed.data.code.toUpperCase(),
    parsed.data.degreeType,
    parsed.data.totalSemesters,
    new Date().toISOString()
  );
  res.status(201).json({ id, message: 'Course created' });
});

router.post('/semesters', (req: AuthedRequest, res) => {
  const schema = z.object({
    courseId: z.string(),
    number: z.number().int().min(1).max(12),
    label: z.string().min(2),
    academicYear: z.string().min(4),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid semester details required' });
    return;
  }
  const id = `sem-${crypto.randomUUID().slice(0, 6)}`;
  db.prepare(
    `INSERT INTO semesters (id, institution_id, course_id, number, label, academic_year, is_active)
     VALUES (?, ?, ?, ?, ?, ?, 1)`
  ).run(id, req.user!.institutionId, parsed.data.courseId, parsed.data.number, parsed.data.label, parsed.data.academicYear);
  res.status(201).json({ id, message: 'Semester added' });
});

router.post('/users', (req: AuthedRequest, res) => {
  const schema = z.object({
    role: z.enum(['student', 'mentor']),
    fullName: z.string().min(2),
    email: z.string().email(),
    departmentId: z.string().optional(),
    courseId: z.string().optional(),
    semesterId: z.string().optional(),
    enrollmentNumber: z.string().optional(),
    title: z.string().optional(),
    specialization: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid user payload required' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(parsed.data.email);
  if (existing) {
    res.status(409).json({ error: 'Email already registered' });
    return;
  }

  const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync('SkillDNA@123', 10);

  db.prepare(
    `INSERT INTO users (id, institution_id, role, email, password_hash, full_name, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, req.user!.institutionId, parsed.data.role, parsed.data.email.toLowerCase(), hash, parsed.data.fullName, now);

  if (parsed.data.role === 'student') {
    db.prepare(
      `INSERT INTO student_profiles (user_id, institution_id, department_id, course_id, semester_id, enrollment_number, primary_career_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'car-data-analytics', ?)`
    ).run(
      id,
      req.user!.institutionId,
      parsed.data.departmentId || null,
      parsed.data.courseId || null,
      parsed.data.semesterId || null,
      parsed.data.enrollmentNumber || `ENR-${Date.now().toString().slice(-5)}`,
      now
    );
  } else {
    db.prepare(
      `INSERT INTO mentor_profiles (user_id, institution_id, department_id, title, specialization, bio)
       VALUES (?, ?, ?, ?, ?, '')`
    ).run(
      id,
      req.user!.institutionId,
      parsed.data.departmentId || null,
      parsed.data.title || 'Faculty Mentor',
      parsed.data.specialization || 'Career Readiness'
    );
  }

  res.status(201).json({ id, message: `${parsed.data.role} account created (default password: SkillDNA@123)` });
});

router.post('/assignments', (req: AuthedRequest, res) => {
  const schema = z.object({ mentorId: z.string(), studentId: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'mentorId and studentId required' });
    return;
  }

  // Enforce institution boundary on both mentor & student
  const mentor = db
    .prepare("SELECT id FROM users WHERE id = ? AND institution_id = ? AND role = 'mentor'")
    .get(parsed.data.mentorId, req.user!.institutionId);
  const student = db
    .prepare("SELECT id FROM users WHERE id = ? AND institution_id = ? AND role = 'student'")
    .get(parsed.data.studentId, req.user!.institutionId);

  if (!mentor || !student) {
    res.status(403).json({ error: 'Mentor and student must belong to your institution' });
    return;
  }

  db.prepare(
    `INSERT OR IGNORE INTO mentor_assignments (id, institution_id, mentor_id, student_id, assigned_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), req.user!.institutionId, parsed.data.mentorId, parsed.data.studentId, req.user!.userId, new Date().toISOString());

  res.status(201).json({ message: 'Student assigned to mentor' });
});

router.delete('/assignments/:id', (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM mentor_assignments WHERE id = ? AND institution_id = ?').run(
    String(req.params.id),
    req.user!.institutionId
  );
  res.json({ message: 'Assignment removed' });
});

router.put('/settings', (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().min(2).optional(),
    location: z.string().optional(),
    accreditation: z.string().optional(),
    settings: z.record(z.unknown()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid institution settings' });
    return;
  }

  const inst = db.prepare('SELECT * FROM institutions WHERE id = ?').get(req.user!.institutionId) as Record<
    string,
    unknown
  >;

  db.prepare(
    `UPDATE institutions SET name = ?, location = ?, accreditation = ?, settings_json = ? WHERE id = ?`
  ).run(
    parsed.data.name || String(inst.name),
    parsed.data.location ?? (inst.location as string | null),
    parsed.data.accreditation ?? (inst.accreditation as string | null),
    parsed.data.settings ? toJson(parsed.data.settings) : String(inst.settings_json || '{}'),
    req.user!.institutionId
  );

  res.json({ message: 'Institution settings saved' });
});

router.get('/export/csv', (req: AuthedRequest, res) => {
  const instId = req.user!.institutionId;
  const students = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, sp.enrollment_number, sp.cgpa,
              d.name as department_name, car.name as primary_career_name, sp.primary_career_id
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN departments d ON d.id = sp.department_id
       LEFT JOIN careers car ON car.id = sp.primary_career_id
       WHERE u.institution_id = ? AND u.role = 'student'
       ORDER BY u.full_name`
    )
    .all(instId) as Array<Record<string, unknown>>;

  const headers = ['Enrollment', 'Full Name', 'Email', 'Department', 'Target Career', 'CGPA', 'Verified Skills', 'Overall Skill Score %', 'Career Readiness %'];
  const lines = [headers.join(',')];

  for (const st of students) {
    const dna = buildStudentSkillDna(st.id as string);
    const gap = st.primary_career_id ? buildCareerGapAnalysis(st.id as string, st.primary_career_id as string) : null;
    const row = [
      st.enrollment_number || '',
      `"${String(st.full_name).replace(/"/g, '""')}"`,
      st.email,
      `"${String(st.department_name || '').replace(/"/g, '""')}"`,
      `"${String(st.primary_career_name || '').replace(/"/g, '""')}"`,
      st.cgpa ?? '',
      dna.summary.verifiedCount,
      dna.summary.overallSkillDevelopment,
      gap?.readinessPercentage ?? 0,
    ];
    lines.push(row.join(','));
  }

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="skilldna-institution-report.csv"');
  res.send(lines.join('\n'));
});

export default router;
