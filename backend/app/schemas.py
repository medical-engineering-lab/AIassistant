"""Pydantic 请求/响应模型。"""
from typing import Any, Literal

from pydantic import BaseModel, Field

QuestionType = Literal["single", "multiple", "judge", "fill", "short", "case"]
Difficulty = Literal["easy", "medium", "hard"]
MasterLevel = Literal["掌握", "了解"]

DEFAULT_SCORE: dict[str, int] = {
    "single": 2,
    "multiple": 3,
    "judge": 1,
    "fill": 2,
    "short": 5,
    "case": 10,
}

TYPE_LABEL = {
    "single": "单选题",
    "multiple": "多选题",
    "judge": "判断题",
    "fill": "填空题",
    "short": "简答题",
    "case": "案例分析题",
}

DIFFICULTY_LABEL = {"easy": "简单", "medium": "中等", "hard": "困难"}


class LoginIn(BaseModel):
    email: str
    password: str


class RegisterIn(BaseModel):
    email: str
    password: str
    username: str | None = None
    name: str | None = None
    phone: str | None = None
    language: str = "zh-CN"


class ProfileUpdateIn(BaseModel):
    name: str | None = None
    phone: str | None = None
    language: str | None = None
    avatar: str | None = None
    password: str | None = None


class CourseIn(BaseModel):
    name: str
    description: str | None = None


class ChapterIn(BaseModel):
    title: str
    order_no: int | None = None
    hours: int | None = None


class ChapterUpdateIn(BaseModel):
    title: str | None = None
    order_no: int | None = None
    hours: int | None = None


class KnowledgeIn(BaseModel):
    courseId: int
    chapterId: int | None = None
    name: str
    description: str | None = None
    master_level: MasterLevel = "了解"
    learning_objective: str | None = None


class KnowledgeUpdateIn(BaseModel):
    name: str | None = None
    description: str | None = None
    master_level: MasterLevel | None = None
    learning_objective: str | None = None
    chapter_id: int | None = None


class KnowledgeBatchItem(BaseModel):
    courseId: int
    chapterId: int | None = None
    name: str
    description: str | None = None
    master_level: MasterLevel = "了解"
    learning_objective: str | None = None


class KnowledgeBatchIn(BaseModel):
    items: list[KnowledgeBatchItem]


class QuestionIn(BaseModel):
    courseId: int | None = None
    chapterId: int | None = None
    knowledgePointId: int | None = None
    type: QuestionType
    difficulty: Difficulty
    question: str
    options: list[str] | None = None
    answer: str | None = None
    analysis: str | None = None
    score: int | None = None
    difficulty_coef: float | None = None
    ability: str | None = None


class BulkDeleteIn(BaseModel):
    ids: list[int]


class GenerateIn(BaseModel):
    knowledgePointId: int
    count: int = 5
    types: list[QuestionType]
    ratio: dict[str, int] | None = None
    # False 时只返回候选题（供预览/挑选），由前端显式调用批量入库接口落库
    save: bool = True


class BulkCreateIn(BaseModel):
    """批量入库（AI 生成结果挑选后加入题库等场景）。"""

    items: list[QuestionIn]
    source: str = "manual"


class ManualQuestionIn(BaseModel):
    """手动录入 / 批量粘贴的单道题目。"""
    chapter: str = "未分章节"
    kp: str = "未分类知识点"
    master: MasterLevel = "了解"
    type: QuestionType = "single"
    difficulty: Difficulty = "medium"
    question: str
    options: list[str] | None = None
    answer: str = ""
    analysis: str = ""
    ability: str = ""
    score: int | None = None


class ManualImportIn(BaseModel):
    courseName: str
    items: list[ManualQuestionIn]
    description: str | None = None


class ExamPlanItem(BaseModel):
    """组卷方案中的一条题型配置：某题型出几题、每题几分。"""

    type: QuestionType
    count: int = Field(ge=0)
    score: int = Field(default=1, ge=0)


# 默认组卷方案：单选 30×1 + 多选 10×2 + 简答 6×5 + 案例分析 2×10 = 100 分
DEFAULT_EXAM_PLAN: list[ExamPlanItem] = [
    ExamPlanItem(type="single", count=30, score=1),
    ExamPlanItem(type="multiple", count=10, score=2),
    ExamPlanItem(type="short", count=6, score=5),
    ExamPlanItem(type="case", count=2, score=10),
]


