export type UserRole = 'student' | 'mentor' | 'admin';

export type ProficiencyLevel = 0 | 1 | 2 | 3 | 4 | 5;

export const PROFICIENCY_LABELS: Record<number, string> = {
  0: 'Not Assessed',
  1: 'Beginner',
  2: 'Basic',
  3: 'Intermediate',
  4: 'Advanced',
  5: 'Expert',
};

export interface AuthPayload {
  userId: string;
  role: UserRole;
  institutionId: string;
  email: string;
  fullName: string;
}

export interface CareerSkillRequirement {
  skillId: string;
  skillName: string;
  requiredLevel: number;
  importance: 'Critical' | 'High' | 'Medium';
  reason: string;
}

export interface RubricCriterion {
  criterion: string;
  maxPoints: number;
  keywords: string[];
  description: string;
}
