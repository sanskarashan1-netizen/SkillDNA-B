import bcrypt from 'bcryptjs';
import { db, toJson } from './connection.js';
import { initSchema } from './schema.js';
import {
  SEED_CAREERS,
  SEED_INDUSTRY_INTELLIGENCE,
  SEED_QUESTIONS,
  SEED_SIMULATIONS,
  SEED_SKILLS,
} from './seedCatalog.js';
import { generatePersonalizedRoadmap } from '../services/roadmapEngine.js';

export function runSeed(force = false): void {
  initSchema();

  const existingInst = db.prepare('SELECT COUNT(*) as c FROM institutions').get() as { c: number };
  if (existingInst.c > 0 && !force) {
    return;
  }

  const now = new Date().toISOString();
  const passwordHash = bcrypt.hashSync('SkillDNA@123', 10);

  // 1. Institutions (for strict multi-tenant / institution-level isolation)
  const insertInst = db.prepare(
    `INSERT OR IGNORE INTO institutions (id, name, code, domain, location, accreditation, settings_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertInst.run(
    'inst-apex',
    'Apex Institute of Technology',
    'APEX-TECH',
    'apex.edu',
    'Bengaluru, India',
    'NAAC A+ Autonomous',
    toJson({ requireMentorVerification: true, minReadinessThreshold: 70, allowStudentSelfGoals: true }),
    now
  );
  insertInst.run(
    'inst-meridian',
    'Meridian State University',
    'MSU-02',
    'meridian.edu',
    'Austin, TX',
    'ABET Accredited',
    toJson({ requireMentorVerification: true, minReadinessThreshold: 75, allowStudentSelfGoals: true }),
    now
  );

  // 2. Departments
  const insertDept = db.prepare(
    `INSERT OR IGNORE INTO departments (id, institution_id, name, code, head_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertDept.run('dept-cse', 'inst-apex', 'Computer Science & Engineering', 'CSE', 'Dr. Kavita Rao', now);
  insertDept.run('dept-dsai', 'inst-apex', 'Data Science & AI', 'DSAI', 'Dr. Arvind Menon', now);
  insertDept.run('dept-it', 'inst-apex', 'Information Technology', 'IT', 'Prof. Sneha Iyer', now);
  insertDept.run('dept-msu-cs', 'inst-meridian', 'Computing & Informatics', 'COMP', 'Dr. Marcus Vance', now);

  // 3. Courses
  const insertCourse = db.prepare(
    `INSERT OR IGNORE INTO courses (id, institution_id, department_id, name, code, degree_type, total_semesters, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertCourse.run('crs-btech-cse', 'inst-apex', 'dept-cse', 'B.Tech Computer Science', 'BT-CSE', 'Undergraduate', 8, now);
  insertCourse.run('crs-btech-ds', 'inst-apex', 'dept-dsai', 'B.Tech Data Science & AI', 'BT-DSAI', 'Undergraduate', 8, now);
  insertCourse.run('crs-bca-it', 'inst-apex', 'dept-it', 'B.Sc Cloud & Cybersecurity', 'BSC-IT', 'Undergraduate', 6, now);
  insertCourse.run('crs-msu-cs', 'inst-meridian', 'dept-msu-cs', 'B.S. Computer Science', 'BS-CS', 'Undergraduate', 8, now);

  // 4. Semesters
  const insertSem = db.prepare(
    `INSERT OR IGNORE INTO semesters (id, institution_id, course_id, number, label, academic_year, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insertSem.run('sem-apex-5', 'inst-apex', 'crs-btech-ds', 5, 'Semester 5 (Fall)', '2026-27', 1);
  insertSem.run('sem-apex-6', 'inst-apex', 'crs-btech-cse', 6, 'Semester 6 (Spring)', '2026-27', 1);
  insertSem.run('sem-apex-7', 'inst-apex', 'crs-btech-cse', 7, 'Semester 7 (Fall)', '2026-27', 1);
  insertSem.run('sem-msu-4', 'inst-meridian', 'crs-msu-cs', 4, 'Semester 4', '2026-27', 1);

  // 5. Catalog: Skills, Careers, Questions, Simulations, Industry Intelligence
  const insertSkill = db.prepare(
    `INSERT OR REPLACE INTO skills
     (id, name, slug, category, is_soft_skill, description, related_careers_json, required_proficiency_default, assessment_criteria_json, practical_criteria_json, related_technologies_json, learning_resources_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const sk of SEED_SKILLS) {
    insertSkill.run(
      sk.id,
      sk.name,
      sk.slug,
      sk.category,
      sk.isSoftSkill ? 1 : 0,
      sk.description,
      toJson(sk.relatedCareers),
      sk.requiredProficiencyDefault,
      toJson(sk.assessmentCriteria),
      toJson(sk.practicalCriteria),
      toJson(sk.relatedTechnologies),
      toJson(sk.learningResources)
    );
  }

  const insertCareer = db.prepare(
    `INSERT OR REPLACE INTO careers
     (id, name, slug, category, description, responsibilities_json, required_technical_skills_json, required_soft_skills_json, proficiency_criteria_json, recommended_projects_json, required_tools_json, industry_expectations_json, relevant_roles_json, learning_resources_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const c of SEED_CAREERS) {
    insertCareer.run(
      c.id,
      c.name,
      c.slug,
      c.category,
      c.description,
      toJson(c.responsibilities),
      toJson(c.requiredTechnicalSkills),
      toJson(c.requiredSoftSkills),
      toJson(c.proficiencyCriteria),
      toJson(c.recommendedProjects),
      toJson(c.requiredTools),
      toJson(c.industryExpectations),
      toJson(c.relevantRoles),
      toJson(c.learningResources)
    );
  }

  const insertQuestion = db.prepare(
    `INSERT OR REPLACE INTO question_bank
     (id, skill_id, career_id, question_type, difficulty, prompt, options_json, correct_answer, rubric_json, explanation, starter_code, expected_keywords_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const q of SEED_QUESTIONS) {
    insertQuestion.run(
      q.id,
      q.skillId,
      q.careerId,
      q.questionType,
      q.difficulty,
      q.prompt,
      toJson(q.options),
      q.correctAnswer,
      toJson(q.rubric),
      q.explanation,
      q.starterCode,
      toJson(q.expectedKeywords)
    );
  }

  const insertSim = db.prepare(
    `INSERT OR REPLACE INTO career_simulations
     (id, career_id, title, scenario_brief, dataset_json, tasks_json, rubric_json, difficulty)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const sim of SEED_SIMULATIONS) {
    insertSim.run(
      sim.id,
      sim.careerId,
      sim.title,
      sim.scenarioBrief,
      toJson(sim.dataset),
      toJson(sim.tasks),
      toJson(sim.rubric),
      sim.difficulty
    );
  }

  const insertInd = db.prepare(
    `INSERT OR REPLACE INTO industry_intelligence
     (id, career_id, role_title, source_name, source_date, data_freshness_days, demand_index, yoy_growth_pct, top_skills_json, emerging_tech_json, sample_jd_highlights_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const ind of SEED_INDUSTRY_INTELLIGENCE) {
    insertInd.run(
      ind.id,
      ind.careerId,
      ind.roleTitle,
      ind.sourceName,
      ind.sourceDate,
      ind.dataFreshnessDays,
      ind.demandIndex,
      ind.yoyGrowthPct,
      toJson(ind.topSkills),
      toJson(ind.emergingTech),
      toJson(ind.sampleJdHighlights)
    );
  }

  // 6. Users (Students, Mentors, Admins)
  const insertUser = db.prepare(
    `INSERT OR IGNORE INTO users (id, institution_id, role, email, password_hash, full_name, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  );

  // Primary demo accounts
  insertUser.run('usr-student-1', 'inst-apex', 'student', 'student@skilldna.edu', passwordHash, 'Aarav Sharma', now);
  insertUser.run('usr-student-2', 'inst-apex', 'student', 'ananya@skilldna.edu', passwordHash, 'Ananya Verma', now);
  insertUser.run('usr-student-3', 'inst-apex', 'student', 'rohan@skilldna.edu', passwordHash, 'Rohan Kulkarni', now);
  insertUser.run('usr-student-4', 'inst-apex', 'student', 'maya@skilldna.edu', passwordHash, 'Maya Nair', now);
  insertUser.run('usr-mentor-1', 'inst-apex', 'mentor', 'mentor@skilldna.edu', passwordHash, 'Dr. Priya Deshmukh', now);
  insertUser.run('usr-mentor-2', 'inst-apex', 'mentor', 'mentor2@skilldna.edu', passwordHash, 'Prof. Vikram Joshi', now);
  insertUser.run('usr-admin-1', 'inst-apex', 'admin', 'admin@skilldna.edu', passwordHash, 'Dr. Rajeshwari Nair', now);

  // Isolated second institution accounts
  insertUser.run('usr-msu-student', 'inst-meridian', 'student', 'other@meridian.edu', passwordHash, 'Liam Carter', now);
  insertUser.run('usr-msu-admin', 'inst-meridian', 'admin', 'admin@meridian.edu', passwordHash, 'Elena Brooks', now);

  // 7. Mentor & Student Profiles
  db.prepare(
    `INSERT OR IGNORE INTO mentor_profiles (user_id, institution_id, department_id, title, specialization, bio)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    'usr-mentor-1',
    'inst-apex',
    'dept-dsai',
    'Associate Professor & Career Mentor',
    'Data Analytics, SQL Architecture & Applied ML',
    '12+ years mentoring undergraduates into data and product analytics roles.'
  );
  db.prepare(
    `INSERT OR IGNORE INTO mentor_profiles (user_id, institution_id, department_id, title, specialization, bio)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    'usr-mentor-2',
    'inst-apex',
    'dept-cse',
    'Senior Engineering Mentor',
    'Full-Stack Web, Cloud & Cybersecurity',
    'Former principal engineer guiding capstone verification and system design.'
  );

  const insertStudentProfile = db.prepare(
    `INSERT OR IGNORE INTO student_profiles
     (user_id, institution_id, department_id, course_id, semester_id, enrollment_number, cgpa, phone, bio, location, github_url, linkedin_url, portfolio_url, primary_career_id, interest_career_ids_json, weekly_hours_available, education_json, certifications_json, experience_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insertStudentProfile.run(
    'usr-student-1',
    'inst-apex',
    'dept-dsai',
    'crs-btech-ds',
    'sem-apex-5',
    'APEX2024DS014',
    8.72,
    '+91 98450 11223',
    'Junior B.Tech Data Science student building verified SQL & Python analytics projects.',
    'Bengaluru, India',
    'https://github.com/aarav-sharma-dev',
    'https://linkedin.com/in/aarav-sharma-ds',
    'https://aarav-analytics.dev',
    'car-data-analytics',
    toJson(['car-data-science', 'car-ai']),
    14,
    toJson([
      { degree: 'B.Tech Data Science & AI', institution: 'Apex Institute of Technology', year: '2024 - 2028', score: '8.72 CGPA' },
      { degree: 'Senior Secondary (XII)', institution: 'National Public School', year: '2024', score: '94.2%' },
    ]),
    toJson([
      { name: 'Google Data Analytics Foundations', issuer: 'Coursera', year: '2026', credentialId: 'GDA-9821' },
      { name: 'PostgreSQL Essential Training', issuer: 'LinkedIn Learning', year: '2026', credentialId: 'PG-4410' },
    ]),
    toJson([
      { role: 'Data Operations Intern', organization: 'FinPulse Labs', duration: 'May 2026 - Jul 2026', summary: 'Cleaned 40k merchant records and automated weekly KPI SQL queries.' },
    ]),
    now
  );

  insertStudentProfile.run(
    'usr-student-2',
    'inst-apex',
    'dept-cse',
    'crs-btech-cse',
    'sem-apex-6',
    'APEX2024CS029',
    8.95,
    '+91 98450 44556',
    'Full-stack builder focused on React, TypeScript, and secure APIs.',
    'Bengaluru, India',
    'https://github.com/ananya-builds',
    'https://linkedin.com/in/ananya-verma',
    '',
    'car-web-dev',
    toJson(['car-software-dev', 'car-cloud']),
    16,
    toJson([{ degree: 'B.Tech Computer Science', institution: 'Apex Institute of Technology', year: '2024 - 2028', score: '8.95 CGPA' }]),
    toJson([]),
    toJson([]),
    now
  );

  insertStudentProfile.run(
    'usr-student-3',
    'inst-apex',
    'dept-cse',
    'crs-btech-cse',
    'sem-apex-7',
    'APEX2023CS088',
    8.15,
    '',
    'Aspiring AI & ML engineer working on RAG and predictive modeling.',
    'Pune, India',
    'https://github.com/rohan-k-ml',
    '',
    '',
    'car-ai',
    toJson(['car-ml']),
    10,
    toJson([{ degree: 'B.Tech Computer Science', institution: 'Apex Institute of Technology', year: '2023 - 2027', score: '8.15 CGPA' }]),
    toJson([]),
    toJson([]),
    now
  );

  insertStudentProfile.run(
    'usr-student-4',
    'inst-apex',
    'dept-it',
    'crs-bca-it',
    'sem-apex-5',
    'APEX2024IT041',
    8.4,
    '',
    'Cybersecurity enthusiast practicing OWASP audits and network defense.',
    'Bengaluru, India',
    'https://github.com/maya-sec',
    '',
    '',
    'car-cybersecurity',
    toJson(['car-cloud']),
    12,
    toJson([{ degree: 'B.Sc Cloud & Cybersecurity', institution: 'Apex Institute of Technology', year: '2024 - 2027', score: '8.40 CGPA' }]),
    toJson([]),
    toJson([]),
    now
  );

  insertStudentProfile.run(
    'usr-msu-student',
    'inst-meridian',
    'dept-msu-cs',
    'crs-msu-cs',
    'sem-msu-4',
    'MSU2025019',
    3.8,
    '',
    'Meridian State CS student (isolated institution test).',
    'Austin, TX',
    '',
    '',
    '',
    'car-software-dev',
    toJson([]),
    12,
    toJson([]),
    toJson([]),
    toJson([]),
    now
  );

  // 8. Mentor Assignments (Dr. Priya mentors Aarav, Ananya, Rohan; Prof. Vikram mentors Maya)
  const insertAssign = db.prepare(
    `INSERT OR IGNORE INTO mentor_assignments (id, institution_id, mentor_id, student_id, assigned_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertAssign.run('asg-1', 'inst-apex', 'usr-mentor-1', 'usr-student-1', 'usr-admin-1', now);
  insertAssign.run('asg-2', 'inst-apex', 'usr-mentor-1', 'usr-student-2', 'usr-admin-1', now);
  insertAssign.run('asg-3', 'inst-apex', 'usr-mentor-1', 'usr-student-3', 'usr-admin-1', now);
  insertAssign.run('asg-4', 'inst-apex', 'usr-mentor-2', 'usr-student-4', 'usr-admin-1', now);

  // 9. Student Skills (Claimed vs Assessed vs Verified clearly distinguished!)
  const insertSS = db.prepare(
    `INSERT OR IGNORE INTO student_skills
     (id, student_id, skill_id, claimed_proficiency, assessed_proficiency, verified_proficiency, verification_status, source, last_assessed_at, last_verified_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const dMinus14 = new Date(Date.now() - 14 * 86400000).toISOString();
  const dMinus7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const dMinus2 = new Date(Date.now() - 2 * 86400000).toISOString();

  // Aarav (Data Analytics student)
  insertSS.run('ss-1', 'usr-student-1', 'sk-sql', 4, 4, 4, 'verified', 'verification', dMinus7, dMinus2, now);
  insertSS.run('ss-2', 'usr-student-1', 'sk-python', 4, 3, 3, 'verified', 'verification', dMinus7, dMinus2, now);
  insertSS.run('ss-3', 'usr-student-1', 'sk-excel', 4, 3, 0, 'assessed', 'assessment', dMinus7, null, now);
  insertSS.run('ss-4', 'usr-student-1', 'sk-dataviz', 3, 3, 0, 'pending_verification', 'assessment', dMinus2, null, now);
  insertSS.run('ss-5', 'usr-student-1', 'sk-statistics', 3, 2, 0, 'assessed', 'assessment', dMinus7, null, now);
  insertSS.run('ss-6', 'usr-student-1', 'sk-powerbi', 3, 0, 0, 'self_declared', 'resume', null, null, now); // Resume claimed, NOT verified!
  insertSS.run('ss-7', 'usr-student-1', 'sk-communication', 4, 3, 3, 'verified', 'verification', dMinus7, dMinus2, now);
  insertSS.run('ss-8', 'usr-student-1', 'sk-critical-thinking', 3, 2, 0, 'assessed', 'assessment', dMinus7, null, now);

  // Other Apex students for mentor & admin analytics
  insertSS.run('ss-9', 'usr-student-2', 'sk-react', 4, 4, 4, 'verified', 'verification', dMinus7, dMinus2, now);
  insertSS.run('ss-10', 'usr-student-2', 'sk-javascript', 4, 4, 0, 'assessed', 'assessment', dMinus7, null, now);
  insertSS.run('ss-11', 'usr-student-2', 'sk-typescript', 3, 2, 0, 'assessed', 'assessment', dMinus7, null, now);
  insertSS.run('ss-12', 'usr-student-2', 'sk-nodejs', 3, 3, 0, 'pending_verification', 'assessment', dMinus2, null, now);

  insertSS.run('ss-13', 'usr-student-3', 'sk-python', 4, 3, 0, 'assessed', 'assessment', dMinus7, null, now);
  insertSS.run('ss-14', 'usr-student-3', 'sk-genai', 3, 2, 0, 'assessed', 'assessment', dMinus7, null, now);

  insertSS.run('ss-15', 'usr-student-4', 'sk-appsec', 4, 3, 3, 'verified', 'verification', dMinus7, dMinus2, now);
  insertSS.run('ss-16', 'usr-student-4', 'sk-netsec', 3, 2, 0, 'assessed', 'assessment', dMinus7, null, now);

  // 10. Skill History for Aarav's improvement timeline
  const insertHist = db.prepare(
    `INSERT OR IGNORE INTO skill_history (id, student_id, skill_id, event_type, score, details_json, reference_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertHist.run('hist-1', 'usr-student-1', 'sk-sql', 'claimed', 2, toJson({ note: 'Initial onboarding claim' }), null, dMinus14);
  insertHist.run('hist-2', 'usr-student-1', 'sk-python', 'claimed', 2, toJson({ note: 'Resume extraction (unverified)' }), null, dMinus14);
  insertHist.run('hist-3', 'usr-student-1', 'sk-sql', 'assessed', 4, toJson({ assessmentScore: 88 }), 'asmt-seed-1', dMinus7);
  insertHist.run('hist-4', 'usr-student-1', 'sk-python', 'assessed', 3, toJson({ assessmentScore: 76 }), 'asmt-seed-1', dMinus7);
  insertHist.run('hist-5', 'usr-student-1', 'sk-statistics', 'assessed', 2, toJson({ assessmentScore: 54 }), 'asmt-seed-1', dMinus7);
  insertHist.run('hist-6', 'usr-student-1', 'sk-sql', 'verified', 4, toJson({ mentor: 'Dr. Priya Deshmukh' }), 'ev-1', dMinus2);
  insertHist.run('hist-7', 'usr-student-1', 'sk-python', 'verified', 3, toJson({ mentor: 'Dr. Priya Deshmukh' }), 'ev-2', dMinus2);

  // 11. Completed Assessment record for Aarav
  db.prepare(
    `INSERT OR IGNORE INTO assessments
     (id, student_id, career_id, skill_ids_json, assessment_types_json, duration_minutes, status, current_difficulty, consecutive_correct, consecutive_wrong, questions_asked_json, answers_json, score_percentage, determined_proficiencies_json, weak_areas_json, started_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'asmt-seed-1',
    'usr-student-1',
    'car-data-analytics',
    toJson(['sk-sql', 'sk-python', 'sk-statistics']),
    toJson(['mcq', 'technical', 'coding']),
    20,
    'completed',
    4,
    2,
    0,
    toJson(['q-sql-1', 'q-sql-2', 'q-sql-3', 'q-py-2', 'q-stat-2']),
    toJson([
      { questionId: 'q-sql-1', skillId: 'sk-sql', difficulty: 1, isCorrect: true, scorePercent: 100 },
      { questionId: 'q-sql-2', skillId: 'sk-sql', difficulty: 2, isCorrect: true, scorePercent: 100 },
      { questionId: 'q-sql-3', skillId: 'sk-sql', difficulty: 3, isCorrect: true, scorePercent: 85 },
      { questionId: 'q-py-2', skillId: 'sk-python', difficulty: 2, isCorrect: true, scorePercent: 100 },
      { questionId: 'q-stat-2', skillId: 'sk-statistics', difficulty: 3, isCorrect: false, scorePercent: 48 },
    ]),
    84,
    toJson({ 'sk-sql': 4, 'sk-python': 3, 'sk-statistics': 2 }),
    toJson(['Statistics & Probability: Sample duration and seasonality bias in A/B tests']),
    dMinus7,
    dMinus7
  );

  // 12. Projects & Proof-Based Skill Evidences
  const insertProj = db.prepare(
    `INSERT OR IGNORE INTO projects
     (id, student_id, institution_id, title, description, career_id, skill_ids_json, github_url, live_url, status, mentor_feedback, reviewed_by, reviewed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertProj.run(
    'proj-1',
    'usr-student-1',
    'inst-apex',
    'FinPulse Merchant Cohort & Retention SQL Pipeline',
    'Cleaned 40,000 raw merchant rows in Python Pandas and authored PostgreSQL window-function cohort queries to surface churn drivers.',
    'car-data-analytics',
    toJson(['sk-sql', 'sk-python', 'sk-communication']),
    'https://github.com/aarav-sharma-dev/finpulse-sql-cohort',
    'https://aarav-analytics.dev/finpulse',
    'verified',
    'Clean CTE structure and thorough edge-case documentation. Approved for SQL L4 and Python L3.',
    'usr-mentor-1',
    dMinus2,
    dMinus7
  );
  insertProj.run(
    'proj-2',
    'usr-student-1',
    'inst-apex',
    'Retail Executive Sales & Margin Storyboard',
    'Interactive multi-chart visual diagnostic showing Q1-Q4 discount erosion and SKU margin leakage.',
    'car-data-analytics',
    toJson(['sk-dataviz', 'sk-excel']),
    'https://github.com/aarav-sharma-dev/retail-margin-viz',
    'https://aarav-analytics.dev/retail',
    'submitted',
    null,
    null,
    null,
    dMinus2
  );
  insertProj.run(
    'proj-3',
    'usr-student-2',
    'inst-apex',
    'CampusFlow RBAC SaaS Portal',
    'React + TypeScript + Node.js API portal with JWT auth and role isolation.',
    'car-web-dev',
    toJson(['sk-react', 'sk-nodejs']),
    'https://github.com/ananya-builds/campusflow-saas',
    'https://campusflow.vercel.app',
    'submitted',
    null,
    null,
    null,
    dMinus2
  );

  const insertEv = db.prepare(
    `INSERT OR IGNORE INTO skill_evidences
     (id, student_id, skill_id, project_id, evidence_type, title, url_or_path, description, claimed_level, status, reviewer_id, reviewer_notes, verified_level, reviewed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertEv.run(
    'ev-1',
    'usr-student-1',
    'sk-sql',
    'proj-1',
    'github_repo',
    'PostgreSQL Cohort Window Queries Repo',
    'https://github.com/aarav-sharma-dev/finpulse-sql-cohort/blob/main/queries/cohort.sql',
    'Includes DENSE_RANK, LAG retention cohorts, and EXPLAIN ANALYZE benchmarks.',
    4,
    'approved',
    'usr-mentor-1',
    'Verified query accuracy and indexing rationale.',
    4,
    dMinus2,
    dMinus7
  );
  insertEv.run(
    'ev-2',
    'usr-student-1',
    'sk-python',
    'proj-1',
    'practical_assignment',
    'Pandas Automated Null & Currency Cleaner',
    'https://github.com/aarav-sharma-dev/finpulse-sql-cohort/blob/main/etl/clean.py',
    'Handles malformed strings, duplicates, and logs data quality audit counts.',
    3,
    'approved',
    'usr-mentor-1',
    'Solid defensive parsing and unit tests.',
    3,
    dMinus2,
    dMinus7
  );
  insertEv.run(
    'ev-3',
    'usr-student-1',
    'sk-dataviz',
    'proj-2',
    'project_url',
    'Retail Margin Executive Storyboard',
    'https://aarav-analytics.dev/retail',
    'Interactive visualization deck ready for mentor inspection.',
    3,
    'pending',
    null,
    null,
    null,
    null,
    dMinus2
  );
  insertEv.run(
    'ev-4',
    'usr-student-2',
    'sk-nodejs',
    'proj-3',
    'github_repo',
    'Express RBAC Middleware & API Suite',
    'https://github.com/ananya-builds/campusflow-saas/tree/main/server',
    'JWT + role guard + Zod schema validation.',
    3,
    'pending',
    null,
    null,
    null,
    null,
    dMinus2
  );

  // 13. Generate initial Personalized Roadmap for Aarav
  generatePersonalizedRoadmap('usr-student-1', 'car-data-analytics', 14);

  // 14. Seed one completed Mock Interview for Aarav
  db.prepare(
    `INSERT OR IGNORE INTO mock_interviews
     (id, student_id, career_id, interview_type, status, questions_json, responses_json, evaluations_json, overall_score, communication_feedback_json, created_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'int-seed-1',
    'usr-student-1',
    'car-data-analytics',
    'mixed',
    'completed',
    toJson([
      { id: 'iq-1', type: 'technical', prompt: 'How do you handle duplicate rows and missing revenue values before computing monthly retention?' },
      { id: 'iq-2', type: 'scenario', prompt: 'Marketing says conversion dropped 12% yesterday. Walk through your diagnostic checklist.' },
      { id: 'iq-3', type: 'hr', prompt: 'Tell me about a time your data insight changed a team decision.' },
    ]),
    toJson([
      'First I inspect primary keys to deduplicate on unique transaction IDs, check whether missing revenue is MCAR or linked to failed payments, and document exclusions.',
      'I verify tracking pipeline health first, segment by traffic channel, device, and region, and check if a site deployment or campaign change occurred.',
      'During my FinPulse internship, I noticed SMB churn spiked after 5+ support tickets, so we flagged those accounts early and reduced churn in the pilot.',
    ]),
    toJson([
      { questionId: 'iq-1', scorePercent: 86, strengths: ['Structured deduplication & null root-cause framing'], improvements: ['Mention explicit audit row counts before/after cleaning.'] },
      { questionId: 'iq-2', scorePercent: 82, strengths: ['Checks telemetry integrity before blaming product'], improvements: ['Include comparing against same weekday prior weeks.'] },
      { questionId: 'iq-3', scorePercent: 88, strengths: ['Clear STAR structure with concrete business action'], improvements: ['Quantify the exact % churn reduction from the pilot.'] },
    ]),
    85,
    toJson({
      clarity: 'Clear and concise technical articulation',
      structure: 'Strong diagnostic ordering',
      practiceDisclaimer: 'Practice Feedback Only — AI-generated mock interview evaluation is for skill preparation and is not an employer hiring decision.',
    }),
    dMinus7,
    dMinus7
  );

  // 15. Notifications
  const insertNotif = db.prepare(
    `INSERT OR IGNORE INTO notifications (id, user_id, type, title, message, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertNotif.run('not-1', 'usr-student-1', 'verification', 'Skill Verified: SQL (Level 4)', 'Dr. Priya Deshmukh approved your PostgreSQL Cohort proof.', '/student/verification', 0, dMinus2);
  insertNotif.run('not-2', 'usr-student-1', 'roadmap', 'Roadmap Adapted', 'Your Data Analytics roadmap updated to prioritize Power BI & Statistics.', '/student/roadmap', 0, dMinus2);
  insertNotif.run('not-3', 'usr-student-1', 'assessment', 'Recommended Assessment Ready', 'Power BI is currently self-declared from your resume. Take an assessment to validate it.', '/student/assessments', 0, now);
  insertNotif.run('not-4', 'usr-mentor-1', 'verification', '2 Pending Verification Reviews', 'Aarav Sharma and Ananya Verma submitted project evidence for review.', '/mentor/reviews', 0, now);
}

// Run when invoked directly via `tsx src/db/seed.ts`
const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed.ts');
if (isDirectRun) {
  runSeed(true);
  console.log('SkillDNA database seeded successfully.');
}
