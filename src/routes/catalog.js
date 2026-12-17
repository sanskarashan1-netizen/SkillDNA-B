import { Router } from 'express';
import { CareerRole, CareerSkillMapping, SkillLibrary } from '../models/index.js';

const router = Router();

router.get('/careers', async (_req, res) => {
  const careers = await CareerRole.find().sort({ title: 1 }).lean();
  const mappings = await CareerSkillMapping.find().populate('skillId').lean();

  const enriched = careers.map((c) => {
    const reqSkills = mappings
      .filter((m) => String(m.careerId) === String(c._id))
      .map((m) => ({
        skillId: String(m.skillId._id),
        skillName: m.skillId.name,
        category: m.skillId.category,
        requiredLevel: m.requiredLevel,
        requiredScore: m.requiredScore,
        importance: m.importance,
        whyItMatters: m.whyItMatters,
      }));
    return {
      id: String(c._id),
      title: c.title,
      slug: c.slug,
      description: c.description,
      responsibilities: c.responsibilities,
      requiredSkills: reqSkills,
    };
  });

  res.json({ careers: enriched });
});

router.get('/skills', async (_req, res) => {
  const skills = await SkillLibrary.find().sort({ category: 1, name: 1 }).lean();
  res.json({
    skills: skills.map((s) => ({
      id: String(s._id),
      name: s.name,
      slug: s.slug,
      category: s.category,
      description: s.description,
      resources: s.resources,
    })),
  });
});

export default router;
