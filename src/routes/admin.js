import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  AssessmentAttempt,
  Institution,
  MentorAssignment,
  StudentProfile,
  User,
} from '../models/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { buildGapAnalysis, getStudentSkillDna } from '../services/skillIntelligenceService.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

router.get('/dashboard', async (req, res) => {
  const instId = req.user.institutionId;

  const [institution, students, mentors, profiles, attempts, assignments] = await Promise.all([
    Institution.findById(instId).lean(),
    User.find({ institutionId: instId, role: 'student' }).sort({ fullName: 1 }).lean(),
    User.find({ institutionId: instId, role: 'mentor' }).sort({ fullName: 1 }).lean(),
    StudentProfile.find({ institutionId: instId }).populate('targetCareerId', 'title').lean(),
    AssessmentAttempt.find({ institutionId: instId }).lean(),
    MentorAssignment.find({ institutionId: instId })
      .populate('mentorId', 'fullName email')
      .populate('studentId', 'fullName email')
      .lean(),
  ]);

  const profMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const gapCounter = new Map();
  const deptMap = new Map();
  const careerCounter = new Map();
  const participatingStudents = new Set(attempts.map((a) => String(a.studentId)));

  const studentRows = await Promise.all(
    students.map(async (st) => {
      const p = profMap.get(String(st._id));
      const dept = p?.department || st.department || 'Computer Science';
      const careerTitle = p?.targetCareerId?.title || 'Unselected';
      careerCounter.set(careerTitle, (careerCounter.get(careerTitle) || 0) + 1);

      const [dna, gap] = await Promise.all([getStudentSkillDna(String(st._id)), buildGapAnalysis(String(st._id))]);
      const readiness = gap?.readinessPercentage ?? 0;

      for (const w of [...(gap?.weakSkills || []), ...(gap?.missingSkills || [])]) {
        gapCounter.set(w.skillName, (gapCounter.get(w.skillName) || 0) + 1);
      }

      const dEntry = deptMap.get(dept) || { department: dept, students: 0, totalReadiness: 0, totalAvgSkill: 0 };
      dEntry.students += 1;
      dEntry.totalReadiness += readiness;
      dEntry.totalAvgSkill += dna.summary.avgAssessedScore;
      deptMap.set(dept, dEntry);

      return {
        id: String(st._id),
        fullName: st.fullName,
        email: st.email,
        isActive: st.isActive,
        department: dept,
        course: p?.course || '',
        semester: p?.semester || '',
        targetCareer: careerTitle,
        assessedCount: dna.summary.assessedCount,
        verifiedCount: dna.summary.verifiedCount,
        avgScore: dna.summary.avgAssessedScore,
        readinessPercentage: readiness,
      };
    })
  );

  const departmentPerformance = Array.from(deptMap.values()).map((d) => ({
    department: d.department,
    studentCount: d.students,
    avgReadiness: d.students > 0 ? Math.round(d.totalReadiness / d.students) : 0,
    avgSkillScore: d.students > 0 ? Math.round(d.totalAvgSkill / d.students) : 0,
  }));

  const commonSkillGaps = Array.from(gapCounter.entries())
    .map(([skillName, count]) => ({ skillName, count }))
    .sort((a, b) => b.count - a.count);

  const careerDistribution = Array.from(careerCounter.entries()).map(([career, count]) => ({
    career,
    count,
  }));

  const overallSkillScore =
    studentRows.length > 0
      ? Math.round(studentRows.reduce((sum, s) => sum + s.avgScore, 0) / studentRows.length)
      : 0;

  res.json({
    institution,
    metrics: {
      totalStudents: students.length,
      totalMentors: mentors.length,
      assessmentParticipationPct:
        students.length > 0 ? Math.round((participatingStudents.size / students.length) * 100) : 0,
      totalAttempts: attempts.length,
      overallSkillScore,
    },
    departmentPerformance,
    commonSkillGaps,
    careerDistribution,
    students: studentRows,
    mentors: mentors.map((m) => ({
      id: String(m._id),
      fullName: m.fullName,
      email: m.email,
      department: m.department,
      specialization: m.specialization,
      isActive: m.isActive,
    })),
    assignments: assignments.map((a) => ({
      id: String(a._id),
      mentorId: String(a.mentorId?._id),
      mentorName: a.mentorId?.fullName || '',
      studentId: String(a.studentId?._id),
      studentName: a.studentId?.fullName || '',
    })),
  });
});

router.post('/students', async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2),
    email: z.string().email(),
    department: z.string().default('Computer Science'),
    course: z.string().default('B.Tech'),
    semester: z.string().default('Semester 5'),
    password: z.string().min(6).default('SkillDNA@123'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid student details required' });
    return;
  }

  const emailLower = parsed.data.email.toLowerCase();
  if (await User.findOne({ email: emailLower }).lean()) {
    res.status(409).json({ error: 'Email already registered' });
    return;
  }

  const inst = await Institution.findById(req.user.institutionId).lean();
  const user = await User.create({
    institutionId: req.user.institutionId,
    role: 'student',
    fullName: parsed.data.fullName,
    email: emailLower,
    passwordHash: bcrypt.hashSync(parsed.data.password, 10),
    department: parsed.data.department,
  });

  await StudentProfile.create({
    userId: user._id,
    institutionId: req.user.institutionId,
    college: inst?.name || '',
    department: parsed.data.department,
    course: parsed.data.course,
    semester: parsed.data.semester,
  });

  res.status(201).json({ id: String(user._id), message: 'Student account created' });
});

