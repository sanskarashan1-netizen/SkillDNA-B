import { db } from './connection.js';

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS institutions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      domain TEXT,
      location TEXT,
      accreditation TEXT,
      settings_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      head_name TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      degree_type TEXT NOT NULL,
      total_semesters INTEGER NOT NULL DEFAULT 8,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS semesters (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      label TEXT NOT NULL,
      academic_year TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('student', 'mentor', 'admin')),
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      avatar_url TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      notification_prefs_json TEXT DEFAULT '{"assessment":true,"assignment":true,"milestone":true,"mentor_feedback":true,"verification":true,"roadmap":true,"achievement":true}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      department_id TEXT REFERENCES departments(id),
      course_id TEXT REFERENCES courses(id),
      semester_id TEXT REFERENCES semesters(id),
      enrollment_number TEXT,
      cgpa REAL DEFAULT 0,
      phone TEXT,
      bio TEXT,
      location TEXT,
      github_url TEXT,
      linkedin_url TEXT,
      portfolio_url TEXT,
      primary_career_id TEXT,
      interest_career_ids_json TEXT DEFAULT '[]',
      weekly_hours_available INTEGER NOT NULL DEFAULT 12,
      education_json TEXT DEFAULT '[]',
      certifications_json TEXT DEFAULT '[]',
      experience_json TEXT DEFAULT '[]',
      resume_filename TEXT,
      resume_extracted_json TEXT,
      resume_uploaded_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mentor_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      department_id TEXT REFERENCES departments(id),
      title TEXT,
      specialization TEXT,
      bio TEXT
    );

    CREATE TABLE IF NOT EXISTS mentor_assignments (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      mentor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_by TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(mentor_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      is_soft_skill INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL,
      related_careers_json TEXT NOT NULL DEFAULT '[]',
      required_proficiency_default INTEGER NOT NULL DEFAULT 3,
      assessment_criteria_json TEXT NOT NULL DEFAULT '[]',
      practical_criteria_json TEXT NOT NULL DEFAULT '[]',
      related_technologies_json TEXT NOT NULL DEFAULT '[]',
      learning_resources_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS careers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      responsibilities_json TEXT NOT NULL DEFAULT '[]',
      required_technical_skills_json TEXT NOT NULL DEFAULT '[]',
      required_soft_skills_json TEXT NOT NULL DEFAULT '[]',
      proficiency_criteria_json TEXT NOT NULL DEFAULT '{}',
      recommended_projects_json TEXT NOT NULL DEFAULT '[]',
      required_tools_json TEXT NOT NULL DEFAULT '[]',
      industry_expectations_json TEXT NOT NULL DEFAULT '[]',
      relevant_roles_json TEXT NOT NULL DEFAULT '[]',
      learning_resources_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS student_skills (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
      claimed_proficiency INTEGER NOT NULL DEFAULT 0,
      assessed_proficiency INTEGER NOT NULL DEFAULT 0,
      verified_proficiency INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK(
        verification_status IN ('unverified', 'self_declared', 'assessed', 'pending_verification', 'verified', 'rejected')
      ),
      source TEXT NOT NULL DEFAULT 'manual',
      last_assessed_at TEXT,
      last_verified_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, skill_id)
    );

    CREATE TABLE IF NOT EXISTS skill_history (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      score REAL NOT NULL DEFAULT 0,
      details_json TEXT NOT NULL DEFAULT '{}',
      reference_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      career_id TEXT,
      skill_ids_json TEXT NOT NULL DEFAULT '[]',
      github_url TEXT,
      live_url TEXT,
      document_path TEXT,
      screenshot_path TEXT,
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(
        status IN ('draft', 'submitted', 'under_review', 'verified', 'changes_requested', 'rejected')
      ),
      mentor_feedback TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skill_evidences (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      evidence_type TEXT NOT NULL CHECK(
        evidence_type IN ('github_repo', 'project_url', 'document', 'screenshot', 'practical_assignment', 'coding_assessment', 'mentor_verification')
      ),
      title TEXT NOT NULL,
      url_or_path TEXT NOT NULL,
      description TEXT,
      claimed_level INTEGER NOT NULL DEFAULT 3,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      reviewer_id TEXT,
      reviewer_notes TEXT,
      verified_level INTEGER,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS question_bank (
      id TEXT PRIMARY KEY,
      skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
      career_id TEXT,
      question_type TEXT NOT NULL CHECK(
        question_type IN ('mcq', 'technical', 'coding', 'practical', 'scenario', 'project', 'soft_skill')
      ),
      difficulty INTEGER NOT NULL CHECK(difficulty BETWEEN 1 AND 5),
      prompt TEXT NOT NULL,
      options_json TEXT DEFAULT '[]',
      correct_answer TEXT,
      rubric_json TEXT DEFAULT '[]',
      explanation TEXT NOT NULL,
      starter_code TEXT,
      expected_keywords_json TEXT DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS assessments (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      career_id TEXT,
      skill_ids_json TEXT NOT NULL DEFAULT '[]',
      assessment_types_json TEXT NOT NULL DEFAULT '[]',
      duration_minutes INTEGER NOT NULL DEFAULT 20,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress', 'completed', 'abandoned')),
      current_difficulty INTEGER NOT NULL DEFAULT 1,
      consecutive_correct INTEGER NOT NULL DEFAULT 0,
      consecutive_wrong INTEGER NOT NULL DEFAULT 0,
      questions_asked_json TEXT NOT NULL DEFAULT '[]',
      answers_json TEXT NOT NULL DEFAULT '[]',
      score_percentage REAL DEFAULT 0,
      determined_proficiencies_json TEXT NOT NULL DEFAULT '{}',
      weak_areas_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS roadmaps (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      career_id TEXT NOT NULL,
      weekly_hours INTEGER NOT NULL DEFAULT 12,
      generated_from_snapshot_json TEXT NOT NULL DEFAULT '{}',
      milestones_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, career_id)
    );

    CREATE TABLE IF NOT EXISTS roadmap_tasks (
      id TEXT PRIMARY KEY,
      roadmap_id TEXT NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      milestone_index INTEGER NOT NULL,
      week_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      activity_type TEXT NOT NULL,
      skill_id TEXT,
      description TEXT NOT NULL,
      resource_url TEXT,
      estimated_minutes INTEGER NOT NULL DEFAULT 45,
      is_completed INTEGER NOT NULL DEFAULT 0,
      submission_notes TEXT,
      submission_url TEXT,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS career_simulations (
      id TEXT PRIMARY KEY,
      career_id TEXT NOT NULL REFERENCES careers(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      scenario_brief TEXT NOT NULL,
      dataset_json TEXT NOT NULL DEFAULT '{}',
      tasks_json TEXT NOT NULL DEFAULT '[]',
      rubric_json TEXT NOT NULL DEFAULT '[]',
      difficulty INTEGER NOT NULL DEFAULT 3
    );

    CREATE TABLE IF NOT EXISTS simulation_submissions (
      id TEXT PRIMARY KEY,
      simulation_id TEXT NOT NULL REFERENCES career_simulations(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      responses_json TEXT NOT NULL DEFAULT '{}',
      rubric_scores_json TEXT NOT NULL DEFAULT '[]',
      overall_score REAL NOT NULL DEFAULT 0,
      feedback_json TEXT NOT NULL DEFAULT '{}',
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mock_interviews (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      career_id TEXT NOT NULL,
      interview_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress', 'completed')),
      questions_json TEXT NOT NULL DEFAULT '[]',
      responses_json TEXT NOT NULL DEFAULT '[]',
      evaluations_json TEXT NOT NULL DEFAULT '[]',
      overall_score REAL DEFAULT 0,
      communication_feedback_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS industry_intelligence (
      id TEXT PRIMARY KEY,
      career_id TEXT NOT NULL,
      role_title TEXT NOT NULL,
      source_name TEXT NOT NULL,
      source_date TEXT NOT NULL,
      data_freshness_days INTEGER NOT NULL,
      demand_index INTEGER NOT NULL,
      yoy_growth_pct REAL NOT NULL,
      top_skills_json TEXT NOT NULL DEFAULT '[]',
      emerging_tech_json TEXT NOT NULL DEFAULT '[]',
      sample_jd_highlights_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);
}
