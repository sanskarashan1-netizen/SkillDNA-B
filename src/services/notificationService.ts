import { db, parseJson } from '../db/connection.js';
import crypto from 'node:crypto';

export function createNotification(params: {
  userId: string;
  type: 'assessment' | 'assignment' | 'milestone' | 'mentor_feedback' | 'verification' | 'roadmap' | 'achievement';
  title: string;
  message: string;
  link?: string;
}): void {
  const user = db.prepare('SELECT notification_prefs_json FROM users WHERE id = ?').get(params.userId) as
    | { notification_prefs_json: string }
    | undefined;
  if (!user) return;

  const prefs = parseJson<Record<string, boolean>>(user.notification_prefs_json, {});
  if (prefs[params.type] === false) return;

  db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, message, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    crypto.randomUUID(),
    params.userId,
    params.type,
    params.title,
    params.message,
    params.link || null,
    new Date().toISOString()
  );
}
