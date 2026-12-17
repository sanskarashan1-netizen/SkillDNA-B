import { db, parseJson } from '../db/connection.js';
import { CareerSkillRequirement, PROFICIENCY_LABELS } from '../types/index.js';

export function buildStudentSkillDna(studentId: string) {
  const skills = db
    .prepare(
      `SELECT s.id, s.name, s.slug, s.category, s.is_soft_skill, s.description,
              ss.claimed_proficiency, ss.assessed_proficiency, ss.verified_proficiency,
              ss.verification_status, ss.source, ss.last_assessed_at, ss.last_verified_at
       FROM skills s
       LEFT JOIN student_skills ss ON ss.skill_id = s.id AND ss.student_id = ?
       ORDER BY s.category, s.name`
    )
    .all(studentId) as Array<{
    id: string;
    name: string;
    slug: string;
    category: string;
    is_soft_skill: number;
    description: string;
    claimed_proficiency: number | null;
    assessed_proficiency: number | null;
    verified_proficiency: number | null;
    verification_status: string | null;
    source: string | null;
    last_assessed_at: string | null;
    last_verified_at: string | null;
  }>;

  const evidences = db
    .prepare(
      `SELECT se.*, u.full_name as reviewer_name
       FROM skill_evidences se
       LEFT JOIN users u ON u.id = se.reviewer_id
       WHERE se.student_id = ?
       ORDER BY se.created_at DESC`
    )
    .all(studentId) as Array<Record<string, unknown>>;

  const history = db
    .prepare(
      `SELECT sh.*, s.name as skill_name
       FROM skill_history sh
       JOIN skills s ON s.id = sh.skill_id
       WHERE sh.student_id = ?
       ORDER BY sh.created_at ASC`
    )
    .all(studentId) as Array<{
    id: string;
    skill_id: string;
    skill_name: string;
    event_type: string;
    score: number;
    details_json: string;
    reference_id: string | null;
    created_at: string;
  }>;

  const assessments = db
    .prepare(
      `SELECT id, career_id, skill_ids_json, score_percentage, determined_proficiencies_json, completed_at
       FROM assessments
       WHERE student_id = ? AND status = 'completed'
       ORDER BY completed_at DESC`
    )
    .all(studentId) as Array<{
    id: string;
    career_id: string | null;
    skill_ids_json: string;
    score_percentage: number;
    determined_proficiencies_json: string;
    completed_at: string;
  }>;

  const activeSkills = skills
    .filter((s) => s.claimed_proficiency !== null || s.assessed_proficiency !== null || s.verified_proficiency !== null)
    .map((s) => {
      const claimed = s.claimed_proficiency || 0;
      const assessed = s.assessed_proficiency || 0;
      const verified = s.verified_proficiency || 0;
      // Evidence-backed effective level: only assessed or verified counts toward demonstrated capability
      const effectiveLevel = Math.max(verified, assessed);
      const skillEvidences = evidences.filter((e) => e.skill_id === s.id);
      const linkedAssessments = assessments.filter((a) => parseJson<string[]>(a.skill_ids_json, []).includes(s.id));

      return {
        skillId: s.id,
        name: s.name,
        category: s.category,
        isSoftSkill: Boolean(s.is_soft_skill),
        claimedProficiency: claimed,
        assessedProficiency: assessed,
        verifiedProficiency: verified,
        effectiveProficiency: effectiveLevel,
        proficiencyLabel: PROFICIENCY_LABELS[effectiveLevel] || 'Not Assessed',
        verificationStatus: s.verification_status || 'unverified',
        source: s.source || 'manual',
        lastAssessedAt: s.last_assessed_at,
        lastVerifiedAt: s.last_verified_at,
        explainability: {
          evidenceCount: skillEvidences.length,
          approvedEvidenceCount: skillEvidences.filter((e) => e.status === 'approved').length,
          assessmentCount: linkedAssessments.length,
          latestAssessmentId: linkedAssessments[0]?.id || null,
          latestAssessmentScore: linkedAssessments[0]?.score_percentage ?? null,
          reason:
            verified > 0
              ? `Verified at Level ${verified} (${PROFICIENCY_LABELS[verified]}) via approved proof & mentor review.`
              : assessed > 0
                ? `Assessed at Level ${assessed} (${PROFICIENCY_LABELS[assessed]}) via adaptive evaluation; submit project proof for full verification.`
                : `Self-declared at Level ${claimed} (${PROFICIENCY_LABELS[claimed]}); not yet assessed or verified.`,
          evidences: skillEvidences,
        },
      };
    });

  // Category breakdown across all 12 categories
  const categoryMap = new Map<
    string,
    { category: string; isSoft: boolean; count: number; totalAssessed: number; totalVerified: number; totalClaimed: number }
  >();

  for (const sk of skills) {
    const entry = categoryMap.get(sk.category) || {
      category: sk.category,
      isSoft: Boolean(sk.is_soft_skill),
      count: 0,
      totalAssessed: 0,
      totalVerified: 0,
      totalClaimed: 0,
    };
    const active = activeSkills.find((a) => a.skillId === sk.id);
    if (active) {
      entry.count += 1;
      entry.totalAssessed += active.assessedProficiency;
      entry.totalVerified += active.verifiedProficiency;
      entry.totalClaimed += active.claimedProficiency;
    }
    categoryMap.set(sk.category, entry);
  }

  const categoryBreakdown = Array.from(categoryMap.values()).map((c) => ({
    category: c.category,
    isSoft: c.isSoft,
    skillCount: c.count,
    avgAssessed: c.count > 0 ? Math.round((c.totalAssessed / c.count) * 20) : 0, // 0-100 scale
    avgVerified: c.count > 0 ? Math.round((c.totalVerified / c.count) * 20) : 0,
    avgClaimed: c.count > 0 ? Math.round((c.totalClaimed / c.count) * 20) : 0,
  }));

  const technicalSkills = activeSkills.filter((s) => !s.isSoftSkill);
  const softSkills = activeSkills.filter((s) => s.isSoftSkill);

  const verifiedSkills = activeSkills.filter((s) => s.verificationStatus === 'verified');
  const assessedOnlySkills = activeSkills.filter((s) => s.assessedProficiency > 0 && s.verificationStatus !== 'verified');
  const unverifiedClaimedSkills = activeSkills.filter((s) => s.assessedProficiency === 0 && s.verifiedProficiency === 0);

  const strongSkills = activeSkills
    .filter((s) => s.effectiveProficiency >= 3)
    .sort((a, b) => b.effectiveProficiency - a.effectiveProficiency);

  const weakSkills = activeSkills
    .filter((s) => s.effectiveProficiency > 0 && s.effectiveProficiency < 3)
    .sort((a, b) => a.effectiveProficiency - b.effectiveProficiency);

  const avgTechnicalScore =
    technicalSkills.length > 0
      ? Math.round((technicalSkills.reduce((sum, s) => sum + s.effectiveProficiency, 0) / technicalSkills.length) * 20)
      : 0;
  const avgSoftScore =
    softSkills.length > 0
      ? Math.round((softSkills.reduce((sum, s) => sum + s.effectiveProficiency, 0) / softSkills.length) * 20)
      : 0;

  const overallSkillDevelopment =
    activeSkills.length > 0
      ? Math.round((activeSkills.reduce((sum, s) => sum + s.effectiveProficiency, 0) / activeSkills.length) * 20)
      : 0;

  // Improvement timeline grouped by date
  const timelineMap = new Map<string, { date: string; avgScore: number; events: number; sum: number }>();
  for (const h of history) {
    const day = h.created_at.slice(0, 10);
    const cur = timelineMap.get(day) || { date: day, avgScore: 0, events: 0, sum: 0 };
    cur.events += 1;
    cur.sum += h.score * 20;
    cur.avgScore = Math.round(cur.sum / cur.events);
    timelineMap.set(day, cur);
  }

  return {
    summary: {
      totalTrackedSkills: activeSkills.length,
      verifiedCount: verifiedSkills.length,
      assessedOnlyCount: assessedOnlySkills.length,
      unverifiedCount: unverifiedClaimedSkills.length,
      overallSkillDevelopment,
      avgTechnicalScore,
      avgSoftScore,
    },
    skills: activeSkills,
    technicalSkills,
    softSkills,
    strongSkills,
    weakSkills,
    categoryBreakdown,
    improvementHistory: Array.from(timelineMap.values()),
    recentHistoryEvents: history.slice(-15).reverse().map((h) => ({
      ...h,
      details: parseJson(h.details_json, {}),
    })),
  };
}

