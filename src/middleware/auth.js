import jwt from 'jsonwebtoken';
import { MentorAssignment, User } from '../models/index.js';

const JWT_SECRET = process.env.JWT_SECRET || 'skilldna-dev-secret-change-in-production';

export function signToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const token = header.slice(7);
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await User.findById(decoded.userId).lean();
    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Account inactive or not found' });
      return;
    }

    req.user = {
      userId: String(user._id),
      role: user.role,
      institutionId: String(user.institutionId),
      email: user.email,
      fullName: user.fullName,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: `Access denied. Required role: ${roles.join(' or ')}` });
      return;
    }
    next();
  };
}

export async function assertMentorAccess(mentorId, studentId, institutionId) {
  const assignment = await MentorAssignment.findOne({
    mentorId,
    studentId,
    institutionId,
  }).lean();
  if (!assignment) return false;
  const student = await User.findOne({ _id: studentId, institutionId, role: 'student' }).lean();
  return Boolean(student);
}
