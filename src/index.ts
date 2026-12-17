import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { initSchema } from './db/schema.js';
import { runSeed } from './db/seed.js';
import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import studentRoutes from './routes/student.js';
import assessmentRoutes from './routes/assessments.js';
import simInterviewRoutes from './routes/simulatorAndInterview.js';
import mentorRoutes from './routes/mentor.js';
import adminRoutes from './routes/admin.js';
import notificationRoutes from './routes/notifications.js';

initSchema();
runSeed(false);

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:5173';

app.use(
  cors({
    origin: CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));

const uploadDir = process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads');
app.use('/uploads', express.static(uploadDir));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'SkillDNA API', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/assessments', assessmentRoutes);
app.use('/api/practice', simInterviewRoutes);
app.use('/api/mentor', mentorRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationRoutes);

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled API error:', err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`SkillDNA Backend running on http://localhost:${PORT}`);
});