export function buildCareerGapAnalysis(studentId: string, careerId: string) {
  const career = db.prepare('SELECT * FROM careers WHERE id = ?').get(careerId) as
    | {
        id: string;
        name: string;
        slug: string;
        category: string;
        description: string;
        required_technical_skills_json: string;
        required_soft_skills_json: string;
        recommended_projects_json: string;
      }
    | undefined;

  if (!career) return null;

  const techReqs = parseJson<CareerSkillRequirement[]>(career.required_technical_skills_json, []);
  const softReqs = parseJson<CareerSkillRequirement[]>(career.required_soft_skills_json, []);
  const allReqs = [...techReqs, ...softReqs];

  const studentSkills = db
    .prepare(
      `SELECT skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status
       FROM student_skills WHERE student_id = ?`
    )
    .all(studentId) as Array<{
    skill_id: string;
    claimed_proficiency: number;
    assessed_proficiency: number;
    verified_proficiency: number;
    verification_status: string;
  }>;
  const ssMap = new Map(studentSkills.map((s) => [s.skill_id, s]));

  let totalRequired = 0;
  let totalAchieved = 0;

  const comparisons = allReqs.map((req) => {
    const s = ssMap.get(req.skillId);
    const claimed = s?.claimed_proficiency || 0;
    const assessed = s?.assessed_proficiency || 0;
    const verified = s?.verified_proficiency || 0;
    const demonstrated = Math.max(verified, assessed);
    const cappedAchieved = Math.min(req.requiredLevel, demonstrated);

    totalRequired += req.requiredLevel;
    totalAchieved += cappedAchieved;

    const gap = Math.max(0, req.requiredLevel - demonstrated);
    let status: 'strong' | 'weak' | 'missing' = 'strong';
    if (demonstrated === 0) status = 'missing';
    else if (gap > 0) status = 'weak';

    return {
      skillId: req.skillId,
      skillName: req.skillName,
      importance: req.importance,
      reason: req.reason,
      requiredLevel: req.requiredLevel,
      requiredLabel: PROFICIENCY_LABELS[req.requiredLevel],
      claimedLevel: claimed,
      assessedLevel: assessed,
      verifiedLevel: verified,
      demonstratedLevel: demonstrated,
      demonstratedLabel: PROFICIENCY_LABELS[demonstrated],
      verificationStatus: s?.verification_status || 'unverified',
      gap,
      status,
    };
  });

  const readinessPercentage = totalRequired > 0 ? Math.round((totalAchieved / totalRequired) * 100) : 0;
  const skillGapPercentage = 100 - readinessPercentage;

  const strongSkills = comparisons.filter((c) => c.status === 'strong');
  const weakSkills = comparisons.filter((c) => c.status === 'weak');
  const missingSkills = comparisons.filter((c) => c.status === 'missing');

  const priorityImprovements = [...missingSkills, ...weakSkills].sort((a, b) => {
    const w = (imp: string) => (imp === 'Critical' ? 3 : imp === 'High' ? 2 : 1);
    return b.gap * w(b.importance) - a.gap * w(a.importance);
  });

  const recommendedAssessments = priorityImprovements.slice(0, 5).map((p) => ({
    skillId: p.skillId,
    skillName: p.skillName,
    targetLevel: p.requiredLevel,
    reason:
      p.status === 'missing'
        ? `No assessed or verified evidence yet (Required: Level ${p.requiredLevel}).`
        : `Currently Level ${p.demonstratedLevel}; reach Level ${p.requiredLevel} to close gap.`,
  }));

  const recommendedProjects = parseJson<Array<{ title: string; description: string; skills: string[]; difficulty: string }>>(
    career.recommended_projects_json,
    []
  );

  return {
    career: {
      id: career.id,
      name: career.name,
      category: career.category,
      description: career.description,
    },
    readinessPercentage,
    skillGapPercentage,
    comparisons,
    strongSkills,
    weakSkills,
    missingSkills,
    priorityImprovements,
    recommendedAssessments,
    recommendedProjects,
  };
}