router.put('/students/:id', async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).optional(),
    department: z.string().optional(),
    course: z.string().optional(),
    semester: z.string().optional(),
    isActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid student update payload' });
    return;
  }

  const student = await User.findOne({
    _id: req.params.id,
    institutionId: req.user.institutionId,
    role: 'student',
  });
  if (!student) {
    res.status(404).json({ error: 'Student not found in your institution' });
    return;
  }

  if (parsed.data.fullName !== undefined) student.fullName = parsed.data.fullName;
  if (parsed.data.department !== undefined) student.department = parsed.data.department;
  if (parsed.data.isActive !== undefined) student.isActive = parsed.data.isActive;
  await student.save();

  const profile = await StudentProfile.findOne({ userId: student._id });
  if (profile) {
    if (parsed.data.department !== undefined) profile.department = parsed.data.department;
    if (parsed.data.course !== undefined) profile.course = parsed.data.course;
    if (parsed.data.semester !== undefined) profile.semester = parsed.data.semester;
    await profile.save();
  }

  res.json({ message: 'Student updated' });
});

router.post('/mentors', async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2),
    email: z.string().email(),
    department: z.string().default('Computer Science'),
    specialization: z.string().default('Career Mentoring'),
    password: z.string().min(6).default('SkillDNA@123'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid mentor details required' });
    return;
  }

  const emailLower = parsed.data.email.toLowerCase();
  if (await User.findOne({ email: emailLower }).lean()) {
    res.status(409).json({ error: 'Email already registered' });
    return;
  }

  const mentor = await User.create({
    institutionId: req.user.institutionId,
    role: 'mentor',
    fullName: parsed.data.fullName,
    email: emailLower,
    passwordHash: bcrypt.hashSync(parsed.data.password, 10),
    department: parsed.data.department,
    specialization: parsed.data.specialization,
  });

  res.status(201).json({ id: String(mentor._id), message: 'Mentor created' });
});

router.put('/mentors/:id', async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).optional(),
    department: z.string().optional(),
    specialization: z.string().optional(),
    isActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid mentor update payload' });
    return;
  }

  const mentor = await User.findOne({
    _id: req.params.id,
    institutionId: req.user.institutionId,
    role: 'mentor',
  });
  if (!mentor) {
    res.status(404).json({ error: 'Mentor not found in your institution' });
    return;
  }

  if (parsed.data.fullName !== undefined) mentor.fullName = parsed.data.fullName;
  if (parsed.data.department !== undefined) mentor.department = parsed.data.department;
  if (parsed.data.specialization !== undefined) mentor.specialization = parsed.data.specialization;
  if (parsed.data.isActive !== undefined) mentor.isActive = parsed.data.isActive;
  await mentor.save();

  res.json({ message: 'Mentor updated' });
});

router.post('/assignments', async (req, res) => {
  const schema = z.object({ mentorId: z.string(), studentId: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'mentorId and studentId required' });
    return;
  }

  const [mentor, student] = await Promise.all([
    User.findOne({ _id: parsed.data.mentorId, institutionId: req.user.institutionId, role: 'mentor' }).lean(),
    User.findOne({ _id: parsed.data.studentId, institutionId: req.user.institutionId, role: 'student' }).lean(),
  ]);
  if (!mentor || !student) {
    res.status(403).json({ error: 'Mentor and student must belong to your institution' });
    return;
  }

  await MentorAssignment.findOneAndUpdate(
    { mentorId: mentor._id, studentId: student._id },
    { institutionId: req.user.institutionId, mentorId: mentor._id, studentId: student._id, assignedBy: req.user.userId },
    { upsert: true, new: true }
  );

  res.status(201).json({ message: 'Student assigned to mentor' });
});

router.delete('/assignments/:id', async (req, res) => {
  await MentorAssignment.deleteOne({ _id: req.params.id, institutionId: req.user.institutionId });
  res.json({ message: 'Assignment removed' });
});

router.get('/export/csv', async (req, res) => {
  const instId = req.user.institutionId;
  const [students, profiles] = await Promise.all([
    User.find({ institutionId: instId, role: 'student' }).sort({ fullName: 1 }).lean(),
    StudentProfile.find({ institutionId: instId }).populate('targetCareerId', 'title').lean(),
  ]);
  const profMap = new Map(profiles.map((p) => [String(p.userId), p]));

  const lines = ['Full Name,Email,Department,Course,Semester,Target Career,Assessed Skills,Verified Skills,Avg Score %,Career Readiness %'];

  for (const st of students) {
    const p = profMap.get(String(st._id));
    const [dna, gap] = await Promise.all([getStudentSkillDna(String(st._id)), buildGapAnalysis(String(st._id))]);
    lines.push(
      [
        `"${st.fullName.replace(/"/g, '""')}"`,
        st.email,
        `"${(p?.department || st.department || '').replace(/"/g, '""')}"`,
        `"${(p?.course || '').replace(/"/g, '""')}"`,
        `"${(p?.semester || '').replace(/"/g, '""')}"`,
        `"${(p?.targetCareerId?.title || 'Unselected').replace(/"/g, '""')}"`,
        dna.summary.assessedCount,
        dna.summary.verifiedCount,
        dna.summary.avgAssessedScore,
        gap?.readinessPercentage ?? 0,
      ].join(',')
    );
  }

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="skilldna-college-report.csv"');
  res.send(lines.join('\n'));
});

export default router;
