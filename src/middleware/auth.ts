import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AuthPayload, UserRole } from '../types/index.js';
import { db } from '../db/connection.js';

const JWT_SECRET = process.env.JWT_SECRET || 'skilldna-dev-secret-change-in-production';

export interface AuthedRequest extends Request {
  user?: AuthPayload;
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export function authenticate(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
    const row = db
      .prepare('SELECT id, role, institution_id, email, full_name, is_active FROM users WHERE id = ?')
      .get(decoded.userId) as
      | { id: string; role: UserRole; institution_id: string; email: string; full_name: string; is_active: number }
      | undefined;
    if (!row || !row.is_active) {
      res.status(401).json({ error: 'User account inactive or not found' });
      return;
    }
    req.user = {
      userId: row.id,
      role: row.role,
      institutionId: row.institution_id,
      email: row.email,
      fullName: row.full_name,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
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

export function assertMentorAccessToStudent(mentorId: string, studentId: string, institutionId: string): boolean {
  const assignment = db
    .prepare(
      `SELECT ma.id FROM mentor_assignments ma
       JOIN users u ON u.id = ma.student_id
       WHERE ma.mentor_id = ? AND ma.student_id = ? AND ma.institution_id = ? AND u.institution_id = ?`
    )
    .get(mentorId, studentId, institutionId, institutionId);
  return Boolean(assignment);
}
