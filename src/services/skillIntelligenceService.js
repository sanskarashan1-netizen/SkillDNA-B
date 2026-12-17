import {
  AssessmentResult,
  CareerRole,
  CareerSkillMapping,
  ProgressRecord,
  ProjectReview,
  Roadmap,
  RoadmapTask,
  SkillLibrary,
  SkillProfile,
  StudentProfile,
} from '../models/index.js';
import { generateGapExplanation, levelToRank } from './aiAndScoringService.js';

export async function getStudentSkillDna(studentId) {
  const [profiles, allSkills, results, reviews] = await Promise.all([
    SkillProfile.find({ studentId }).populate('skillId').lean(),
    SkillLibrary.find().sort({ category: 1, name: 1 }).lean(),
    AssessmentResult.find({ studentId }).sort({ createdAt: -1 }).lean(),
    ProjectReview.find({ studentId, decision: 'approved' }).sort({ createdAt: -1 }).lean(),
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.skillId?._id || p.skillId), p]));

  const skills = allSkills.map((sk) => {
    const p = profileMap.get(String(sk._id));
    const latestResult = results.find((r) => String(r.skillId) === String(sk._id));
    return {
      skillId: String(sk._id),
      name: sk.name,
      category: sk.category,
      description: sk.description,
      selfDeclaredLevel: p?.selfDeclaredLevel || 'None',
      assessedLevel: p?.assessedLevel || 'None',
      assessedScore: p?.assessedScore || 0,
      verificationStatus: p?.verificationStatus || 'unassessed',
      evidenceSourceType: p?.evidenceSourceType || 'none',
      evidenceReferenceId: p?.evidenceReferenceId || '',
      evidenceSummary:
        p?.evidenceSummary ||
        (latestResult
          ? `Assessment Result (${latestResult.scorePercentage}%) on ${new Date(latestResult.createdAt).toLocaleDateString()}`
          : 'No assessment or project evidence recorded yet.'),
      latestAssessmentResultId: latestResult ? String(latestResult._id) : null,
      mentorVerifiedCount: reviews.length,
    };
  });

  const assessedSkills = skills.filter((s) => s.assessedLevel !== 'None');
  const verifiedSkills = skills.filter((s) => s.verificationStatus === 'mentor_verified');
  const selfDeclaredOnly = skills.filter((s) => s.selfDeclaredLevel !== 'None' && s.assessedLevel === 'None');

  const avgAssessedScore =
    assessedSkills.length > 0
      ? Math.round(assessedSkills.reduce((sum, s) => sum + s.assessedScore, 0) / assessedSkills.length)
      : 0;

  return {
    summary: {
      assessedCount: assessedSkills.length,
      verifiedCount: verifiedSkills.length,
      selfDeclaredOnlyCount: selfDeclaredOnly.length,
      avgAssessedScore,
    },
    skills,
    assessedSkills,
    radarData: skills
      .filter((s) => s.assessedLevel !== 'None' || s.selfDeclaredLevel !== 'None')
      .slice(0, 8)
      .map((s) => ({
        skill: s.name,
        assessedScore: s.assessedScore,
        selfDeclaredScore: levelToRank(s.selfDeclaredLevel) * 30,
      })),
  };
}

export async function buildGapAnalysis(studentId, careerIdOverride = null) {
  const profile = await StudentProfile.findOne({ userId: studentId }).lean();
  const careerId = careerIdOverride || profile?.targetCareerId;
  if (!careerId) return null;

  const career = await CareerRole.findById(careerId).lean();
  if (!career) return null;

  const mappings = await CareerSkillMapping.find({ careerId }).populate('skillId').lean();
  const skillProfiles = await SkillProfile.find({ studentId }).lean();
  const spMap = new Map(skillProfiles.map((sp) => [String(sp.skillId), sp]));

  let totalRequired = 0;
  let totalAchieved = 0;

  const comparisons = mappings.map((m) => {
    const sk = m.skillId;
    const sp = spMap.get(String(sk._id));
    const currentScore = sp?.assessedScore || 0;
    const currentLevel = sp?.assessedLevel || 'None';
    const verificationStatus = sp?.verificationStatus || 'unassessed';

    totalRequired += m.requiredScore;
    totalAchieved += Math.min(m.requiredScore, currentScore);

    let status = 'strong';
    if (currentLevel === 'None' || currentScore === 0) {
      status = 'missing';
    } else if (currentScore < m.requiredScore) {
      status = 'weak';
    }

    return {
      skillId: String(sk._id),
      skillName: sk.name,
      category: sk.category,
      requiredLevel: m.requiredLevel,
      requiredScore: m.requiredScore,
      importance: m.importance,
      whyItMatters: m.whyItMatters,
      currentLevel,
      currentScore,
      verificationStatus,
      gapPoints: Math.max(0, m.requiredScore - currentScore),
      status,
    };
  });

  const readinessPercentage = totalRequired > 0 ? Math.round((totalAchieved / totalRequired) * 100) : 0;
  const strongSkills = comparisons.filter((c) => c.status === 'strong');
  const weakSkills = comparisons.filter((c) => c.status === 'weak');
  const missingSkills = comparisons.filter((c) => c.status === 'missing');

  const aiExplanation = await generateGapExplanation(career.title, strongSkills, weakSkills, missingSkills);

  return {
    career: {
      id: String(career._id),
      title: career.title,
      description: career.description,
    },
    readinessPercentage,
    comparisons,
    strongSkills,
    weakSkills,
    missingSkills,
    aiExplanation,
  };
}

