import { Router } from 'express';
import { db, parseJson } from '../db/connection.js';
import { authenticate, AuthedRequest } from '../middleware/auth.js';

const router = Router();

router.get('/skills', (_req, res) => {
  const rows = db.prepare('SELECT * FROM skills ORDER BY category, name').all() as Array<Record<string, unknown>>;
  const skills = rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    category: r.category,
    isSoftSkill: Boolean(r.is_soft_skill),
    description: r.description,
    relatedCareers: parseJson(r.related_careers_json as string, []),
    requiredProficiencyDefault: r.required_proficiency_default,
    assessmentCriteria: parseJson(r.assessment_criteria_json as string, []),
    practicalCriteria: parseJson(r.practical_criteria_json as string, []),
    relatedTechnologies: parseJson(r.related_technologies_json as string, []),
    learningResources: parseJson(r.learning_resources_json as string, []),
  }));
  res.json({ skills });
});

router.get('/careers', (_req, res) => {
  const rows = db.prepare('SELECT * FROM careers ORDER BY name').all() as Array<Record<string, unknown>>;
  const careers = rows.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    category: c.category,
    description: c.description,
    responsibilities: parseJson(c.responsibilities_json as string, []),
    requiredTechnicalSkills: parseJson(c.required_technical_skills_json as string, []),
    requiredSoftSkills: parseJson(c.required_soft_skills_json as string, []),
    proficiencyCriteria: parseJson(c.proficiency_criteria_json as string, {}),
    recommendedProjects: parseJson(c.recommended_projects_json as string, []),
    requiredTools: parseJson(c.required_tools_json as string, []),
    industryExpectations: parseJson(c.industry_expectations_json as string, []),
    relevantRoles: parseJson(c.relevant_roles_json as string, []),
    learningResources: parseJson(c.learning_resources_json as string, []),
  }));
  res.json({ careers });
});

router.get('/industry-intelligence', authenticate, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT ii.*, c.name as career_name
       FROM industry_intelligence ii
       LEFT JOIN careers c ON c.id = ii.career_id
       ORDER BY ii.demand_index DESC`
    )
    .all() as Array<Record<string, unknown>>;

  let studentSkillsMap = new Map<string, number>();
  if (req.user?.role === 'student') {
    const ss = db
      .prepare('SELECT s.name, ss.assessed_proficiency, ss.verified_proficiency FROM student_skills ss JOIN skills s ON s.id = ss.skill_id WHERE ss.student_id = ?')
      .all(req.user.userId) as Array<{ name: string; assessed_proficiency: number; verified_proficiency: number }>;
    ss.forEach((row) => {
      studentSkillsMap.set(row.name.toLowerCase(), Math.max(row.assessed_proficiency, row.verified_proficiency));
    });
  }

  const intelligence = rows.map((r) => {
    const topSkills = parseJson<Array<{ skill: string; demandSharePct: number; avgRequiredLevel: number }>>(
      r.top_skills_json as string,
      []
    );
    return {
      id: r.id,
      careerId: r.career_id,
      careerName: r.career_name,
      roleTitle: r.role_title,
      sourceName: r.source_name,
      sourceDate: r.source_date,
      dataFreshnessDays: r.data_freshness_days,
      isCuratedSnapshot: true,
      freshnessNotice: `Benchmark snapshot dated ${r.source_date} (${r.data_freshness_days} days old). Not live scraped job-board feeds.`,
      demandIndex: r.demand_index,
      yoyGrowthPct: r.yoy_growth_pct,
      topSkills: topSkills.map((ts) => {
        const key = ts.skill.toLowerCase().split(' ')[0];
        let matchedLevel = 0;
        for (const [sName, lvl] of studentSkillsMap.entries()) {
          if (sName.includes(key) || ts.skill.toLowerCase().includes(sName.split(' ')[0])) {
            matchedLevel = Math.max(matchedLevel, lvl);
          }
        }
        return {
          ...ts,
          studentDemonstratedLevel: matchedLevel,
          gap: Math.max(0, ts.avgRequiredLevel - matchedLevel),
        };
      }),
      emergingTech: parseJson(r.emerging_tech_json as string, []),
      sampleJdHighlights: parseJson(r.sample_jd_highlights_json as string, []),
    };
  });

  res.json({ intelligence });
});

export default router;
