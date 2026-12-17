import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, parseJson, toJson } from '../db/connection.js';
import { authenticate, AuthedRequest, signToken } from '../middleware/auth.js';
import { UserRole } from '../types/index.js';

const router = Router();

router.get('/institutions', (_req, res) => {
  const institutions = db
    .prepare('SELECT id, name, code, location FROM institutions ORDER BY name ASC')
    .all();
  res.json({ institutions });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required' });
    return;
  }

  const user = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
    .get(parsed.data.email) as
    | {
        id: string;
        institution_id: string;
        role: UserRole;
        email: string;
        password_hash: string;
        full_name: string;
        is_active: number;
        notification_prefs_json: string;
      }
    | undefined;

  if (!user || !bcrypt.compareSync(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  if (!user.is_active) {
    res.status(403).json({ error: 'Your account is deactivated. Contact your institution admin.' });
    return;
  }

  const inst = db
    .prepare('SELECT id, name, code FROM institutions WHERE id = ?')
    .get(user.institution_id) as { id: string; name: string; code: string } | undefined;

  const token = signToken({
    userId: user.id,
    role: user.role,
    institutionId: user.institution_id,
    email: user.email,
    fullName: user.full_name,
  });

  res.json({
    token,
    user: {
      id: user.id,
      role: user.role,
      email: user.email,
      fullName: user.full_name,
      institutionId: user.institution_id,
      institutionName: inst?.name || 'Apex Institute of Technology',
      notificationPrefs: parseJson(user.notification_prefs_json, {}),
    },
  });
});

const registerSchema = z.object({
  fullName: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(6),
  role: z.enum(['student', 'mentor', 'admin']).default('student'),
  institutionId: z.string().optional(),
});

router.post('/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration details', details: parsed.error.flatten() });
    return;
  }

  const { fullName, email, password, role } = parsed.data;
  const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const instId = parsed.data.institutionId || 'inst-apex';
  const inst = db.prepare('SELECT id, name FROM institutions WHERE id = ?').get(instId) as
    | { id: string; name: string }
    | undefined;
  if (!inst) {
    res.status(400).json({ error: 'Selected institution not found' });
    return;
  }

  const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync(password, 10);

  db.prepare(
    `INSERT INTO users (id, institution_id, role, email, password_hash, full_name, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(userId, inst.id, role, email.toLowerCase(), hash, fullName, now);

  if (role === 'student') {
    const dept = db
      .prepare('SELECT id FROM departments WHERE institution_id = ? LIMIT 1')
      .get(inst.id) as { id: string } | undefined;
    const course = db
      .prepare('SELECT id FROM courses WHERE institution_id = ? LIMIT 1')
      .get(inst.id) as { id: string } | undefined;
    const sem = db
      .prepare('SELECT id FROM semesters WHERE institution_id = ? LIMIT 1')
      .get(inst.id) as { id: string } | undefined;

    db.prepare(
      `INSERT INTO student_profiles
       (user_id, institution_id, department_id, course_id, semester_id, primary_career_id, weekly_hours_available, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 12, ?)`
    ).run(userId, inst.id, dept?.id || null, course?.id || null, sem?.id || null, 'car-data-analytics', now);
  } else if (role === 'mentor') {
    const dept = db
      .prepare('SELECT id FROM departments WHERE institution_id = ? LIMIT 1')
      .get(inst.id) as { id: string } | undefined;
    db.prepare(
      `INSERT INTO mentor_profiles (user_id, institution_id, department_id, title, specialization, bio)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(userId, inst.id, dept?.id || null, 'Career & Skill Mentor', 'Technical Readiness', '');
  }

  const token = signToken({
    userId,
    role,
    institutionId: inst.id,
    email: email.toLowerCase(),
    fullName,
  });

  res.status(201).json({
    token,
    user: {
      id: userId,
      role,
      email: email.toLowerCase(),
      fullName,
      institutionId: inst.id,
      institutionName: inst.name,
      notificationPrefs: {
        assessment: true,
        assignment: true,
        milestone: true,
        mentor_feedback: true,
        verification: true,
        roadmap: true,
        achievement: true,
      },
    },
  });
});

router.get('/me', authenticate, (req: AuthedRequest, res) => {
  const user = db
    .prepare(
      `SELECT u.id, u.role, u.email, u.full_name, u.institution_id, u.notification_prefs_json, u.created_at,
              i.name as institution_name, i.code as institution_code
       FROM users u
       JOIN institutions i ON i.id = u.institution_id
       WHERE u.id = ?`
    )
    .get(req.user!.userId) as Record<string, unknown> | undefined;

  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  res.json({
    user: {
      id: user.id,
      role: user.role,
      email: user.email,
      fullName: user.full_name,
      institutionId: user.institution_id,
      institutionName: user.institution_name,
      institutionCode: user.institution_code,
      notificationPrefs: parseJson(user.notification_prefs_json as string, {}),
      createdAt: user.created_at,
    },
  });
});

router.put('/settings', authenticate, (req: AuthedRequest, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(100).optional(),
    notificationPrefs: z.record(z.boolean()).optional(),
    newPassword: z.string().min(6).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings payload' });
    return;
  }

  if (parsed.data.fullName) {
    db.prepare('UPDATE users SET full_name = ? WHERE id = ?').run(parsed.data.fullName, req.user!.userId);
  }
  if (parsed.data.notificationPrefs) {
    db.prepare('UPDATE users SET notification_prefs_json = ? WHERE id = ?').run(
      toJson(parsed.data.notificationPrefs),
      req.user!.userId
    );
  }
  if (parsed.data.newPassword) {
    const hash = bcrypt.hashSync(parsed.data.newPassword, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user!.userId);
  }

  res.json({ message: 'Account settings updated' });
});

export default router;
