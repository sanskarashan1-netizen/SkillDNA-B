import crypto from 'node:crypto';
import { db, parseJson, toJson } from '../db/connection.js';
import { CareerSkillRequirement } from '../types/index.js';

export function generatePersonalizedRoadmap(studentId: string, careerId: string, weeklyHoursOverride?: number) {
  const profile = db
    .prepare('SELECT weekly_hours_available FROM student_profiles WHERE user_id = ?')
    .get(studentId) as { weekly_hours_available: number } | undefined;

  const weeklyHours = weeklyHoursOverride || profile?.weekly_hours_available || 12;

  const career = db.prepare('SELECT * FROM careers WHERE id = ?').get(careerId) as
    | {
        id: string;
        name: string;
        required_technical_skills_json: string;
        required_soft_skills_json: string;
        recommended_projects_json: string;
      }
    | undefined;

  if (!career) {
    throw new Error('Target career not found');
  }

  const techReqs = parseJson<CareerSkillRequirement[]>(career.required_technical_skills_json, []);
  const softReqs = parseJson<CareerSkillRequirement[]>(career.required_soft_skills_json, []);
  const allReqs = [...techReqs, ...softReqs];
  const recommendedProjects = parseJson<Array<{ title: string; description: string; difficulty: string }>>(
    career.recommended_projects_json,
    []
  );

  // Fetch current student skills & evidence
  const studentSkillRows = db
    .prepare('SELECT skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status FROM student_skills WHERE student_id = ?')
    .all(studentId) as Array<{
    skill_id: string;
    claimed_proficiency: number;
    assessed_proficiency: number;
    verified_proficiency: number;
    verification_status: string;
  }>;

  const skillMap = new Map(studentSkillRows.map((s) => [s.skill_id, s]));

  // Compute prioritized gaps
  const prioritizedGaps = allReqs
    .map((req) => {
      const current = skillMap.get(req.skillId);
      const effectiveLevel = Math.max(current?.verified_proficiency || 0, current?.assessed_proficiency || 0);
      const gap = Math.max(0, req.requiredLevel - effectiveLevel);
      const importanceWeight = req.importance === 'Critical' ? 3 : req.importance === 'High' ? 2 : 1;
      return {
        ...req,
        effectiveLevel,
        verifiedLevel: current?.verified_proficiency || 0,
        gap,
        priorityScore: gap * importanceWeight,
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const focusSkills = prioritizedGaps.filter((g) => g.gap > 0);
  const unverifiedAssessed = prioritizedGaps.filter((g) => g.gap === 0 && g.verifiedLevel < g.requiredLevel);

  const skillCatalog = db
    .prepare('SELECT id, name, learning_resources_json, practical_criteria_json FROM skills')
    .all() as Array<{
    id: string;
    name: string;
    learning_resources_json: string;
    practical_criteria_json: string;
  }>;
  const catalogMap = new Map(skillCatalog.map((s) => [s.id, s]));

  const paceMultiplier = weeklyHours >= 18 ? 1 : weeklyHours >= 10 ? 1.25 : 1.5;

  const milestones = [
    {
      index: 0,
      title: 'Foundation & Priority Skill Gap Closure',
      weekRange: `Weeks 1-${Math.ceil(2 * paceMultiplier)}`,
      objective: `Close immediate baseline gaps for ${career.name} and establish assessed proficiency.`,
    },
    {
      index: 1,
      title: 'Applied Practice & Mini-Project Execution',
      weekRange: `Weeks ${Math.ceil(2 * paceMultiplier) + 1}-${Math.ceil(4 * paceMultiplier)}`,
      objective: 'Build hands-on artifacts and pass scenario/practical checkpoints.',
    },
    {
      index: 2,
      title: 'Capstone Portfolio & Proof-Based Verification',
      weekRange: `Weeks ${Math.ceil(4 * paceMultiplier) + 1}-${Math.ceil(6 * paceMultiplier)}`,
      objective: 'Deliver a portfolio capstone, pass mentor verification, and complete mock interview prep.',
    },
  ];

  // Check if a roadmap already exists for this student+career to preserve completed tasks
  const existing = db
    .prepare('SELECT id FROM roadmaps WHERE student_id = ? AND career_id = ?')
    .get(studentId, careerId) as { id: string } | undefined;

  const completedTitles = new Set<string>();
  let roadmapId = existing?.id || crypto.randomUUID();

  if (existing) {
    const doneRows = db
      .prepare('SELECT title FROM roadmap_tasks WHERE roadmap_id = ? AND is_completed = 1')
      .all(existing.id) as Array<{ title: string }>;
    doneRows.forEach((r) => completedTitles.add(r.title));

    db.prepare(
      `UPDATE roadmaps SET weekly_hours = ?, generated_from_snapshot_json = ?, milestones_json = ?, updated_at = ? WHERE id = ?`
    ).run(
      weeklyHours,
      toJson({ gapsCount: focusSkills.length, topGaps: focusSkills.slice(0, 4).map((g) => g.skillName) }),
      toJson(milestones),
      new Date().toISOString(),
      roadmapId
    );
    db.prepare('DELETE FROM roadmap_tasks WHERE roadmap_id = ?').run(roadmapId);
  } else {
    db.prepare(
      `INSERT INTO roadmaps (id, student_id, career_id, weekly_hours, generated_from_snapshot_json, milestones_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      roadmapId,
      studentId,
      careerId,
      weeklyHours,
      toJson({ gapsCount: focusSkills.length, topGaps: focusSkills.slice(0, 4).map((g) => g.skillName) }),
      toJson(milestones),
      new Date().toISOString()
    );
  }

  const tasks: Array<{
    milestoneIndex: number;
    weekNumber: number;
    title: string;
    activityType: 'daily_activity' | 'resource' | 'practical_exercise' | 'mini_project' | 'final_project' | 'checkpoint';
    skillId: string | null;
    description: string;
    resourceUrl: string | null;
    estimatedMinutes: number;
  }> = [];

  const topGaps = focusSkills.length > 0 ? focusSkills.slice(0, 4) : prioritizedGaps.slice(0, 3);

  topGaps.forEach((gap, idx) => {
    const catalog = catalogMap.get(gap.skillId);
    const resources = parseJson<Array<{ title: string; url: string; type: string }>>(
      catalog?.learning_resources_json,
      []
    );
    const practicals = parseJson<string[]>(catalog?.practical_criteria_json, []);
    const weekNum = idx + 1;
    const mIdx = idx < 2 ? 0 : 1;

    tasks.push({
      milestoneIndex: mIdx,
      weekNumber: weekNum,
      title: `Study Core Concepts: ${gap.skillName}`,
      activityType: 'resource',
      skillId: gap.skillId,
      description: `Target Level ${gap.requiredLevel} (Current: ${gap.effectiveLevel}). ${gap.reason}`,
      resourceUrl: resources[0]?.url || 'https://developer.mozilla.org',
      estimatedMinutes: 90,
    });

    tasks.push({
      milestoneIndex: mIdx,
      weekNumber: weekNum,
      title: `Daily Drill (30 min/day): ${gap.skillName}`,
      activityType: 'daily_activity',
      skillId: gap.skillId,
      description: `Complete 5 focused daily exercises on ${gap.skillName} fundamentals and common edge cases.`,
      resourceUrl: resources[1]?.url || resources[0]?.url || null,
      estimatedMinutes: 150,
    });

    tasks.push({
      milestoneIndex: mIdx,
      weekNumber: weekNum,
      title: `Practical Lab: ${gap.skillName}`,
      activityType: 'practical_exercise',
      skillId: gap.skillId,
      description: practicals[0] || `Build a small reproducible artifact demonstrating ${gap.skillName} at Level ${gap.requiredLevel}.`,
      resourceUrl: null,
      estimatedMinutes: 120,
    });

    tasks.push({
      milestoneIndex: mIdx,
      weekNumber: weekNum,
      title: `Adaptive Assessment Checkpoint: ${gap.skillName}`,
      activityType: 'checkpoint',
      skillId: gap.skillId,
      description: `Take an adaptive skill assessment for ${gap.skillName} to verify readiness at Level ${gap.requiredLevel}.`,
      resourceUrl: '/student/assessments',
      estimatedMinutes: 25,
    });
  });

  // Mini project in Milestone 1
  const miniProj = recommendedProjects[0];
  tasks.push({
    milestoneIndex: 1,
    weekNumber: 4,
    title: `Mini Project: ${miniProj?.title || `${career.name} Applied Module`}`,
    activityType: 'mini_project',
    skillId: topGaps[0]?.skillId || null,
    description: miniProj?.description || `Build and document a working mini-project applying your target skills for ${career.name}.`,
    resourceUrl: '/student/projects',
    estimatedMinutes: 240,
  });

  // Capstone & verification in Milestone 2
  const finalProj = recommendedProjects[1] || recommendedProjects[0];
  tasks.push({
    milestoneIndex: 2,
    weekNumber: 5,
    title: `Final Capstone: ${finalProj?.title || `${career.name} End-to-End Portfolio Project`}`,
    activityType: 'final_project',
    skillId: topGaps[0]?.skillId || null,
    description: finalProj?.description || `Deliver a production-quality capstone project with GitHub repo, tests, and documentation.`,
    resourceUrl: '/student/projects',
    estimatedMinutes: 360,
  });

  if (unverifiedAssessed.length > 0) {
    tasks.push({
      milestoneIndex: 2,
      weekNumber: 6,
      title: `Submit Proof Evidence for ${unverifiedAssessed[0].skillName}`,
      activityType: 'checkpoint',
      skillId: unverifiedAssessed[0].skillId,
      description: `Upload GitHub links or project proof for mentor verification of ${unverifiedAssessed[0].skillName}.`,
      resourceUrl: '/student/verification',
      estimatedMinutes: 45,
    });
  }

  tasks.push({
    milestoneIndex: 2,
    weekNumber: 6,
    title: `${career.name} Career Simulator & AI Mock Interview`,
    activityType: 'checkpoint',
    skillId: null,
    description: `Complete the realistic ${career.name} career simulation and one full AI Mock Interview.`,
    resourceUrl: '/student/simulator',
    estimatedMinutes: 60,
  });

  const insertStmt = db.prepare(
    `INSERT INTO roadmap_tasks
     (id, roadmap_id, student_id, milestone_index, week_number, title, activity_type, skill_id, description, resource_url, estimated_minutes, is_completed, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const t of tasks) {
    const wasDone = completedTitles.has(t.title);
    insertStmt.run(
      crypto.randomUUID(),
      roadmapId,
      studentId,
      t.milestoneIndex,
      t.weekNumber,
      t.title,
      t.activityType,
      t.skillId,
      t.description,
      t.resourceUrl,
      t.estimatedMinutes,
      wasDone ? 1 : 0,
      wasDone ? new Date().toISOString() : null
    );
  }

  return getRoadmapForStudent(studentId, careerId);
}

export function getRoadmapForStudent(studentId: string, careerId: string) {
  const roadmap = db
    .prepare('SELECT * FROM roadmaps WHERE student_id = ? AND career_id = ?')
    .get(studentId, careerId) as
    | {
        id: string;
        student_id: string;
        career_id: string;
        weekly_hours: number;
        generated_from_snapshot_json: string;
        milestones_json: string;
        updated_at: string;
      }
    | undefined;

  if (!roadmap) return null;

  const tasks = db
    .prepare(
      `SELECT rt.*, s.name as skill_name
       FROM roadmap_tasks rt
       LEFT JOIN skills s ON s.id = rt.skill_id
       WHERE rt.roadmap_id = ?
       ORDER BY rt.milestone_index ASC, rt.week_number ASC`
    )
    .all(roadmap.id) as Array<Record<string, unknown>>;

  const totalTasks = tasks.length;
  const completedTasks = tasks.filter((t) => Number(t.is_completed) === 1).length;

  return {
    id: roadmap.id,
    careerId: roadmap.career_id,
    weeklyHours: roadmap.weekly_hours,
    snapshot: parseJson(roadmap.generated_from_snapshot_json, {}),
    milestones: parseJson(roadmap.milestones_json, []),
    tasks: tasks.map((t) => ({
      ...t,
      is_completed: Boolean(t.is_completed),
    })),
    progressPercentage: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
    completedTasks,
    totalTasks,
    updatedAt: roadmap.updated_at,
  };
}
