import mongoose from 'mongoose';

const { Schema } = mongoose;

// 1. institutions
const institutionSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, unique: true, uppercase: true },
    location: { type: String, default: '' },
    departments: { type: [String], default: ['Computer Science', 'Data Science', 'AI & Machine Learning'] },
    courses: { type: [String], default: ['B.Tech', 'B.Sc', 'MCA'] },
    semesters: { type: [String], default: ['Semester 1', 'Semester 2', 'Semester 3', 'Semester 4', 'Semester 5', 'Semester 6', 'Semester 7', 'Semester 8'] },
  },
  { timestamps: true, collection: 'institutions' }
);

// 2. users
const userSchema = new Schema(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    role: { type: String, enum: ['student', 'mentor', 'admin'], required: true, index: true },
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    department: { type: String, default: 'Computer Science' },
    specialization: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'users' }
);

// 3. studentProfiles
const studentProfileSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    college: { type: String, default: '' },
    department: { type: String, default: 'Computer Science' },
    course: { type: String, default: 'B.Tech' },
    semester: { type: String, default: 'Semester 5' },
    educationSummary: { type: String, default: '' },
    interests: { type: [String], default: [] },
    targetCareerId: { type: Schema.Types.ObjectId, ref: 'CareerRole', default: null },
  },
  { timestamps: true, collection: 'studentProfiles' }
);

// 4. mentorAssignments
const mentorAssignmentSchema = new Schema(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    mentorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'mentorAssignments' }
);
mentorAssignmentSchema.index({ mentorId: 1, studentId: 1 }, { unique: true });

// 5. careerRoles
const careerRoleSchema = new Schema(
  {
    title: { type: String, required: true, unique: true },
    slug: { type: String, required: true, unique: true },
    description: { type: String, required: true },
    responsibilities: { type: [String], default: [] },
  },
  { timestamps: true, collection: 'careerRoles' }
);

const resourceItemSchema = new Schema(
  {
    title: String,
    url: String,
    type: { type: String },
  },
  { _id: false }
);

// 6. skillLibrary
const skillLibrarySchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    slug: { type: String, required: true, unique: true },
    category: { type: String, required: true },
    description: { type: String, required: true },
    resources: {
      type: [resourceItemSchema],
      default: [],
    },
    practicalTaskPrompt: { type: String, default: '' },
  },
  { timestamps: true, collection: 'skillLibrary' }
);

// 7. careerSkillMappings
const careerSkillMappingSchema = new Schema(
  {
    careerId: { type: Schema.Types.ObjectId, ref: 'CareerRole', required: true, index: true },
    skillId: { type: Schema.Types.ObjectId, ref: 'SkillLibrary', required: true },
    requiredLevel: { type: String, enum: ['Beginner', 'Intermediate', 'Advanced'], required: true },
    requiredScore: { type: Number, required: true, min: 0, max: 100 },
    importance: { type: String, enum: ['Core', 'High', 'Supporting'], default: 'Core' },
    whyItMatters: { type: String, required: true },
  },
  { timestamps: true, collection: 'careerSkillMappings' }
);
careerSkillMappingSchema.index({ careerId: 1, skillId: 1 }, { unique: true });

// 8. assessments
const assessmentSchema = new Schema(
  {
    skillId: { type: Schema.Types.ObjectId, ref: 'SkillLibrary', required: true, index: true },
    title: { type: String, required: true },
    description: { type: String, default: '' },
    questions: {
      type: [
        {
          questionId: String,
          type: { type: String, enum: ['mcq', 'technical', 'practical'], required: true },
          difficulty: { type: String, enum: ['Beginner', 'Intermediate', 'Advanced'], default: 'Beginner' },
          prompt: { type: String, required: true },
          options: { type: [String], default: [] },
          correctAnswer: { type: String, default: '' },
          rubricKeywords: { type: [String], default: [] },
          points: { type: Number, default: 20 },
          explanation: { type: String, default: '' },
        },
      ],
      default: [],
    },
  },
  { timestamps: true, collection: 'assessments' }
);

// 9. assessmentAttempts
const assessmentAttemptSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    assessmentId: { type: Schema.Types.ObjectId, ref: 'Assessment', required: true },
    skillId: { type: Schema.Types.ObjectId, ref: 'SkillLibrary', required: true },
    answers: {
      type: [
        {
          questionId: String,
          studentAnswer: String,
          isCorrect: Boolean,
          earnedPoints: Number,
          maxPoints: Number,
          feedback: String,
        },
      ],
      default: [],
    },
    scorePercentage: { type: Number, required: true },
    determinedLevel: { type: String, enum: ['Beginner', 'Intermediate', 'Advanced'], required: true },
  },
  { timestamps: true, collection: 'assessmentAttempts' }
);

