export type QuestionType = 'single' | 'multiple' | 'judge' | 'fill' | 'short' | 'case'
export type Difficulty = 'easy' | 'medium' | 'hard'
export type MasterLevel = '掌握' | '了解'

export const QUESTION_TYPE_LABEL: Record<QuestionType, string> = {
  single: '单选题',
  multiple: '多选题',
  judge: '判断题',
  fill: '填空题',
  short: '简答题',
  case: '案例分析题',
}

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: '简单',
  medium: '中等',
  hard: '困难',
}

export interface Question {
  id: number
  course_id: number | null
  chapter_id: number | null
  knowledge_point_id: number | null
  type: QuestionType
  difficulty: Difficulty
  difficulty_coef?: number | null
  ability?: string | null
  question: string
  options: string[] | null
  answer: string
  analysis: string
  score: number
  source?: string
  status?: string
  created_at?: string
  course_name?: string | null
  chapter_title?: string | null
  kp_name?: string | null
}

export interface KnowledgePoint {
  id: number
  course_id: number
  chapter_id: number | null
  name: string
  description?: string
  master_level: MasterLevel
  learning_objective?: string
  chapter_title?: string
  questionCount?: number
}

export interface Course {
  id: number
  name: string
  description?: string
  chapterCount?: number
  kpCount?: number
  questionCount?: number
}

export interface Chapter {
  id: number
  course_id: number
  title: string
  hours?: number | null
  order_no?: number
  kpCount?: number
  questionCount?: number
}

export interface Paper {
  id: number
  name: string
  course_id: number
  config?: string
  created_at?: string
  questionCount?: number
}

export const DEFAULT_SCORE: Record<QuestionType, number> = {
  single: 2,
  multiple: 3,
  judge: 1,
  fill: 2,
  short: 5,
  case: 10,
}

/** 组卷默认题型配额：单选 30×1 + 多选 10×2 + 简答 6×5 + 案例分析 2×10 = 100 分 */
export interface ExamPlanRow {
  key: number
  type: QuestionType
  count: number
  score: number
}

export const DEFAULT_EXAM_PLAN: Omit<ExamPlanRow, 'key'>[] = [
  { type: 'single', count: 30, score: 1 },
  { type: 'multiple', count: 10, score: 2 },
  { type: 'short', count: 6, score: 5 },
  { type: 'case', count: 2, score: 10 },
]

export const EXAM_FULL_SCORE = 100
