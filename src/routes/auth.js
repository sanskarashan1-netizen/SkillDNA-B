import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { Institution, StudentProfile, User } from '../models/index.js';
import { authenticate, signToken } from '../middleware/auth.js';

const router = Router();

router.get('/institutions', async (_req, res) => {
  const institutions = await Institution.find().sort({ name: 1 }).lean();
  res.json({ institutions });
});

router.post('/login', async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required' });
    return;
  }

  const user = await User.findOne({ email: parsed.data.email.toLowerCase() }).lean();
  if (!user || !bcrypt.compareSync(parsed.data.password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  if (!user.isActive) {
    res.status(403).json({ error: 'Your account is deactivated. Please contact your College Admin.' });
    return;
  }

  const inst = await Institution.findById(user.institutionId).lean();
  const token = signToken({
    userId: String(user._id),
    role: user.role,
    institutionId: String(user.institutionId),
    email: user.email,
    fullName: user.fullName,
  });

  res.json({
    token,
    user: {
      id: String(user._id),
      role: user.role,
      email: user.email,
      fullName: user.fullName,
      institutionId: String(user.institutionId),
      institutionName: inst?.name || 'SkillDNA Partner College',
    },
  });
});

router.post('/register', async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(100),
    email: z.string().email(),
    password: z.string().min(6),
    role: z.enum(['student', 'mentor', 'admin']).default('student'),
    institutionId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration details' });
    return;
  }

  const emailLower = parsed.data.email.toLowerCase();
  const exists = await User.findOne({ email: emailLower }).lean();
  if (exists) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  let inst = parsed.data.institutionId
    ? await Institution.findById(parsed.data.institutionId).lean()
    : await Institution.findOne({ code: 'APEX-TECH' }).lean();
  if (!inst) {
    inst = await Institution.findOne().lean();
  }
  if (!inst) {
    res.status(400).json({ error: 'No institution found' });
    return;
  }

  const passwordHash = bcrypt.hashSync(parsed.data.password, 10);
  const user = await User.create({
    institutionId: inst._id,
    role: parsed.data.role,
    fullName: parsed.data.fullName,
    email: emailLower,
    passwordHash,
    department: inst.departments?.[0] || 'Computer Science',
  });

  if (parsed.data.role === 'student') {
    await StudentProfile.create({
      userId: user._id,
      institutionId: inst._id,
      college: inst.name,
      department: inst.departments?.[0] || 'Computer Science',
      course: inst.courses?.[0] || 'B.Tech',
      semester: inst.semesters?.[4] || 'Semester 5',
    });
  }

  const token = signToken({
    userId: String(user._id),
    role: user.role,
    institutionId: String(inst._id),
    email: user.email,
    fullName: user.fullName,
  });

  res.status(201).json({
    token,
    user: {
      id: String(user._id),
      role: user.role,
      email: user.email,
      fullName: user.fullName,
      institutionId: String(inst._id),
      institutionName: inst.name,
    },
  });
});

router.get('/me', authenticate, async (req, res) => {
  const user = await User.findById(req.user.userId).lean();
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const inst = await Institution.findById(user.institutionId).lean();
  res.json({
    user: {
      id: String(user._id),
      role: user.role,
      email: user.email,
      fullName: user.fullName,
      institutionId: String(user.institutionId),
      institutionName: inst?.name || '',
    },
  });
});

export default router;