// 10. assessmentResults
const assessmentResultSchema = new Schema(
  {
    attemptId: { type: Schema.Types.ObjectId, ref: 'AssessmentAttempt', required: true, unique: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    skillId: { type: Schema.Types.ObjectId, ref: 'SkillLibrary', required: true },
    scorePercentage: { type: Number, required: true },
    proficiencyLevel: { type: String, enum: ['Beginner', 'Intermediate', 'Advanced'], required: true },
    strengths: { type: [String], default: [] },
    weakAreas: { type: [String], default: [] },
    explanation: { type: String, required: true },
  },
  { timestamps: true, collection: 'assessmentResults' }
);

// 11. skillProfiles
const skillProfileSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    skillId: { type: Schema.Types.ObjectId, ref: 'SkillLibrary', required: true },
    selfDeclaredLevel: { type: String, enum: ['None', 'Beginner', 'Intermediate', 'Advanced'], default: 'None' },
    assessedLevel: { type: String, enum: ['None', 'Beginner', 'Intermediate', 'Advanced'], default: 'None' },
    assessedScore: { type: Number, default: 0, min: 0, max: 100 },
    verificationStatus: {
      type: String,
      enum: ['self_declared', 'assessed_unverified', 'mentor_verified'],
      default: 'self_declared',
    },
    evidenceSourceType: { type: String, enum: ['manual', 'assessment', 'project_review'], default: 'manual' },
    evidenceReferenceId: { type: String, default: '' },
    evidenceSummary: { type: String, default: '' },
  },
  { timestamps: true, collection: 'skillProfiles' }
);
skillProfileSchema.index({ studentId: 1, skillId: 1 }, { unique: true });

// 12. projects
const projectSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    repoOrLiveUrl: { type: String, default: '' },
    uploadedEvidencePath: { type: String, default: '' },
    skillIds: [{ type: Schema.Types.ObjectId, ref: 'SkillLibrary' }],
    status: { type: String, enum: ['submitted', 'approved', 'changes_requested'], default: 'submitted' },
  },
  { timestamps: true, collection: 'projects' }
);

// 13. projectReviews
const projectReviewSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    mentorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    decision: { type: String, enum: ['approved', 'changes_requested'], required: true },
    reason: { type: String, required: true },
  },
  { timestamps: true, collection: 'projectReviews' }
);

// 14. roadmaps
const roadmapSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    careerId: { type: Schema.Types.ObjectId, ref: 'CareerRole', required: true },
    summary: { type: String, default: '' },
    gapSnapshot: { type: [String], default: [] },
  },
  { timestamps: true, collection: 'roadmaps' }
);
roadmapSchema.index({ studentId: 1, careerId: 1 }, { unique: true });

// 15. roadmapTasks
const roadmapTaskSchema = new Schema(
  {
    roadmapId: { type: Schema.Types.ObjectId, ref: 'Roadmap', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    skillId: { type: Schema.Types.ObjectId, ref: 'SkillLibrary', default: null },
    orderIndex: { type: Number, required: true },
    title: { type: String, required: true },
    taskType: { type: String, enum: ['concept', 'practical_assignment', 'resource', 'reassessment'], default: 'concept' },
    description: { type: String, required: true },
    resourceTitle: { type: String, default: '' },
    resourceUrl: { type: String, default: '' },
    isCompleted: { type: Boolean, default: false },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'roadmapTasks' }
);

// 16. progressRecords
const progressRecordSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    skillId: { type: Schema.Types.ObjectId, ref: 'SkillLibrary', default: null },
    eventType: { type: String, enum: ['assessment', 'task_completed', 'project_verified', 'self_declared'], required: true },
    score: { type: Number, default: 0 },
    note: { type: String, default: '' },
  },
  { timestamps: true, collection: 'progressRecords' }
);

// 17. feedback
const feedbackSchema = new Schema(
  {
    mentorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    recommendedSkills: { type: [String], default: [] },
    message: { type: String, required: true },
    improvementSuggestions: { type: String, default: '' },
  },
  { timestamps: true, collection: 'feedback' }
);

export const Institution = mongoose.model('Institution', institutionSchema);
export const User = mongoose.model('User', userSchema);
export const StudentProfile = mongoose.model('StudentProfile', studentProfileSchema);
export const MentorAssignment = mongoose.model('MentorAssignment', mentorAssignmentSchema);
export const CareerRole = mongoose.model('CareerRole', careerRoleSchema);
export const SkillLibrary = mongoose.model('SkillLibrary', skillLibrarySchema);
export const CareerSkillMapping = mongoose.model('CareerSkillMapping', careerSkillMappingSchema);
export const Assessment = mongoose.model('Assessment', assessmentSchema);
export const AssessmentAttempt = mongoose.model('AssessmentAttempt', assessmentAttemptSchema);
export const AssessmentResult = mongoose.model('AssessmentResult', assessmentResultSchema);
export const SkillProfile = mongoose.model('SkillProfile', skillProfileSchema);
export const Project = mongoose.model('Project', projectSchema);
export const ProjectReview = mongoose.model('ProjectReview', projectReviewSchema);
export const Roadmap = mongoose.model('Roadmap', roadmapSchema);
export const RoadmapTask = mongoose.model('RoadmapTask', roadmapTaskSchema);
export const ProgressRecord = mongoose.model('ProgressRecord', progressRecordSchema);
export const Feedback = mongoose.model('Feedback', feedbackSchema);
