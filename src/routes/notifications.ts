import { Router } from 'express';
import { db } from '../db/connection.js';
import { authenticate, AuthedRequest } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

router.get('/', (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user!.userId) as Array<Record<string, unknown>>;

  const unreadCount = rows.filter((r) => Number(r.is_read) === 0).length;
  res.json({
    notifications: rows.map((r) => ({ ...r, isRead: Boolean(r.is_read) })),
    unreadCount,
  });
});

router.patch('/:id/read', (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    String(req.params.id),
    req.user!.userId
  );
  res.json({ message: 'Notification marked as read' });
});

router.post('/read-all', (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.userId);
  res.json({ message: 'All notifications marked as read' });
});

export default router;