class ExamGenerateIn(BaseModel):
    name: str | None = None
    courseId: int
    chapterIds: list[int] | None = None
    count: int = 20
    ratio: dict[str, int] | None = None
    types: list[QuestionType] | None = None
    plan: list[ExamPlanItem] | None = None
    """一次生成几份试卷（份之间题目尽量不重复）"""
    copies: int = Field(default=1, ge=1, le=50)
    """任意两份试卷之间允许的最大题目重复率（0~1，默认 20%）"""
    maxOverlap: float = Field(default=0.2, ge=0, le=1)


class KpPlanItem(BaseModel):
    """按知识点组卷的一条配置：知识点 × 题型 × 数量（可指定难度）。"""

    kpId: int
    type: QuestionType
    count: int = Field(default=0, ge=0, le=200)
    score: int = Field(default=2, ge=0, le=100)
    """难度分布：easy / medium / hard；空 = 不限（按题库实际难度抽）"""
    difficulty: str | None = None


class ExamGenerateByKpIn(BaseModel):
    """「按知识点设置题目量」组卷入参：矩阵由前端展开成扁平列表。"""

    name: str | None = None
    courseId: int
    plan: list[KpPlanItem]
    copies: int = Field(default=1, ge=1, le=50)
    maxOverlap: float = Field(default=0.2, ge=0, le=1)


class ChapterQuota(BaseModel):
    """某一章在某题型下要出几题。"""

    chapterId: int
    count: int = Field(default=0, ge=0, le=200)


class ChapterPlanItem(BaseModel):
    """按章节组卷的一条配置：题型 × 分值 × 章节题量分布（可指定难度）。"""

    type: QuestionType
    score: int = Field(default=2, ge=0, le=100)
    """难度分布：easy / medium / hard；空 = 不限（按题库实际难度抽）"""
    difficulty: str | None = None
    chapters: list[ChapterQuota] = Field(default_factory=list)


class ExamGenerateByChapterIn(BaseModel):
    """「按章节设置题量」组卷入参：每种题型分别指定各章题量。"""

    name: str | None = None
    courseId: int
    plan: list[ChapterPlanItem]
    copies: int = Field(default=1, ge=1, le=50)
    maxOverlap: float = Field(default=0.2, ge=0, le=1)


class PaperRenameIn(BaseModel):
    """重命名试卷。"""

    name: str


class PaperQuestionItem(BaseModel):
    """试卷中的一道题（含本卷分值）。"""

    questionId: int
    score: int | None = None


class PaperQuestionsIn(BaseModel):
    """整体保存试卷题目（增 / 删 / 改 / 排序 后提交）。"""

    items: list[PaperQuestionItem]


class PaperAddQuestionsIn(BaseModel):
    """向试卷追加题目。"""

    questionIds: list[int]
    score: int | None = None


class PaperQuestionPatchIn(BaseModel):
    """修改试卷中某题的分值。"""

    score: int = Field(ge=0)


def row_to_question(row: dict[str, Any]) -> dict[str, Any]:
    """把数据库行转换为前端需要的题目结构。"""
    import json

    opts = row.get("options")
    try:
        options = json.loads(opts) if opts else None
    except Exception:
        options = None
    return {
        "id": row["id"],
        "course_id": row.get("course_id"),
        "chapter_id": row.get("chapter_id"),
        "knowledge_point_id": row.get("knowledge_point_id"),
        "type": row["type"],
        "difficulty": row["difficulty"],
        "difficulty_coef": row.get("difficulty_coef"),
        "ability": row.get("ability"),
        "question": row["question"],
        "options": options,
        "answer": row.get("answer") or "",
        "analysis": row.get("analysis") or "",
        "score": row.get("score") or 2,
        "source": row.get("source") or "manual",
        "status": row.get("status") or "active",
        "created_at": row.get("created_at"),
        # 列表展示用的冗余字段（仅联查时存在）
        "course_name": row.get("course_name"),
        "chapter_title": row.get("chapter_title"),
        "kp_name": row.get("kp_name"),
    }
