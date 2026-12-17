import { db, parseJson } from '../db/connection.js';

export interface ResumeAnalysisResult {
  extractedTextPreview: string;
  detectedSkills: Array<{
    skillId: string;
    skillName: string;
    category: string;
    suggestedClaimedLevel: number;
    verified: false;
    note: string;
  }>;
  detectedEducation: string[];
  detectedExperience: string[];
  detectedProjects: string[];
  missingInformation: string[];
  suggestions: string[];
  analyzedAt: string;
}

export async function analyzeResumeBuffer(buffer: Buffer, filename: string): Promise<ResumeAnalysisResult> {
  let rawText = '';
  try {
    // Dynamic import of pdf-parse's core lib to avoid test-file lookup quirk in some environments
    const pdfParseModule = await import('pdf-parse/lib/pdf-parse.js').catch(() => import('pdf-parse'));
    const pdfParse = (pdfParseModule.default || pdfParseModule) as (data: Buffer) => Promise<{ text: string }>;
    const parsed = await pdfParse(buffer);
    rawText = parsed.text || '';
  } catch {
    // Fallback to UTF-8 text extraction if plain text or non-standard PDF
    rawText = buffer.toString('utf8').replace(/[^\x20-\x7E\n\r]/g, ' ');
  }

  const cleanText = rawText.replace(/\s+/g, ' ').trim();
  const lower = cleanText.toLowerCase();

  // Map extracted text to SkillDNA's centralized skill library
  const allSkills = db
    .prepare('SELECT id, name, slug, category, related_technologies_json FROM skills')
    .all() as Array<{
    id: string;
    name: string;
    slug: string;
    category: string;
    related_technologies_json: string;
  }>;

  const detectedSkills: ResumeAnalysisResult['detectedSkills'] = [];
  for (const skill of allSkills) {
    const techs = parseJson<string[]>(skill.related_technologies_json, []);
    const terms = [skill.name.toLowerCase(), skill.slug.toLowerCase(), ...techs.map((t) => t.toLowerCase())];
    const matched = terms.some((term) => {
      if (term.length <= 2) {
        return new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(cleanText);
      }
      return lower.includes(term);
    });

    if (matched) {
      detectedSkills.push({
        skillId: skill.id,
        skillName: skill.name,
        category: skill.category,
        suggestedClaimedLevel: 2, // Basic self-declared estimate only; never verified!
        verified: false,
        note: 'Extracted from resume as unverified claim — requires assessment or project proof.',
      });
    }
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 3);

  const detectedEducation = lines
    .filter((l) => /(b\.?tech|b\.?e\.?|b\.?sc|m\.?tech|master|bachelor|university|college|institute|cgpa|gpa)/i.test(l))
    .slice(0, 5);

  const detectedExperience = lines
    .filter((l) => /(intern|engineer|developer|analyst|assistant|experience|worked|company|inc|ltd)/i.test(l))
    .slice(0, 6);

  const detectedProjects = lines
    .filter((l) => /(project|built|developed|implemented|created|github\.com|dashboard|platform|pipeline|app)/i.test(l))
    .slice(0, 6);

  const missingInformation: string[] = [];
  if (!/github\.com/i.test(cleanText)) missingInformation.push('GitHub repository or developer profile link');
  if (!/linkedin\.com/i.test(cleanText)) missingInformation.push('LinkedIn profile URL');
  if (detectedProjects.length === 0) missingInformation.push('Concrete academic or practical project descriptions');
  if (detectedExperience.length === 0) missingInformation.push('Internship, hackathon, or practical experience section');
  if (!/\d+%|\d+\+|\d+x|reduced|improved|increased/i.test(cleanText)) {
    missingInformation.push('Quantified impact metrics in project or internship bullet points');
  }
  if (detectedEducation.length === 0) missingInformation.push('Education degree, institution, and graduation year');

  const suggestions: string[] = [
    'All skills found in your resume are recorded strictly as self-declared (unverified). Complete adaptive assessments or submit project evidence to verify them.',
  ];
  if (missingInformation.includes('GitHub repository or developer profile link')) {
    suggestions.push('Add direct GitHub repository links to enable proof-based skill verification.');
  }
  if (missingInformation.includes('Quantified impact metrics in project or internship bullet points')) {
    suggestions.push('Rewrite project descriptions with measurable outcomes (e.g., latency reduction, dataset size, accuracy).');
  }
  if (detectedSkills.length < 4) {
    suggestions.push('Explicitly list core tools, languages, and frameworks used in each project so skill mapping is complete.');
  }

  return {
    extractedTextPreview: cleanText.slice(0, 600) || `Uploaded file: ${filename} (no selectable text found — scanned PDF?)`,
    detectedSkills,
    detectedEducation,
    detectedExperience,
    detectedProjects,
    missingInformation,
    suggestions,
    analyzedAt: new Date().toISOString(),
  };
}
