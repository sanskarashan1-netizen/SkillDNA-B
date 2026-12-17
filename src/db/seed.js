import bcrypt from 'bcryptjs';
import {
  Assessment,
  AssessmentAttempt,
  AssessmentResult,
  CareerRole,
  CareerSkillMapping,
  Feedback,
  Institution,
  MentorAssignment,
  ProgressRecord,
  Project,
  SkillLibrary,
  SkillProfile,
  StudentProfile,
  User,
} from '../models/index.js';
import { connectDatabase } from './connect.js';
import { generateOrUpdateRoadmap } from '../services/skillIntelligenceService.js';

export async function runSeed() {
  const existingCount = await Institution.countDocuments();
  if (existingCount > 0) {
    return;
  }

  // 1. Demo Institutions (for strict institution-level isolation)
  const apex = await Institution.create({
    name: 'Apex Institute of Technology',
    code: 'APEX-TECH',
    location: 'Bengaluru, India',
    departments: ['Computer Science', 'Data Science', 'AI & Machine Learning'],
    courses: ['B.Tech', 'B.Sc', 'MCA'],
    semesters: ['Semester 1', 'Semester 2', 'Semester 3', 'Semester 4', 'Semester 5', 'Semester 6', 'Semester 7', 'Semester 8'],
  });

  const meridian = await Institution.create({
    name: 'Meridian State University',
    code: 'MSU-02',
    location: 'Austin, TX',
    departments: ['Computing & Informatics'],
    courses: ['B.S. Computer Science'],
    semesters: ['Semester 1', 'Semester 2', 'Semester 3', 'Semester 4'],
  });

  // 2. Skill Library (Core skills for Web Developer, Data Analyst, AI/ML Engineer)
  const skillDocs = await SkillLibrary.insertMany([
    {
      name: 'HTML & CSS',
      slug: 'html-css',
      category: 'Frontend',
      description: 'Semantic HTML5, responsive layouts with Flexbox/Grid, and accessible UI styling.',
      resources: [{ title: 'MDN Web Docs: HTML & CSS', url: 'https://developer.mozilla.org/en-US/docs/Learn', type: 'Guide' }],
      practicalTaskPrompt: 'Build a responsive 2-column dashboard card layout using semantic HTML and CSS Grid.',
    },
    {
      name: 'JavaScript',
      slug: 'javascript',
      category: 'Programming',
      description: 'ES6+ syntax, asynchronous promises/async-await, DOM workflows, and clean functional logic.',
      resources: [{ title: 'JavaScript.info Modern Guide', url: 'https://javascript.info/', type: 'Interactive' }],
      practicalTaskPrompt: 'Implement an async API fetch wrapper with timeout and error handling.',
    },
    {
      name: 'React & Next.js',
      slug: 'react-nextjs',
      category: 'Frontend',
      description: 'Component composition, React hooks, state management, routing, and modern SSR/CSR patterns.',
      resources: [{ title: 'React Official Docs', url: 'https://react.dev/learn', type: 'Documentation' }],
      practicalTaskPrompt: 'Create a filterable data table component with loading and empty states.',
    },
    {
      name: 'Node.js & Express',
      slug: 'nodejs-express',
      category: 'Backend',
      description: 'REST API design, middleware, JWT authentication, validation, and database persistence.',
      resources: [{ title: 'Express.js Guide', url: 'https://expressjs.com/en/guide/routing.html', type: 'Documentation' }],
      practicalTaskPrompt: 'Build an authenticated REST endpoint with Zod input validation and role checks.',
    },
    {
      name: 'SQL',
      slug: 'sql',
      category: 'Data & Databases',
      description: 'Relational querying with JOINs, GROUP BY aggregations, CTEs, and window functions.',
      resources: [{ title: 'SQLBolt Interactive SQL', url: 'https://sqlbolt.com/', type: 'Interactive' }],
      practicalTaskPrompt: 'Write a SQL query returning top 3 customers by spend per region using CTEs.',
    },
    {
      name: 'Python',
      slug: 'python',
      category: 'Programming',
      description: 'Core Python data structures, Pandas data cleaning, scripting, and ML foundations.',
      resources: [{ title: 'Official Python Tutorial', url: 'https://docs.python.org/3/tutorial/', type: 'Documentation' }],
      practicalTaskPrompt: 'Write a Python script cleaning missing values and malformed currency strings in a CSV.',
    },
    {
      name: 'Excel',
      slug: 'excel',
      category: 'Data Analytics',
      description: 'Lookup formulas, PivotTables, conditional aggregations (SUMIFS), and KPI summary sheets.',
      resources: [{ title: 'Microsoft Excel Training', url: 'https://support.microsoft.com/en-us/excel', type: 'Guide' }],
      practicalTaskPrompt: 'Summarize monthly revenue by category using PivotTables and SUMIFS.',
    },
    {
      name: 'Statistics',
      slug: 'statistics',
      category: 'Data & AI Math',
      description: 'Descriptive metrics, distributions, hypothesis testing, p-values, and A/B experiments.',
      resources: [{ title: 'Seeing Theory Visual Statistics', url: 'https://seeing-theory.brown.edu/', type: 'Interactive' }],
      practicalTaskPrompt: 'Evaluate an A/B test dataset for statistical significance and seasonality bias.',
    },
    {
      name: 'Machine Learning',
      slug: 'machine-learning',
      category: 'AI & ML',
      description: 'Supervised/unsupervised algorithms, feature engineering, cross-validation, and evaluation metrics.',
      resources: [{ title: 'Scikit-learn User Guide', url: 'https://scikit-learn.org/stable/user_guide.html', type: 'Documentation' }],
      practicalTaskPrompt: 'Train a classification pipeline with train/test split preventing data leakage.',
    },
    {
      name: 'Data Visualization',
      slug: 'data-visualization',
      category: 'Data Analytics',
      description: 'Selecting clear charts for trends/comparisons and communicating business insights visually.',
      resources: [{ title: 'From Data to Viz', url: 'https://www.data-to-viz.com/', type: 'Reference' }],
      practicalTaskPrompt: 'Create a clean 2-chart executive report explaining customer churn drivers.',
    },
  ]);

  const sk = new Map(skillDocs.map((s) => [s.slug, s]));

  // 3. Initial 3 Career Roles
  const [webDev, dataAnalyst, aimlEng] = await CareerRole.insertMany([
    {
      title: 'Web Developer',
      slug: 'web-developer',
      description: 'Build responsive, accessible web interfaces and secure RESTful backend APIs.',
      responsibilities: [
        'Develop modular React & Next.js frontend interfaces.',
        'Design Express & MongoDB REST APIs with role-based security.',
        'Ensure responsive layout, performance, and clean testing.',
      ],
    },
    {
      title: 'Data Analyst',
      slug: 'data-analyst',
      description: 'Clean raw operational data, write analytical SQL & Python, and surface actionable business insights.',
      responsibilities: [
        'Query relational data warehouses with SQL JOINs and aggregations.',
        'Clean and analyze datasets using Python and Excel.',
        'Validate metrics with Statistics and build executive charts.',
      ],
    },
    {
      title: 'AI/ML Engineer',
      slug: 'aiml-engineer',
      description: 'Engineer predictive machine learning pipelines, statistical evaluations, and production AI services.',
      responsibilities: [
        'Build clean Python feature pipelines and ML models.',
        'Prevent data leakage and evaluate precision, recall, and ROC-AUC.',
        'Deploy reproducible AI/ML inference APIs.',
      ],
    },
  ]);

  // 4. Career Skill Mappings
  await CareerSkillMapping.insertMany([
    // Web Developer
    { careerId: webDev._id, skillId: sk.get('html-css')._id, requiredLevel: 'Intermediate', requiredScore: 70, importance: 'Core', whyItMatters: 'Semantic markup and responsive layouts are foundational for every web interface.' },
    { careerId: webDev._id, skillId: sk.get('javascript')._id, requiredLevel: 'Advanced', requiredScore: 80, importance: 'Core', whyItMatters: 'Powers client interactivity, async network calls, and Node.js servers.' },
    { careerId: webDev._id, skillId: sk.get('react-nextjs')._id, requiredLevel: 'Intermediate', requiredScore: 75, importance: 'Core', whyItMatters: 'Standard modern UI architecture for scalable SaaS applications.' },
    { careerId: webDev._id, skillId: sk.get('nodejs-express')._id, requiredLevel: 'Intermediate', requiredScore: 70, importance: 'High', whyItMatters: 'Required to build secure APIs, auth flows, and database persistence.' },
    { careerId: webDev._id, skillId: sk.get('sql')._id, requiredLevel: 'Beginner', requiredScore: 55, importance: 'Supporting', whyItMatters: 'Helps query and model structured application data reliably.' },

    // Data Analyst
    { careerId: dataAnalyst._id, skillId: sk.get('sql')._id, requiredLevel: 'Advanced', requiredScore: 80, importance: 'Core', whyItMatters: 'SQL is the primary tool for extracting and aggregating business datasets.' },
    { careerId: dataAnalyst._id, skillId: sk.get('python')._id, requiredLevel: 'Intermediate', requiredScore: 70, importance: 'Core', whyItMatters: 'Automates cleaning and exploratory analysis on messy exports.' },
    { careerId: dataAnalyst._id, skillId: sk.get('excel')._id, requiredLevel: 'Intermediate', requiredScore: 70, importance: 'High', whyItMatters: 'Essential for rapid stakeholder models, pivot reports, and KPIs.' },
    { careerId: dataAnalyst._id, skillId: sk.get('statistics')._id, requiredLevel: 'Intermediate', requiredScore: 65, importance: 'High', whyItMatters: 'Ensures experiments, averages, and correlations are statistically valid.' },
    { careerId: dataAnalyst._id, skillId: sk.get('data-visualization')._id, requiredLevel: 'Intermediate', requiredScore: 70, importance: 'High', whyItMatters: 'Turns numbers into clear visual narratives for decision-makers.' },

    // AI/ML Engineer
    { careerId: aimlEng._id, skillId: sk.get('python')._id, requiredLevel: 'Advanced', requiredScore: 85, importance: 'Core', whyItMatters: 'Primary programming language for ML frameworks and data pipelines.' },
    { careerId: aimlEng._id, skillId: sk.get('machine-learning')._id, requiredLevel: 'Advanced', requiredScore: 80, importance: 'Core', whyItMatters: 'Core modeling, regularization, cross-validation, and generalization.' },
    { careerId: aimlEng._id, skillId: sk.get('statistics')._id, requiredLevel: 'Intermediate', requiredScore: 75, importance: 'Core', whyItMatters: 'Underpins probability, loss functions, and bias-variance analysis.' },
    { careerId: aimlEng._id, skillId: sk.get('sql')._id, requiredLevel: 'Intermediate', requiredScore: 65, importance: 'High', whyItMatters: 'Required to extract training feature sets from production databases.' },
    { careerId: aimlEng._id, skillId: sk.get('nodejs-express')._id, requiredLevel: 'Beginner', requiredScore: 55, importance: 'Supporting', whyItMatters: 'Helps wrap models and AI workflows into reliable web APIs.' },
  ]);

  // 5. Assessments (MCQ + Technical + Practical per skill)
  const assessmentTemplates = [
    {
      slug: 'sql',
      title: 'SQL Proficiency Assessment',
      description: 'Evaluates filtering, JOINs, window functions, and query optimization.',
      questions: [
        { questionId: 'sql-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Which SQL clause filters individual rows BEFORE GROUP BY aggregation runs?', options: ['HAVING', 'WHERE', 'ORDER BY', 'DISTINCT'], correctAnswer: 'WHERE', points: 25, explanation: 'WHERE filters rows before grouping; HAVING filters aggregated groups.' },
        { questionId: 'sql-2', type: 'mcq', difficulty: 'Intermediate', prompt: 'What does a LEFT JOIN return when a left row has no match in the right table?', options: ['Drops the left row', 'Returns the left row with NULLs for right columns', 'Throws an error', 'Duplicates rows'], correctAnswer: 'Returns the left row with NULLs for right columns', points: 25, explanation: 'LEFT JOIN preserves all rows from the left table.' },
        { questionId: 'sql-3', type: 'technical', difficulty: 'Intermediate', prompt: 'Explain how you would rank the top 2 highest-spending customers per region in SQL.', rubricKeywords: ['sum', 'group by', 'rank', 'partition by', 'over'], points: 25, explanation: 'Aggregate spend per customer/region, then use DENSE_RANK() OVER (PARTITION BY region ORDER BY total DESC).' },
        { questionId: 'sql-4', type: 'practical', difficulty: 'Advanced', prompt: 'A query filtering on `WHERE YEAR(created_at) = 2026` is slow on 20M rows. How do you rewrite it for index usage?', rubricKeywords: ['index', 'range', '>=', '<', '2026-01-01'], points: 25, explanation: 'Avoid wrapping indexed columns in functions; use a date range `created_at >= "2026-01-01" AND created_at < "2027-01-01"`.' },
      ],
    },
    {
      slug: 'python',
      title: 'Python & Data Cleaning Assessment',
      description: 'Tests Python structures, Pandas cleaning, and safe parsing.',
      questions: [
        { questionId: 'py-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Which Python collection guarantees unique items with O(1) average lookup?', options: ['list', 'tuple', 'set', 'deque'], correctAnswer: 'set', points: 25, explanation: 'A Python set is hash-backed and stores unique elements.' },
        { questionId: 'py-2', type: 'mcq', difficulty: 'Intermediate', prompt: 'In Pandas, how do you drop rows only where the `revenue` column is NaN?', options: ['df.dropna(subset=["revenue"])', 'df.fillna("revenue")', 'df.drop("revenue")', 'df.isna()'], correctAnswer: 'df.dropna(subset=["revenue"])', points: 25, explanation: 'dropna(subset=[...]) targets missing values in specific columns.' },
        { questionId: 'py-3', type: 'technical', difficulty: 'Intermediate', prompt: 'Why is `def add(x, items=[]):` risky in Python, and how do you fix it?', rubricKeywords: ['mutable', 'shared', 'none', 'if'], points: 25, explanation: 'Default mutable lists are shared across calls; use `items=None` and initialize inside the function.' },
        { questionId: 'py-4', type: 'practical', difficulty: 'Intermediate', prompt: 'How do you safely convert `["$1,200.50", "N/A", "450"]` into floats in Python without crashing?', rubricKeywords: ['replace', 'try', 'except', 'float', 'valueerror'], points: 25, explanation: 'Strip `$` and `,`, then convert inside `try/except ValueError`.' },
      ],
    },
    {
      slug: 'excel',
      title: 'Excel & Business Modeling Assessment',
      description: 'Tests formulas, PivotTables, and data hygiene.',
      questions: [
        { questionId: 'ex-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Which Excel function sums values matching multiple criteria across columns?', options: ['SUMIF', 'SUMIFS', 'COUNTIF', 'VLOOKUP'], correctAnswer: 'SUMIFS', points: 30, explanation: 'SUMIFS evaluates multiple range/criteria pairs.' },
        { questionId: 'ex-2', type: 'mcq', difficulty: 'Intermediate', prompt: 'Which lookup function searches left or right and defaults to exact match?', options: ['VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'SUM'], correctAnswer: 'XLOOKUP', points: 35, explanation: 'XLOOKUP supports any direction and exact match by default.' },
        { questionId: 'ex-3', type: 'practical', difficulty: 'Intermediate', prompt: 'How do you clean trailing spaces and duplicate invoice rows in an Excel export before building a PivotTable?', rubricKeywords: ['trim', 'duplicate', 'unique', 'pivot'], points: 35, explanation: 'Apply TRIM() to clean spaces, Remove Duplicates on invoice ID, then insert a PivotTable.' },
      ],
    },
    {
      slug: 'statistics',
      title: 'Statistics & Experimentation Assessment',
      description: 'Covers central tendency, outliers, p-values, and experiment design.',
      questions: [
        { questionId: 'st-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Which metric is MOST resistant to extreme outliers?', options: ['Mean', 'Median', 'Range', 'Variance'], correctAnswer: 'Median', points: 30, explanation: 'Median depends only on middle rank.' },
        { questionId: 'st-2', type: 'mcq', difficulty: 'Intermediate', prompt: 'What does a p-value of 0.02 in an A/B test indicate?', options: ['2% revenue lift', '2% probability of seeing this difference if null hypothesis is true', '98% accuracy', 'Sample is biased'], correctAnswer: '2% probability of seeing this difference if null hypothesis is true', points: 35, explanation: 'p-value measures likelihood under the null hypothesis.' },
        { questionId: 'st-3', type: 'technical', difficulty: 'Intermediate', prompt: 'An A/B test ran for only 2 days during a holiday sale and showed p=0.03. Should you ship immediately? Explain.', rubricKeywords: ['holiday', 'bias', 'sample', 'week', 'representative'], points: 35, explanation: 'Holiday traffic introduces seasonality bias; run across 1-2 full regular weeks.' },
      ],
    },
    {
      slug: 'javascript',
      title: 'JavaScript Core Assessment',
      description: 'Covers event loop, async/await, closures, and ES6+.',
      questions: [
        { questionId: 'js-1', type: 'mcq', difficulty: 'Beginner', prompt: 'What logs first after synchronous code completes: a Promise `.then()` or `setTimeout(..., 0)`?', options: ['setTimeout', 'Promise .then()', 'Random', 'Both simultaneously'], correctAnswer: 'Promise .then()', points: 30, explanation: 'Promise callbacks run in the microtask queue before macrotasks like setTimeout.' },
        { questionId: 'js-2', type: 'mcq', difficulty: 'Intermediate', prompt: 'Which array method returns a new array without mutating the original?', options: ['splice', 'sort', 'map', 'push'], correctAnswer: 'map', points: 35, explanation: 'map returns a new transformed array.' },
        { questionId: 'js-3', type: 'technical', difficulty: 'Intermediate', prompt: 'Explain how async/await handles errors and how you prevent UI freezes during parallel fetches.', rubricKeywords: ['try', 'catch', 'promise.all', 'parallel'], points: 35, explanation: 'Wrap await in try/catch and use Promise.all for independent parallel requests.' },
      ],
    },
    {
      slug: 'react-nextjs',
      title: 'React & Next.js Assessment',
      description: 'Tests hooks, rendering, keys, and Next.js routing.',
      questions: [
        { questionId: 'rn-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Why avoid array index as a React `key` in lists that reorder?', options: ['Syntax error', 'Mismatches component state and DOM identity on reorder', 'Disables CSS', 'Breaks imports'], correctAnswer: 'Mismatches component state and DOM identity on reorder', points: 30, explanation: 'Keys must be stable unique IDs.' },
        { questionId: 'rn-2', type: 'mcq', difficulty: 'Intermediate', prompt: 'Which Next.js hook navigates programmatically inside a Client Component?', options: ['useRouter from next/navigation', 'useEffect', 'useId', 'useMemo'], correctAnswer: 'useRouter from next/navigation', points: 35, explanation: 'App Router Client Components use next/navigation useRouter.' },
        { questionId: 'rn-3', type: 'practical', difficulty: 'Intermediate', prompt: 'How do you handle loading, error, and empty states cleanly when fetching data in React?', rubricKeywords: ['loading', 'error', 'empty', 'state', 'finally'], points: 35, explanation: 'Track loading and error states, render skeleton/spinner while fetching, error alert on failure, and empty state when data array is 0.' },
      ],
    },
    {
      slug: 'nodejs-express',
      title: 'Node.js & Express API Assessment',
      description: 'Tests REST semantics, JWT auth, and RBAC.',
      questions: [
        { questionId: 'ne-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Which HTTP status code indicates an authenticated user lacks permission for a role-restricted route?', options: ['401', '403', '404', '500'], correctAnswer: '403', points: 30, explanation: '401 = Unauthenticated; 403 = Forbidden (unauthorized role/access).' },
        { questionId: 'ne-2', type: 'technical', difficulty: 'Intermediate', prompt: 'How do you protect Express routes against unauthorized access and invalid request bodies?', rubricKeywords: ['jwt', 'middleware', 'role', 'validate', 'zod'], points: 35, explanation: 'Verify JWT in auth middleware, enforce role checks, and validate payloads with Zod.' },
        { questionId: 'ne-3', type: 'practical', difficulty: 'Intermediate', prompt: 'How do you prevent a student from reading another student’s private profile via `/api/students/:id`?', rubricKeywords: ['req.user', '403', 'ownership', 'institution', 'check'], points: 35, explanation: 'Verify req.user.userId matches or mentor assignment/institution check passes before returning data.' },
      ],
    },
    {
      slug: 'html-css',
      title: 'HTML & CSS Layout Assessment',
      description: 'Tests semantic HTML, Flexbox/Grid, and accessibility.',
      questions: [
        { questionId: 'hc-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Which CSS layout system is designed primarily for 2D rows and columns simultaneously?', options: ['Flexbox', 'CSS Grid', 'Float', 'Inline-block'], correctAnswer: 'CSS Grid', points: 50, explanation: 'CSS Grid handles two-dimensional rows and columns.' },
        { questionId: 'hc-2', type: 'technical', difficulty: 'Intermediate', prompt: 'Name two practices that make a web form accessible for keyboard and screen-reader users.', rubricKeywords: ['label', 'for', 'contrast', 'aria', 'focus'], points: 50, explanation: 'Associate <label> elements, preserve focus indicators, ensure WCAG color contrast, and use semantic buttons.' },
      ],
    },
    {
      slug: 'machine-learning',
      title: 'Machine Learning Assessment',
      description: 'Tests leakage prevention, class imbalance, and model evaluation.',
      questions: [
        { questionId: 'ml-1', type: 'mcq', difficulty: 'Intermediate', prompt: 'For a dataset with 1% fraud cases, why is raw accuracy misleading?', options: ['Predicting 0% fraud scores 99% accuracy; track Precision/Recall/F1', 'Accuracy is only for clustering', '1% means zero signal', 'Use MSE'], correctAnswer: 'Predicting 0% fraud scores 99% accuracy; track Precision/Recall/F1', points: 50, explanation: 'Imbalanced datasets require Precision, Recall, F1, or PR-AUC.' },
        { questionId: 'ml-2', type: 'technical', difficulty: 'Advanced', prompt: 'Explain data leakage in feature scaling and how to prevent it using pipelines.', rubricKeywords: ['split', 'fit', 'train', 'test', 'pipeline'], points: 50, explanation: 'Always split train/test first, fit scalers ONLY on training folds inside a Pipeline, then transform validation/test.' },
      ],
    },
    {
      slug: 'data-visualization',
      title: 'Data Visualization Assessment',
      description: 'Tests chart selection and visual clarity.',
      questions: [
        { questionId: 'dv-1', type: 'mcq', difficulty: 'Beginner', prompt: 'Which chart best compares monthly revenue trends across 3 product lines over 24 months?', options: ['3D Pie Chart', 'Multi-line Chart', 'Radar Chart', 'Gauge'], correctAnswer: 'Multi-line Chart', points: 50, explanation: 'Line charts clearly encode continuous time-series comparisons.' },
        { questionId: 'dv-2', type: 'technical', difficulty: 'Intermediate', prompt: 'What makes a bar chart misleading and how do you fix it?', rubricKeywords: ['zero', 'axis', 'baseline', 'scale', 'label'], points: 50, explanation: 'Truncated y-axis baselines exaggerate differences; start bar charts at 0 and label units clearly.' },
      ],
    },
  ];

  for (const tpl of assessmentTemplates) {
    await Assessment.create({
      skillId: sk.get(tpl.slug)._id,
      title: tpl.title,
      description: tpl.description,
      questions: tpl.questions,
    });
  }

  // 6. Demo Users (Password: SkillDNA@123)
  const passwordHash = bcrypt.hashSync('SkillDNA@123', 10);

  const student1 = await User.create({
    institutionId: apex._id,
    role: 'student',
    fullName: 'Aarav Sharma (Demo)',
    email: 'student@skilldna.edu',
    passwordHash,
    department: 'Data Science',
  });

  const student2 = await User.create({
    institutionId: apex._id,
    role: 'student',
    fullName: 'Ananya Verma (Demo)',
    email: 'ananya@skilldna.edu',
    passwordHash,
    department: 'Computer Science',
  });

  const student3 = await User.create({
    institutionId: apex._id,
    role: 'student',
    fullName: 'Rohan Kulkarni (Demo)',
    email: 'rohan@skilldna.edu',
    passwordHash,
    department: 'AI & Machine Learning',
  });

  const mentor1 = await User.create({
    institutionId: apex._id,
    role: 'mentor',
    fullName: 'Dr. Priya Deshmukh (Demo)',
    email: 'mentor@skilldna.edu',
    passwordHash,
    department: 'Data Science',
    specialization: 'Data Analytics & SQL Architecture',
  });

  const mentor2 = await User.create({
    institutionId: apex._id,
    role: 'mentor',
    fullName: 'Prof. Vikram Joshi (Demo)',
    email: 'mentor2@skilldna.edu',
    passwordHash,
    department: 'Computer Science',
    specialization: 'Full-Stack Web & AI Engineering',
  });

  const admin1 = await User.create({
    institutionId: apex._id,
    role: 'admin',
    fullName: 'Dr. Rajeshwari Nair (Demo)',
    email: 'admin@skilldna.edu',
    passwordHash,
    department: 'Administration',
  });

  // Isolated second institution users
  await User.create({
    institutionId: meridian._id,
    role: 'student',
    fullName: 'Liam Carter (Meridian Demo)',
    email: 'other@meridian.edu',
    passwordHash,
    department: 'Computing & Informatics',
  });

  await User.create({
    institutionId: meridian._id,
    role: 'admin',
    fullName: 'Elena Brooks (Meridian Admin)',
    email: 'admin@meridian.edu',
    passwordHash,
    department: 'Administration',
  });

  // 7. Student Profiles
  await StudentProfile.insertMany([
    {
      userId: student1._id,
      institutionId: apex._id,
      college: apex.name,
      department: 'Data Science',
      course: 'B.Tech',
      semester: 'Semester 5',
      educationSummary: 'B.Tech Data Science (8.7 CGPA) — Focused on SQL pipelines and BI analytics.',
      interests: ['Business Intelligence', 'SQL Optimization', 'Product Analytics'],
      targetCareerId: dataAnalyst._id,
    },
    {
      userId: student2._id,
      institutionId: apex._id,
      college: apex.name,
      department: 'Computer Science',
      course: 'B.Tech',
      semester: 'Semester 6',
      educationSummary: 'B.Tech CSE (8.9 CGPA) — Building React & Express web apps.',
      interests: ['Frontend Engineering', 'API Design'],
      targetCareerId: webDev._id,
    },
    {
      userId: student3._id,
      institutionId: apex._id,
      college: apex.name,
      department: 'AI & Machine Learning',
      course: 'B.Tech',
      semester: 'Semester 7',
      educationSummary: 'B.Tech AI/ML (8.2 CGPA) — Predictive modeling.',
      interests: ['Machine Learning', 'Statistics'],
      targetCareerId: aimlEng._id,
    },
  ]);

  // 8. Mentor Assignments (Dr. Priya mentors Aarav & Ananya; Prof. Vikram mentors Rohan)
  await MentorAssignment.insertMany([
    { institutionId: apex._id, mentorId: mentor1._id, studentId: student1._id, assignedBy: admin1._id },
    { institutionId: apex._id, mentorId: mentor1._id, studentId: student2._id, assignedBy: admin1._id },
    { institutionId: apex._id, mentorId: mentor2._id, studentId: student3._id, assignedBy: admin1._id },
  ]);

  // 9. Demo Assessment Results, Skill Profiles, Projects & Feedback for Aarav
  const sqlAssessment = await Assessment.findOne({ skillId: sk.get('sql')._id });
  const pyAssessment = await Assessment.findOne({ skillId: sk.get('python')._id });

  const sqlAttempt = await AssessmentAttempt.create({
    studentId: student1._id,
    institutionId: apex._id,
    assessmentId: sqlAssessment._id,
    skillId: sk.get('sql')._id,
    answers: [{ questionId: 'sql-1', studentAnswer: 'WHERE', isCorrect: true, earnedPoints: 25, maxPoints: 25, feedback: 'Correct.' }],
    scorePercentage: 86,
    determinedLevel: 'Advanced',
  });

  const sqlResult = await AssessmentResult.create({
    attemptId: sqlAttempt._id,
    studentId: student1._id,
    institutionId: apex._id,
    skillId: sk.get('sql')._id,
    scorePercentage: 86,
    proficiencyLevel: 'Advanced',
    strengths: ['Filtering before aggregation', 'Window functions'],
    weakAreas: [],
    explanation: 'Demo SQL assessment score 86% (Advanced).',
  });

  const pyAttempt = await AssessmentAttempt.create({
    studentId: student1._id,
    institutionId: apex._id,
    assessmentId: pyAssessment._id,
    skillId: sk.get('python')._id,
    answers: [{ questionId: 'py-1', studentAnswer: 'set', isCorrect: true, earnedPoints: 25, maxPoints: 25, feedback: 'Correct.' }],
    scorePercentage: 72,
    determinedLevel: 'Intermediate',
  });

  const pyResult = await AssessmentResult.create({
    attemptId: pyAttempt._id,
    studentId: student1._id,
    institutionId: apex._id,
    assessmentId: pyAssessment._id,
    skillId: sk.get('python')._id,
    scorePercentage: 72,
    proficiencyLevel: 'Intermediate',
    strengths: ['Sets & Pandas dropna'],
    weakAreas: ['Exception handling in numeric cleanup'],
    explanation: 'Demo Python assessment score 72% (Intermediate).',
  });

  await SkillProfile.insertMany([
    {
      studentId: student1._id,
      institutionId: apex._id,
      skillId: sk.get('sql')._id,
      selfDeclaredLevel: 'Intermediate',
      assessedLevel: 'Advanced',
      assessedScore: 86,
      verificationStatus: 'mentor_verified',
      evidenceSourceType: 'project_review',
      evidenceReferenceId: String(sqlResult._id),
      evidenceSummary: 'Verified by Dr. Priya Deshmukh via Cohort SQL Pipeline project + 86% assessment.',
    },
    {
      studentId: student1._id,
      institutionId: apex._id,
      skillId: sk.get('python')._id,
      selfDeclaredLevel: 'Intermediate',
      assessedLevel: 'Intermediate',
      assessedScore: 72,
      verificationStatus: 'assessed_unverified',
      evidenceSourceType: 'assessment',
      evidenceReferenceId: String(pyResult._id),
      evidenceSummary: 'Assessed at 72% (Intermediate). Submit project proof for mentor verification.',
    },
    {
      studentId: student1._id,
      institutionId: apex._id,
      skillId: sk.get('excel')._id,
      selfDeclaredLevel: 'Intermediate',
      assessedLevel: 'Beginner',
      assessedScore: 45,
      verificationStatus: 'assessed_unverified',
      evidenceSourceType: 'assessment',
      evidenceSummary: 'Initial baseline 45% (Beginner).',
    },
    {
      studentId: student1._id,
      institutionId: apex._id,
      skillId: sk.get('statistics')._id,
      selfDeclaredLevel: 'Beginner',
      assessedLevel: 'None',
      assessedScore: 0,
      verificationStatus: 'self_declared',
      evidenceSourceType: 'manual',
      evidenceSummary: 'Self-declared only — take assessment to verify.',
    },
    // Ananya (student2)
    {
      studentId: student2._id,
      institutionId: apex._id,
      skillId: sk.get('javascript')._id,
      selfDeclaredLevel: 'Intermediate',
      assessedLevel: 'Intermediate',
      assessedScore: 78,
      verificationStatus: 'assessed_unverified',
      evidenceSourceType: 'assessment',
      evidenceSummary: 'Assessed at 78% (Intermediate).',
    },
    {
      studentId: student2._id,
      institutionId: apex._id,
      skillId: sk.get('react-nextjs')._id,
      selfDeclaredLevel: 'Intermediate',
      assessedLevel: 'Beginner',
      assessedScore: 48,
      verificationStatus: 'assessed_unverified',
      evidenceSourceType: 'assessment',
      evidenceSummary: 'Needs practice on hooks and state.',
    },
  ]);

  await ProgressRecord.insertMany([
    { studentId: student1._id, institutionId: apex._id, skillId: sk.get('python')._id, eventType: 'assessment', score: 72, note: 'Python baseline assessment (72%)' },
    { studentId: student1._id, institutionId: apex._id, skillId: sk.get('sql')._id, eventType: 'assessment', score: 86, note: 'SQL assessment (86%)' },
    { studentId: student1._id, institutionId: apex._id, skillId: sk.get('sql')._id, eventType: 'project_verified', score: 100, note: 'Mentor verified SQL Cohort Pipeline' },
  ]);

  await Project.insertMany([
    {
      studentId: student1._id,
      institutionId: apex._id,
      title: 'Customer Retention Cohort SQL Pipeline',
      description: 'Built PostgreSQL CTE + window function queries calculating monthly retention cohorts.',
      repoOrLiveUrl: 'https://github.com/aarav-demo/sql-cohort-pipeline',
      skillIds: [sk.get('sql')._id, sk.get('python')._id],
      status: 'approved',
    },
    {
      studentId: student1._id,
      institutionId: apex._id,
      title: 'Retail Margin & KPI Diagnostic Sheet',
      description: 'Interactive Excel + Python diagnostic workbook tracking product category margins.',
      repoOrLiveUrl: 'https://github.com/aarav-demo/retail-kpi-sheet',
      skillIds: [sk.get('excel')._id, sk.get('data-visualization')._id],
      status: 'submitted',
    },
    {
      studentId: student2._id,
      institutionId: apex._id,
      title: 'Responsive SaaS Task Board',
      description: 'React & Express task portal with role login.',
      repoOrLiveUrl: 'https://github.com/ananya-demo/task-board',
      skillIds: [sk.get('react-nextjs')._id, sk.get('nodejs-express')._id],
      status: 'submitted',
    },
  ]);

  await Feedback.create({
    mentorId: mentor1._id,
    studentId: student1._id,
    institutionId: apex._id,
    recommendedSkills: ['Statistics', 'Excel'],
    message: 'Strong SQL execution in your cohort project! Next, focus on Statistics & Excel SUMIFS before reassessment.',
    improvementSuggestions: 'Complete the Statistics assessment and add an A/B test summary section to your portfolio.',
  });

  await generateOrUpdateRoadmap(student1._id, apex._id, dataAnalyst._id);
  await generateOrUpdateRoadmap(student2._id, apex._id, webDev._id);
  await generateOrUpdateRoadmap(student3._id, apex._id, aimlEng._id);

  console.log('SkillDNA Mongoose demo data seeded successfully.');
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed.js');
if (isDirectRun) {
  await connectDatabase();
  await runSeed();
  process.exit(0);
}