export async function generateOrUpdateRoadmap(studentId, institutionId, careerIdOverride = null) {
  const gap = await buildGapAnalysis(studentId, careerIdOverride);
  if (!gap) return null;

  const careerId = gap.career.id;
  const prioritized = [...gap.missingSkills, ...gap.weakSkills].sort((a, b) => b.gapPoints - a.gapPoints);

  const skillIds = prioritized.map((p) => p.skillId);
  const librarySkills = await SkillLibrary.find({ _id: { $in: skillIds } }).lean();
  const libMap = new Map(librarySkills.map((s) => [String(s._id), s]));

  let roadmap = await Roadmap.findOne({ studentId, careerId });
  const existingTasks = roadmap ? await RoadmapTask.find({ roadmapId: roadmap._id }).lean() : [];
  const completedTitles = new Set(existingTasks.filter((t) => t.isCompleted).map((t) => t.title));

  if (!roadmap) {
    roadmap = await Roadmap.create({
      studentId,
      institutionId,
      careerId,
      summary: gap.aiExplanation,
      gapSnapshot: prioritized.map((p) => `${p.skillName} (${p.status})`),
    });
  } else {
    roadmap.summary = gap.aiExplanation;
    roadmap.gapSnapshot = prioritized.map((p) => `${p.skillName} (${p.status})`);
    await roadmap.save();
    await RoadmapTask.deleteMany({ roadmapId: roadmap._id });
  }

  const tasksToCreate = [];
  let order = 1;

  for (const item of prioritized.slice(0, 5)) {
    const lib = libMap.get(item.skillId);
    const resItem = lib?.resources?.[0];

    const t1Title = `Learn Core ${item.skillName} Concepts`;
    tasksToCreate.push({
      roadmapId: roadmap._id,
      studentId,
      skillId: item.skillId,
      orderIndex: order++,
      title: t1Title,
      taskType: 'resource',
      description: `Close your ${item.gapPoints}-point gap to reach ${item.requiredLevel} (${item.requiredScore}%). ${item.whyItMatters}`,
      resourceTitle: resItem?.title || `${item.skillName} Official Guide`,
      resourceUrl: resItem?.url || 'https://developer.mozilla.org',
      isCompleted: completedTitles.has(t1Title),
      completedAt: completedTitles.has(t1Title) ? new Date() : null,
    });

    const t2Title = `Practical Assignment: ${item.skillName}`;
    tasksToCreate.push({
      roadmapId: roadmap._id,
      studentId,
      skillId: item.skillId,
      orderIndex: order++,
      title: t2Title,
      taskType: 'practical_assignment',
      description: lib?.practicalTaskPrompt || `Build a hands-on mini project applying ${item.skillName} and submit for mentor review.`,
      resourceTitle: 'Submit via Progress & Projects',
      resourceUrl: '/student/progress',
      isCompleted: completedTitles.has(t2Title),
      completedAt: completedTitles.has(t2Title) ? new Date() : null,
    });

    const t3Title = `Reassess ${item.skillName}`;
    tasksToCreate.push({
      roadmapId: roadmap._id,
      studentId,
      skillId: item.skillId,
      orderIndex: order++,
      title: t3Title,
      taskType: 'reassessment',
      description: `Retake the ${item.skillName} assessment to confirm improvement toward ${item.requiredLevel}.`,
      resourceTitle: 'Open Assessment Engine',
      resourceUrl: '/student/assessments',
      isCompleted: completedTitles.has(t3Title),
      completedAt: completedTitles.has(t3Title) ? new Date() : null,
    });
  }

  if (tasksToCreate.length === 0) {
    const tFinal = `Maintain Mastery & Capstone Project for ${gap.career.title}`;
    tasksToCreate.push({
      roadmapId: roadmap._id,
      studentId,
      skillId: null,
      orderIndex: 1,
      title: tFinal,
      taskType: 'practical_assignment',
      description: `You meet all target scores for ${gap.career.title}. Submit a capstone project for mentor verification!`,
      resourceTitle: 'Submit Project',
      resourceUrl: '/student/progress',
      isCompleted: completedTitles.has(tFinal),
      completedAt: completedTitles.has(tFinal) ? new Date() : null,
    });
  }

  const createdTasks = await RoadmapTask.insertMany(tasksToCreate);
  const completedCount = createdTasks.filter((t) => t.isCompleted).length;

  return {
    roadmap,
    tasks: createdTasks,
    completedCount,
    totalCount: createdTasks.length,
    progressPercentage: createdTasks.length > 0 ? Math.round((completedCount / createdTasks.length) * 100) : 0,
  };
}

export async function getStudentRoadmap(studentId, institutionId, careerIdOverride = null) {
  const profile = await StudentProfile.findOne({ userId: studentId }).lean();
  const careerId = careerIdOverride || profile?.targetCareerId;
  if (!careerId) return null;

  const roadmap = await Roadmap.findOne({ studentId, careerId }).lean();
  if (!roadmap) {
    return generateOrUpdateRoadmap(studentId, institutionId, careerId);
  }

  const tasks = await RoadmapTask.find({ roadmapId: roadmap._id }).populate('skillId', 'name').sort({ orderIndex: 1 }).lean();
  const completedCount = tasks.filter((t) => t.isCompleted).length;

  return {
    roadmap,
    tasks,
    completedCount,
    totalCount: tasks.length,
    progressPercentage: tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0,
  };
}

export async function recordProgressEvent({ studentId, institutionId, skillId = null, eventType, score = 0, note = '' }) {
  await ProgressRecord.create({
    studentId,
    institutionId,
    skillId,
    eventType,
    score,
    note,
  });
}
