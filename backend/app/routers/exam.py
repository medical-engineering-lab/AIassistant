import json
import random

from fastapi import APIRouter, Depends, HTTPException

from .. import db
from ..auth import current_user
from ..schemas import (
    DIFFICULTY_LABEL,
    TYPE_LABEL,
    ChapterPlanItem,
    ChapterQuota,
    ExamGenerateByChapterIn,
    ExamGenerateByKpIn,
    ExamGenerateIn,
    PaperAddQuestionsIn,
    PaperQuestionPatchIn,
    PaperQuestionsIn,
    PaperRenameIn,
    row_to_question,
)

from .schedules import schedule_stats  # 课表学时统计（理论 / 实验学时）

router = APIRouter(prefix="/exam", tags=["exam"], dependencies=[Depends(current_user)])

TYPE_ORDER = {"single": 1, "multiple": 2, "judge": 3, "fill": 4, "short": 5, "case": 6}


def _split_by_difficulty(items: list[dict], total: int, ratio: dict) -> list[dict]:
    """按难度比例从候选题中抽题，不足时从其余题目补齐。"""
    if total <= 0 or not items:
        return []
    easy_n = round(ratio.get("easy", 30) / 100 * total)
    medium_n = round(ratio.get("medium", 60) / 100 * total)
    hard_n = max(0, total - easy_n - medium_n)
    buckets: dict[str, list] = {"easy": [], "medium": [], "hard": []}
    for q in items:
        buckets.setdefault(q.get("difficulty", "medium"), []).append(q)

    picked: list[dict] = []
    used: set[int] = set()
    for diff, n in (("easy", easy_n), ("medium", medium_n), ("hard", hard_n)):
        for q in random.sample(buckets.get(diff, []), min(n, len(buckets.get(diff, [])))):
            if q["id"] not in used:
                used.add(q["id"])
                picked.append(q)
    if len(picked) < total:
        rest = [q for q in items if q["id"] not in used]
        random.shuffle(rest)
        picked.extend(rest[: total - len(picked)])
    return picked[:total]


def _merge_plan(plan: list) -> list[dict]:
    """合并同一题型的重复配置（数量累加，分值取最后一次）。"""
    merged: dict[str, dict] = {}
    for item in plan:
        if item.count <= 0:
            continue
        cur = merged.get(item.type)
        if cur:
            cur["count"] += item.count
            cur["score"] = item.score
        else:
            merged[item.type] = {"type": item.type, "count": item.count, "score": item.score}
    return sorted(merged.values(), key=lambda x: TYPE_ORDER.get(x["type"], 9))


def _deal_copies(candidates: list[dict], per_paper: int, copies: int) -> list[list[dict]]:
    """把候选题按「份」切片发放，尽量让各份之间没有重复题目。

    题库充足时各份完全不重叠；题库不足时循环复用，复用次数尽量均摊。
    """
    if per_paper <= 0 or not candidates:
        return [[] for _ in range(copies)]
    pool: list[dict] = list(candidates)
    random.shuffle(pool)
    out: list[list[dict]] = []
    for i in range(copies):
        start = (i * per_paper) % len(pool)
        picked = [pool[(start + k) % len(pool)] for k in range(min(per_paper, len(pool)))]
        out.append(picked)
    return out


def _overlap_rate(a: list[int], b: list[int]) -> float:
    """两份试卷的题目重复率 = 重复题数 / 试卷题量（取较小的一份为基数）。"""
    if not a or not b:
        return 0.0
    return len(set(a) & set(b)) / min(len(set(a)), len(set(b)))


@router.post("/generate")
def generate_paper(body: ExamGenerateIn, user: dict = Depends(current_user)):
    if not body.courseId:
        raise HTTPException(400, "课程必填")
    sql = "SELECT * FROM questions WHERE user_id = ? AND course_id = ?"
    params: list = [user["id"], body.courseId]
    if body.chapterIds:
        sql += " AND chapter_id IN (%s)" % ",".join("?" * len(body.chapterIds))
        params.extend(body.chapterIds)
    if body.types:
        sql += " AND type IN (%s)" % ",".join("?" * len(body.types))
        params.extend(body.types)
    pool = db.query(sql, params)
    if not pool:
        raise HTTPException(400, "该范围下没有可用题目，请先出题或导入")

    ratio = body.ratio or {"easy": 30, "medium": 60, "hard": 10}
    copies = max(1, min(50, body.copies or 1))
    max_overlap = body.maxOverlap if body.maxOverlap is not None else 0.2
    # plan 显式传入（哪怕为空数组）就走配额模式；未传才走旧的「总题量」模式
    plan = _merge_plan(body.plan) if body.plan is not None else []
    if body.plan is not None and not plan:
        raise HTTPException(400, "请至少配置一种题型的数量")
    warnings: list[str] = []

    # ---- 组一份卷：返回 [(question_row, score)] ----
    def build_one(picked_by_type: dict[str, list[dict]], score_of_type: dict[str, int]) -> list[tuple[dict, int]]:
        items: list[tuple[dict, int]] = []
        for t, qs in picked_by_type.items():
            for q in qs:
                items.append((q, score_of_type.get(t, q.get("score") or 2)))
        items.sort(key=lambda x: (TYPE_ORDER.get(x[0]["type"], 9), x[0]["id"]))
        return items

    if plan:
        by_type: dict[str, list] = {}
        for q in pool:
            by_type.setdefault(q["type"], []).append(q)

        # 每种题型抽出的「大池子」（保持难度比例），再按份切片发放
        need_total = {item["type"]: item["count"] * copies for item in plan}
        deal_by_type: dict[str, list[list[dict]]] = {}
        score_of_type: dict[str, int] = {}
        plan_stats: list[dict] = []
        for item in plan:
            t = item["type"]
            score_of_type[t] = item["score"]
            candidates = by_type.get(t, [])
            if not candidates:
                warnings.append(f"{TYPE_LABEL.get(t, t)}：题库中没有可用题目，已跳过")
                deal_by_type[t] = [[] for _ in range(copies)]
                plan_stats.append(
                    {
                        "type": t,
                        "typeLabel": TYPE_LABEL.get(t, t),
                        "requested": item["count"],
                        "picked": 0,
                        "score": item["score"],
                        "subtotal": 0,
                        "available": 0,
                    }
                )
                continue
            # 大池子：按难度比例抽 min(需要总数, 可用数) 题
            pool_of_type = _split_by_difficulty(candidates, min(need_total[t], len(candidates)), ratio)
            if len(pool_of_type) < item["count"]:
                warnings.append(
                    f"{TYPE_LABEL.get(t, t)}：题库不足，每份需要 {item['count']} 题，实际可用 {len(pool_of_type)} 题"
                )
            deal_by_type[t] = _deal_copies(pool_of_type, item["count"], copies)
            plan_stats.append(
                {
                    "type": t,
                    "typeLabel": TYPE_LABEL.get(t, t),
                    "requested": item["count"],
                    "picked": len(deal_by_type[t][0]) if deal_by_type[t] else 0,
                    "score": item["score"],
                    "subtotal": (len(deal_by_type[t][0]) if deal_by_type[t] else 0) * item["score"],
                    "available": len(candidates),
                }
            )

        papers_items: list[list[tuple[dict, int]]] = []
        for i in range(copies):
            picked_by_type = {t: lists[i] for t, lists in deal_by_type.items()}
            papers_items.append(build_one(picked_by_type, score_of_type))
        config = {"plan": plan, "ratio": ratio, "types": [p["type"] for p in plan], "copies": copies}
    else:
        # ---- 兼容旧逻辑：只给总题量 ----
        if not body.count:
            raise HTTPException(400, "课程与题量必填")
        pool_of_all = _split_by_difficulty(pool, min(body.count * copies, len(pool)), ratio)
        deal = _deal_copies(pool_of_all, body.count, copies)
        papers_items = []
        for i in range(copies):
            qs = deal[i]
            papers_items.append([(q, q.get("score") or 2) for q in qs])
        plan_stats = []
        config = {"count": body.count, "ratio": ratio, "types": body.types, "copies": copies}

    if not any(papers_items):
        raise HTTPException(400, "没有抽到任何题目，请调整题型配额或先补充题库")

    # ---- 校验并尽量降低份间重复率 ----
    id_lists = [[q["id"] for q, _ in items] for items in papers_items]
    for i in range(copies):
        for j in range(i + 1, copies):
            rate = _overlap_rate(id_lists[i], id_lists[j])
            if rate > max_overlap + 1e-9:
                # 尝试把重复题替换成「别的份没用到」的题目
                spare_by_type: dict[str, list[dict]] = {}
                if plan:
                    for q in pool:
                        t = q["type"]
                        used_all = set()
                        for k, ids in enumerate(id_lists):
                            if k != j:
                                used_all |= set(ids)
                        if q["id"] not in used_all:
                            spare_by_type.setdefault(t, []).append(q)
                replaced = 0
                if spare_by_type:
                    for pos, (q, sc) in enumerate(papers_items[j]):
                        if _overlap_rate(id_lists[i], id_lists[j]) <= max_overlap + 1e-9:
                            break
                        if q["id"] in set(id_lists[i]):
                            spare = spare_by_type.get(q["type"]) or []
                            if spare:
                                nq = spare.pop()
                                if nq["id"] in set(id_lists[j]):
                                    continue
                                papers_items[j][pos] = (nq, sc)
                                id_lists[j][pos] = nq["id"]
                                replaced += 1
                rate = _overlap_rate(id_lists[i], id_lists[j])
                if rate > max_overlap + 1e-9:
                    warnings.append(
                        f"第 {i + 1} 份与第 {j + 1} 份重复率 {rate:.0%}，高于设定上限 {max_overlap:.0%}"
                        + (f"（已替换 {replaced} 题，题库同类题目不足）" if replaced else "（题库同类题目不足）")
                    )

    base_name = (body.name or "自动组卷").strip() or "自动组卷"
    created: list[dict] = []
    with db.transaction() as conn:
        for i, items in enumerate(papers_items):
            if not items:
                continue
            total_score = sum(sc for _, sc in items)
            pname = base_name if copies == 1 else f"{base_name}-{i + 1}"
            cur = conn.execute(
                "INSERT INTO papers (user_id, name, course_id, config, total_score) VALUES (?, ?, ?, ?, ?)",
                (user["id"], pname, body.courseId, json.dumps(config, ensure_ascii=False), total_score),
            )
            paper_id = cur.lastrowid
            conn.executemany(
                "INSERT INTO paper_items (paper_id, question_id, score) VALUES (?, ?, ?)",
                [(paper_id, q["id"], sc) for q, sc in items],
            )
            created.append(
                {
                    "id": paper_id,
                    "name": pname,
                    "count": len(items),
                    "totalScore": total_score,
                    "questionIds": [q["id"] for q, _ in items],
                }
            )

    if not created:
        raise HTTPException(400, "没有抽到任何题目，请调整题型配额或先补充题库")

    # 两两重复率矩阵
    pairs = []
    max_rate = 0.0
    for i in range(len(created)):
        for j in range(i + 1, len(created)):
            rate = _overlap_rate(created[i]["questionIds"], created[j]["questionIds"])
            max_rate = max(max_rate, rate)
            pairs.append({"a": created[i]["id"], "b": created[j]["id"], "rate": round(rate, 4)})
    for c in created:
        c.pop("questionIds", None)

    return {
        "papers": created,
        # 兼容旧前端字段
        "paperId": created[0]["id"],
        "count": created[0]["count"],
        "totalScore": created[0]["totalScore"],
        "plan": plan_stats,
        "warnings": warnings,
        "overlap": {"max": round(max_rate, 4), "limit": max_overlap, "pairs": pairs},
    }


@router.post("/generate-by-kp")
def generate_paper_by_kp(body: ExamGenerateByKpIn, user: dict = Depends(current_user)):
    """按「知识点 × 题型 × 数量」矩阵组卷。

    前端把矩阵展开成扁平 plan：每条 = 知识点 + 题型 + 数量 + 分值（可选指定难度）。
    抽题时优先指定难度，不足自动用该知识点同题型的其他难度补齐并提示。
    """
    if not body.courseId:
        raise HTTPException(400, "课程必填")
    plan = [p for p in body.plan if p.count > 0]
    if not plan:
        raise HTTPException(400, "请至少给一个知识点设置题量")

    kp_ids = sorted({p.kpId for p in plan})
    ph = ",".join("?" * len(kp_ids))
    kps = db.query(
        f"""SELECT kp.id, kp.name, kp.chapter_id, c.title AS chapter_title
            FROM knowledge_points kp LEFT JOIN chapters c ON kp.chapter_id = c.id
            WHERE kp.id IN ({ph})""",
        kp_ids,
    )
    kp_map = {r["id"]: r for r in kps}
    missing = [p.kpId for p in plan if p.kpId not in kp_map]
    if missing:
        raise HTTPException(400, f"知识点不存在：{missing[:5]}")

    ph2 = ",".join("?" * len(kp_ids))
    pool = db.query(
        f"SELECT * FROM questions WHERE user_id = ? AND course_id = ? AND knowledge_point_id IN ({ph2})",
        [user["id"], body.courseId, *kp_ids],
    )
    # 分桶：(kpId, type) -> {difficulty: [question]}
    buckets: dict[tuple, dict[str, list]] = {}
    for q in pool:
        buckets.setdefault((q["knowledge_point_id"], q["type"]), {}).setdefault(
            q["difficulty"] or "medium", []
        ).append(q)

    copies = max(1, min(50, body.copies or 1))
    warnings: list[str] = []
    deal_by_item: list[list[list[dict]]] = []  # 每条配置 -> 每份 -> 题目列表
    plan_stats: list[dict] = []

    for p in plan:
        kp = kp_map[p.kpId]
        label = f"{kp['name']}·{TYPE_LABEL.get(p.type, p.type)}"
        bucket = buckets.get((p.kpId, p.type), {})
        avail = sum(len(v) for v in bucket.values())
        stat = {
            "kpId": p.kpId,
            "kpName": kp["name"],
            "chapterTitle": kp.get("chapter_title") or "",
            "type": p.type,
            "typeLabel": TYPE_LABEL.get(p.type, p.type),
            "difficulty": p.difficulty,
            "requested": p.count,
            "picked": 0,
            "score": p.score,
            "available": avail,
            "subtotal": 0,
        }
        if not avail:
            warnings.append(f"{label}：该知识点下没有此类题目，已跳过")
            deal_by_item.append([[] for _ in range(copies)])
            plan_stats.append(stat)
            continue

        picked_pool: list[dict] = []
        if p.difficulty in ("easy", "medium", "hard"):
            prefer = list(bucket.get(p.difficulty, []))
            random.shuffle(prefer)
            picked_pool = prefer[: p.count * copies]
            if len(picked_pool) < p.count * copies:
                others = [q for d, qs in bucket.items() if d != p.difficulty for q in qs]
                random.shuffle(others)
                picked_pool += others[: p.count * copies - len(picked_pool)]
                if others:
                    warnings.append(
                        f"{label}：难度「{DIFFICULTY_LABEL.get(p.difficulty, p.difficulty)}」题目不足，已用其他难度补齐"
                    )
        else:
            allq = [q for qs in bucket.values() for q in qs]
            random.shuffle(allq)
            picked_pool = allq[: p.count * copies]

        got = min(p.count, len(picked_pool))
        if len(picked_pool) < p.count:
            warnings.append(f"{label}：题库不足，每份需要 {p.count} 题，实际可用 {len(picked_pool)} 题")
        deal_by_item.append(_deal_copies(picked_pool, p.count, copies))
        stat["picked"] = got
        stat["subtotal"] = got * p.score
        plan_stats.append(stat)

    papers_items: list[list[tuple[dict, int]]] = []
    for i in range(copies):
        items: list[tuple[dict, int]] = []
        for per_copy, p in zip(deal_by_item, plan):
            for q in per_copy[i]:
                items.append((q, p.score))
        items.sort(key=lambda x: (TYPE_ORDER.get(x[0]["type"], 9), x[0]["id"]))
        papers_items.append(items)

    if not any(papers_items):
        raise HTTPException(400, "没有抽到任何题目，请检查知识点下的题库或先补充题目")

    # 份间重复率统计（题池按知识点切分后较小，只提示不强制替换）
    id_lists = [[q["id"] for q, _ in items] for items in papers_items]
    pairs, max_rate = [], 0.0
    for i in range(copies):
        for j in range(i + 1, copies):
            rate = _overlap_rate(id_lists[i], id_lists[j])
            max_rate = max(max_rate, rate)
            pairs.append({"a": i + 1, "b": j + 1, "rate": round(rate, 4)})
            if rate > body.maxOverlap + 1e-9:
                warnings.append(
                    f"第 {i + 1} 份与第 {j + 1} 份重复率 {rate:.0%}，高于上限 {body.maxOverlap:.0%}（该知识点题库不足）"
                )

    base_name = (body.name or "按知识点组卷").strip() or "按知识点组卷"
    config = {
        "mode": "by-kp",
        "plan": [p.model_dump() for p in plan],
        "copies": copies,
    }
    created: list[dict] = []
    with db.transaction() as conn:
        for i, items in enumerate(papers_items):
            if not items:
                continue
            total_score = sum(sc for _, sc in items)
            pname = base_name if copies == 1 else f"{base_name}-{i + 1}"
            cur = conn.execute(
                "INSERT INTO papers (user_id, name, course_id, config, total_score) VALUES (?, ?, ?, ?, ?)",
                (user["id"], pname, body.courseId, json.dumps(config, ensure_ascii=False), total_score),
            )
            paper_id = cur.lastrowid
            conn.executemany(
                "INSERT INTO paper_items (paper_id, question_id, score) VALUES (?, ?, ?)",
                [(paper_id, q["id"], sc) for q, sc in items],
            )
            created.append(
                {
                    "id": paper_id,
                    "name": pname,
                    "count": len(items),
                    "totalScore": total_score,
                    "questionIds": [q["id"] for q, _ in items],
                }
            )

    if not created:
        raise HTTPException(400, "没有抽到任何题目，请检查知识点下的题库或先补充题目")

    for c in created:
        c.pop("questionIds", None)
    return {
        "papers": created,
        "paperId": created[0]["id"],
        "count": created[0]["count"],
        "totalScore": created[0]["totalScore"],
        "plan": plan_stats,
        "warnings": warnings,
        "overlap": {"max": round(max_rate, 4), "limit": body.maxOverlap, "pairs": pairs},
    }


@router.get("/chapter-stats")
def chapter_stats(courseId: int, user: dict = Depends(current_user)):
    """统计「章节 × 题型」的可用题量（含难度细分），供按章节设置题量时使用。"""
    chapters = db.query(
        "SELECT id, title FROM chapters WHERE course_id = ? ORDER BY id", (courseId,)
    )
    rows = db.query(
        """SELECT chapter_id, type, difficulty, COUNT(*) n
             FROM questions
            WHERE user_id = ? AND course_id = ?
            GROUP BY chapter_id, type, difficulty""",
        (user["id"], courseId),
    )
    matrix: dict[str, dict[str, dict]] = {}
    for r in rows:
        key = str(r["chapter_id"])
        cell = matrix.setdefault(key, {}).setdefault(
            r["type"], {"total": 0, "easy": 0, "medium": 0, "hard": 0}
        )
        diff = r["difficulty"] or "medium"
        cell["total"] += r["n"]
        cell[diff] = cell.get(diff, 0) + r["n"]

    diff_rows = db.query(
        "SELECT difficulty, COUNT(*) n FROM questions WHERE user_id = ? AND course_id = ? GROUP BY difficulty",
        (user["id"], courseId),
    )
    ability_rows = db.query(
        "SELECT ability, COUNT(*) n FROM questions WHERE user_id = ? AND course_id = ? GROUP BY ability",
        (user["id"], courseId),
    )
    difficulty = {r["difficulty"] or "medium": r["n"] for r in diff_rows}
    ability = {(r["ability"] or "记忆"): r["n"] for r in ability_rows}
    return {
        "chapters": [{"id": c["id"], "title": c["title"]} for c in chapters],
        "matrix": matrix,
        "difficulty": difficulty,
        "ability": ability,
        "total": sum(difficulty.values()),
    }


@router.post("/generate-by-chapter")
def generate_paper_by_chapter(body: ExamGenerateByChapterIn, user: dict = Depends(current_user)):
    """按「题型 × 章节 × 数量」组卷。

    前端配置：每种题型给出各章要出的题量（如单选：第一章 5 题、第二章 5 题……共 30 题）。
    抽题时优先指定难度，不足自动用同章节同题型的其他难度补齐并提示。
    """
    if not body.courseId:
        raise HTTPException(400, "课程必填")
    # 展开成扁平条目：(题型, 分值, 难度, 章节, 数量)
    flat: list[tuple[ChapterPlanItem, ChapterQuota]] = []
    for item in body.plan:
        for cq in item.chapters or []:
            if cq.count > 0:
                flat.append((item, cq))
    if not flat:
        raise HTTPException(400, "请先在题型里给章节设置题量")

    chapter_ids = sorted({cq.chapterId for _, cq in flat})
    ph = ",".join("?" * len(chapter_ids))
    chaps = db.query(
        f"SELECT id, title FROM chapters WHERE id IN ({ph}) AND course_id = ?",
        [*chapter_ids, body.courseId],
    )
    ch_map = {r["id"]: r for r in chaps}
    missing = [cid for cid in chapter_ids if cid not in ch_map]
    if missing:
        raise HTTPException(400, f"章节不存在或不属于该课程：{missing[:5]}")

    ph2 = ",".join("?" * len(chapter_ids))
    pool = db.query(
        f"SELECT * FROM questions WHERE user_id = ? AND course_id = ? AND chapter_id IN ({ph2})",
        [user["id"], body.courseId, *chapter_ids],
    )
    # 分桶：(chapterId, type) -> {difficulty: [question]}
    buckets: dict[tuple, dict[str, list]] = {}
    for q in pool:
        buckets.setdefault((q["chapter_id"], q["type"]), {}).setdefault(
            q["difficulty"] or "medium", []
        ).append(q)

    copies = max(1, min(50, body.copies or 1))
    warnings: list[str] = []
    deal_by_item: list[list[list[dict]]] = []
    plan_stats: list[dict] = []

    for item, cq in flat:
        ch = ch_map[cq.chapterId]
        label = f"{ch['title']}·{TYPE_LABEL.get(item.type, item.type)}"
        bucket = buckets.get((cq.chapterId, item.type), {})
        avail = sum(len(v) for v in bucket.values())
        stat = {
            "type": item.type,
            "typeLabel": TYPE_LABEL.get(item.type, item.type),
            "chapterId": cq.chapterId,
            "chapterTitle": ch["title"],
            "difficulty": item.difficulty,
            "requested": cq.count,
            "picked": 0,
            "score": item.score,
            "available": avail,
            "subtotal": 0,
        }
        if not avail:
            warnings.append(f"{label}：该章节下没有此类题目，已跳过")
            deal_by_item.append([[] for _ in range(copies)])
            plan_stats.append(stat)
            continue

        picked_pool: list[dict] = []
        if item.difficulty in ("easy", "medium", "hard"):
            prefer = list(bucket.get(item.difficulty, []))
            random.shuffle(prefer)
            picked_pool = prefer[: cq.count * copies]
            if len(picked_pool) < cq.count * copies:
                others = [q for d, qs in bucket.items() if d != item.difficulty for q in qs]
                random.shuffle(others)
                picked_pool += others[: cq.count * copies - len(picked_pool)]
                if others:
                    warnings.append(
                        f"{label}：难度「{DIFFICULTY_LABEL.get(item.difficulty, item.difficulty)}」题目不足，已用其他难度补齐"
                    )
        else:
            allq = [q for qs in bucket.values() for q in qs]
            random.shuffle(allq)
            picked_pool = allq[: cq.count * copies]

        got = min(cq.count, len(picked_pool))
        if len(picked_pool) < cq.count:
            warnings.append(f"{label}：题库不足，每份需要 {cq.count} 题，实际可用 {len(picked_pool)} 题")
        deal_by_item.append(_deal_copies(picked_pool, cq.count, copies))
        stat["picked"] = got
        stat["subtotal"] = got * item.score
        plan_stats.append(stat)

    papers_items: list[list[tuple[dict, int]]] = []
    for i in range(copies):
        items: list[tuple[dict, int]] = []
        for per_copy, (item, _cq) in zip(deal_by_item, flat):
            for q in per_copy[i]:
                items.append((q, item.score))
        items.sort(key=lambda x: (TYPE_ORDER.get(x[0]["type"], 9), x[0]["id"]))
        papers_items.append(items)

    if not any(papers_items):
        raise HTTPException(400, "没有抽到任何题目，请检查章节下的题库或先补充题目")

    id_lists = [[q["id"] for q, _ in items] for items in papers_items]
    pairs, max_rate = [], 0.0
    for i in range(copies):
        for j in range(i + 1, copies):
            rate = _overlap_rate(id_lists[i], id_lists[j])
            max_rate = max(max_rate, rate)
            pairs.append({"a": i + 1, "b": j + 1, "rate": round(rate, 4)})
            if rate > body.maxOverlap + 1e-9:
                warnings.append(
                    f"第 {i + 1} 份与第 {j + 1} 份重复率 {rate:.0%}，高于上限 {body.maxOverlap:.0%}（该章节题库不足）"
                )

    def summarize(items: list[tuple[dict, int]]) -> dict:
        difficulty: dict[str, int] = {"easy": 0, "medium": 0, "hard": 0}
        ability: dict[str, int] = {}
        by_type: dict[str, dict] = {}
        by_chapter: dict[int, dict] = {}
        for q, sc in items:
            d = q.get("difficulty") or "medium"
            difficulty[d] = difficulty.get(d, 0) + 1
            ab = q.get("ability") or "记忆"
            ability[ab] = ability.get(ab, 0) + 1
            t = by_type.setdefault(
                q["type"], {"type": q["type"], "typeLabel": TYPE_LABEL.get(q["type"], q["type"]),
                            "count": 0, "score": sc, "subtotal": 0}
            )
            t["count"] += 1
            t["subtotal"] += sc
            c = by_chapter.setdefault(
                q.get("chapter_id") or 0,
                {"chapterId": q.get("chapter_id"), "chapterTitle": ch_map.get(q.get("chapter_id"), {}).get("title", ""),
                 "count": 0},
            )
            c["count"] += 1
        return {
            "count": len(items),
            "totalScore": sum(sc for _, sc in items),
            "difficulty": difficulty,
            "ability": ability,
            "byType": sorted(by_type.values(), key=lambda x: TYPE_ORDER.get(x["type"], 9)),
            "byChapter": sorted(by_chapter.values(), key=lambda x: x["chapterId"] or 0),
        }

    base_name = (body.name or "按章节组卷").strip() or "按章节组卷"
    config = {
        "mode": "by-chapter",
        "plan": [p.model_dump() for p in body.plan],
        "copies": copies,
    }
    created: list[dict] = []
    summaries: list[dict] = []
    with db.transaction() as conn:
        for i, items in enumerate(papers_items):
            if not items:
                continue
            total_score = sum(sc for _, sc in items)
            pname = base_name if copies == 1 else f"{base_name}-{i + 1}"
            cur = conn.execute(
                "INSERT INTO papers (user_id, name, course_id, config, total_score) VALUES (?, ?, ?, ?, ?)",
                (user["id"], pname, body.courseId, json.dumps(config, ensure_ascii=False), total_score),
            )
            paper_id = cur.lastrowid
            conn.executemany(
                "INSERT INTO paper_items (paper_id, question_id, score) VALUES (?, ?, ?)",
                [(paper_id, q["id"], sc) for q, sc in items],
            )
            created.append(
                {"id": paper_id, "name": pname, "count": len(items), "totalScore": total_score}
            )
            summaries.append({"paperId": paper_id, "name": pname, **summarize(items)})

    if not created:
        raise HTTPException(400, "没有抽到任何题目，请检查章节下的题库或先补充题目")

    return {
        "papers": created,
        "paperId": created[0]["id"],
        "count": created[0]["count"],
        "totalScore": created[0]["totalScore"],
        "plan": plan_stats,
        "summary": summaries[0] if summaries else None,
        "summaries": summaries,
        "warnings": warnings,
        "overlap": {"max": round(max_rate, 4), "limit": body.maxOverlap, "pairs": pairs},
    }


@router.get("/pool-stats")
def pool_stats(courseId: int, chapterIds: str | None = None, user: dict = Depends(current_user)):
    """统计指定范围下各题型的可用题量，便于设置题型配额。"""
    sql = "SELECT type, COUNT(*) n FROM questions WHERE user_id = ? AND course_id = ?"
    params: list = [user["id"], courseId]
    ids = [int(x) for x in (chapterIds or "").split(",") if x.strip().isdigit()]
    if ids:
        sql += " AND chapter_id IN (%s)" % ",".join("?" * len(ids))
        params.extend(ids)
    sql += " GROUP BY type"
    stats = {r["type"]: r["n"] for r in db.query(sql, params)}
    return {"stats": stats, "total": sum(stats.values())}


@router.get("")
def list_papers(user: dict = Depends(current_user)):
    papers = db.query(
        """SELECT p.*, c.name AS course_name FROM papers p
           LEFT JOIN courses c ON c.id = p.course_id
           WHERE p.user_id = ? ORDER BY p.id DESC""",
        (user["id"],),
    )
    for p in papers:
        p["questionCount"] = db.get(
            "SELECT COUNT(*) n FROM paper_items WHERE paper_id = ?", (p["id"],)
        )["n"]
        if p.get("total_score") in (None, 0):
            p["totalScore"] = db.get(
                "SELECT COALESCE(SUM(COALESCE(score,0)),0) s FROM paper_items WHERE paper_id = ?",
                (p["id"],),
            )["s"]
        else:
            p["totalScore"] = p["total_score"]
    return {"papers": papers}


@router.get("/{paper_id}")
def get_paper(paper_id: int, user: dict = Depends(current_user)):
    paper = db.get("SELECT * FROM papers WHERE id = ? AND user_id = ?", (paper_id, user["id"]))
    if not paper:
        raise HTTPException(404, "试卷不存在")
    rows = db.query(
        """SELECT q.*, pi.score AS paper_score FROM paper_items pi
           JOIN questions q ON q.id = pi.question_id
           WHERE pi.paper_id = ? ORDER BY pi.id""",
        (paper_id,),
    )
    questions = []
    for r in rows:
        q = row_to_question(r)
        # 试卷内分值以组卷方案为准，未记录时回退题目自带分值
        q["score"] = r["paper_score"] if r["paper_score"] is not None else q["score"]
        questions.append(q)
    total = paper.get("total_score")
    if total in (None, 0):
        total = sum(q["score"] or 0 for q in questions)
    return {"paper": paper, "questions": questions, "totalScore": total}


HOUR_KEYS = (
    "theoryHours",
    "experimentHours",
    "totalHours",
    "lessons",
    "theoryLessons",
    "experimentLessons",
)


def _hours_snapshot(user: dict) -> tuple[list[dict], dict]:
    """取课表学时统计（各课程 + 合计），无课表时返回空。"""
    try:
        st = schedule_stats(None, user)
    except Exception:  # noqa: BLE001
        return [], {}
    return st.get("byCourse") or [], st.get("total") or {}


def _match_course_hours(items: list[dict], name: str | None) -> dict:
    """按课程名匹配学时：先精确，再互相包含。"""
    out = {k: 0 for k in HOUR_KEYS}
    out["matchedName"] = None
    if not name or not items:
        return out
    hit = next((c for c in items if c.get("course") == name), None)
    if not hit:
        hit = next((c for c in items if name in c.get("course", "") or c.get("course", "") in name), None)
    if not hit:
        return out
    for k in HOUR_KEYS:
        out[k] = hit.get(k, 0)
    out["matchedName"] = hit.get("course")
    return out


@router.get("/{paper_id}/stats")
def paper_stats(paper_id: int, user: dict = Depends(current_user)):
    """试卷统计：题型 / 教学程度 / 难度类别 / 考核内容（章节）。"""
    paper = _owned_paper(paper_id, user)
    rows = db.query(
        """SELECT q.id, q.type, q.difficulty, q.chapter_id,
                  COALESCE(pi.score, q.score, 0) AS score,
                  COALESCE(kp.master_level, '了解') AS master_level,
                  c.title AS chapter_title, COALESCE(c.hours, 0) AS chapter_hours
           FROM paper_items pi
           JOIN questions q ON q.id = pi.question_id
           LEFT JOIN knowledge_points kp ON kp.id = q.knowledge_point_id
           LEFT JOIN chapters c ON c.id = q.chapter_id
           WHERE pi.paper_id = ? ORDER BY pi.id""",
        (paper_id,),
    )
    total_score = sum(r["score"] or 0 for r in rows)
    total_count = len(rows)

    def ratio(n: float) -> float:
        return round(n / total_score * 100, 1) if total_score else 0.0

    # 1) 题型：题量 / 每题分数 / 满分
    type_map: dict[str, dict] = {}
    for r in rows:
        d = type_map.setdefault(r["type"], {"count": 0, "total": 0, "scores": set()})
        d["count"] += 1
        d["total"] += r["score"] or 0
        d["scores"].add(r["score"] or 0)
    by_type = []
    for t, d in sorted(type_map.items(), key=lambda kv: TYPE_ORDER.get(kv[0], 99)):
        s = sorted(d["scores"])
        score_text = str(s[0]) if len(s) == 1 else f"{s[0]}~{s[-1]}"
        by_type.append(
            {
                "type": t,
                "typeLabel": TYPE_LABEL.get(t, t),
                "count": d["count"],
                "score": s[0],
                "scoreText": score_text,
                "total": d["total"],
            }
        )

    # 2) 教学程度（了解 / 掌握）：题量 / 试卷比重（分值占比）
    mastery_map: dict[str, dict] = {}
    for r in rows:
        lv = r["master_level"] or "了解"
        d = mastery_map.setdefault(lv, {"count": 0, "score": 0})
        d["count"] += 1
        d["score"] += r["score"] or 0
    by_mastery = [
        {"level": lv, "count": d["count"], "score": d["score"], "ratio": ratio(d["score"])}
        for lv, d in sorted(mastery_map.items(), key=lambda kv: (kv[0] != "掌握", kv[0]))
    ]

    # 3) 难度类别：题量 / 试卷比重（分值占比）
    diff_map: dict[str, dict] = {}
    for r in rows:
        lv = r["difficulty"] or "medium"
        d = diff_map.setdefault(lv, {"count": 0, "score": 0})
        d["count"] += 1
        d["score"] += r["score"] or 0
    by_difficulty = [
        {"difficulty": lv, "count": d["count"], "score": d["score"], "ratio": ratio(d["score"])}
        for lv, d in sorted(diff_map.items(), key=lambda kv: {"easy": 0, "medium": 1, "hard": 2}.get(kv[0], 3))
    ]

    # 4) 考核内容（章节）：学时 / 掌握内容(分) / 了解内容(分)
    ch_map: dict[int | None, dict] = {}
    for r in rows:
        key = r["chapter_id"]
        d = ch_map.setdefault(
            key,
            {
                "chapterId": key,
                "chapter": r["chapter_title"] or "",
                "hours": r["chapter_hours"] or 0,
                "masterScore": 0,
                "understandScore": 0,
                "count": 0,
            },
        )
        d["count"] += 1
        if (r["master_level"] or "了解") == "掌握":
            d["masterScore"] += r["score"] or 0
        else:
            d["understandScore"] += r["score"] or 0
    by_chapter = sorted(ch_map.values(), key=lambda d: (d["chapterId"] is None, d["chapterId"] or 0))
    for d in by_chapter:
        if not d["chapter"]:
            d["chapter"] = "未分章节"

    # ===== 课程信息（含课表理论 / 实验学时）=====
    hours_by_course, hours_total = _hours_snapshot(user)
    course = (
        db.get("SELECT id, name, description FROM courses WHERE id = ?", (paper.get("course_id"),))
        if paper.get("course_id")
        else None
    )
    course_info: dict = {
        "id": course["id"] if course else None,
        "name": course["name"] if course else "",
        "hasSchedule": bool(hours_by_course),
    }
    if course:
        course_info["chapterCount"] = db.get(
            "SELECT COUNT(*) n FROM chapters WHERE course_id = ?", (course["id"],)
        )["n"]
        course_info["kpCount"] = db.get(
            "SELECT COUNT(*) n FROM knowledge_points WHERE course_id = ?", (course["id"],)
        )["n"]
        course_info["questionCount"] = db.get(
            "SELECT COUNT(*) n FROM questions WHERE course_id = ?", (course["id"],)
        )["n"]
    course_info.update(_match_course_hours(hours_by_course, course["name"] if course else None))

    return {
        "paper": {
            "id": paper["id"],
            "name": paper["name"],
            "courseId": paper.get("course_id"),
        },
        "course": course_info,
        "hoursByCourse": hours_by_course,
        "hoursTotal": hours_total,
        "questionCount": total_count,
        "totalScore": total_score,
        "byType": by_type,
        "byMastery": by_mastery,
        "byDifficulty": by_difficulty,
        "byChapter": by_chapter,
    }


def _owned_paper(paper_id: int, user: dict) -> dict:
    """取当前用户的试卷，不存在则 404。"""
    paper = db.get("SELECT * FROM papers WHERE id = ? AND user_id = ?", (paper_id, user["id"]))
    if not paper:
        raise HTTPException(404, "试卷不存在")
    return paper


def _save_items(paper_id: int, items: list[tuple[int, int]], user: dict) -> int:
    """整体写入试卷题目并更新总分，返回总分。"""
    total = sum(score for _, score in items)
    with db.transaction() as conn:
        conn.execute("DELETE FROM paper_items WHERE paper_id = ?", (paper_id,))
        conn.executemany(
            "INSERT INTO paper_items (paper_id, question_id, score) VALUES (?, ?, ?)",
            [(paper_id, qid, score) for qid, score in items],
        )
        conn.execute("UPDATE papers SET total_score = ? WHERE id = ? AND user_id = ?", (total, paper_id, user["id"]))
    return total


def _current_items(paper_id: int) -> list[tuple[int, int]]:
    rows = db.query("SELECT question_id, score FROM paper_items WHERE paper_id = ? ORDER BY id", (paper_id,))
    return [(r["question_id"], r["score"] if r["score"] is not None else 0) for r in rows]


def _recount(paper_id: int) -> tuple[int, int]:
    """重算并返回（题量, 总分）。"""
    total = db.get("SELECT COALESCE(SUM(COALESCE(score,0)),0) s FROM paper_items WHERE paper_id = ?", (paper_id,))["s"]
    count = db.get("SELECT COUNT(*) n FROM paper_items WHERE paper_id = ?", (paper_id,))["n"]
    db.execute("UPDATE papers SET total_score = ? WHERE id = ?", (total, paper_id))
    return count, total


@router.put("/{paper_id}/questions")
def replace_paper_questions(paper_id: int, body: PaperQuestionsIn, user: dict = Depends(current_user)):
    """整体保存试卷题目（前端做完增 / 删 / 改 / 排序 后一次性提交）。"""
    _owned_paper(paper_id, user)
    ids = [it.questionId for it in body.items]
    if not ids:
        raise HTTPException(400, "试卷至少要保留一道题")
    rows = db.query(
        "SELECT id, score FROM questions WHERE user_id = ? AND id IN (%s)" % ",".join("?" * len(ids)),
        [user["id"]] + ids,
    )
    score_map = {r["id"]: r["score"] for r in rows}
    seen: set[int] = set()
    items: list[tuple[int, int]] = []
    for it in body.items:
        if it.questionId in seen:
            continue
        seen.add(it.questionId)
        if it.questionId not in score_map:
            raise HTTPException(400, f"题目 {it.questionId} 不存在")
        items.append((it.questionId, it.score if it.score is not None else (score_map[it.questionId] or 2)))
    total = _save_items(paper_id, items, user)
    return {"ok": True, "count": len(items), "totalScore": total}


@router.post("/{paper_id}/questions")
def add_paper_questions(paper_id: int, body: PaperAddQuestionsIn, user: dict = Depends(current_user)):
    """向试卷追加题目（已在卷中的自动跳过）。"""
    _owned_paper(paper_id, user)
    if not body.questionIds:
        raise HTTPException(400, "请选择要加入的题目")
    exist = {qid for qid, _ in _current_items(paper_id)}
    rows = db.query(
        "SELECT id, score FROM questions WHERE user_id = ? AND id IN (%s)"
        % ",".join("?" * len(body.questionIds)),
        [user["id"]] + list(body.questionIds),
    )
    score_map = {r["id"]: r["score"] for r in rows}
    items = _current_items(paper_id)
    added = 0
    for qid in body.questionIds:
        if qid in exist or qid not in score_map:
            continue
        items.append((qid, body.score if body.score is not None else (score_map[qid] or 2)))
        exist.add(qid)
        added += 1
    if not added:
        return {"ok": True, "added": 0, "count": len(_current_items(paper_id))}
    total = _save_items(paper_id, items, user)
    return {"ok": True, "added": added, "count": len(items), "totalScore": total}


@router.patch("/{paper_id}/questions/{question_id}")
def patch_paper_question(
    paper_id: int, question_id: int, body: PaperQuestionPatchIn, user: dict = Depends(current_user)
):
    """修改试卷中某题的分值。"""
    _owned_paper(paper_id, user)
    row = db.get("SELECT id FROM paper_items WHERE paper_id = ? AND question_id = ?", (paper_id, question_id))
    if not row:
        raise HTTPException(404, "试卷中没有这道题")
    db.execute(
        "UPDATE paper_items SET score = ? WHERE paper_id = ? AND question_id = ?",
        (body.score, paper_id, question_id),
    )
    count, total = _recount(paper_id)
    return {"ok": True, "count": count, "totalScore": total}


@router.delete("/{paper_id}/questions/{question_id}")
def remove_paper_question(paper_id: int, question_id: int, user: dict = Depends(current_user)):
    """从试卷中移除某题。"""
    _owned_paper(paper_id, user)
    db.execute("DELETE FROM paper_items WHERE paper_id = ? AND question_id = ?", (paper_id, question_id))
    count, total = _recount(paper_id)
    return {"ok": True, "count": count, "totalScore": total}


@router.get("/{paper_id}/candidates")
def paper_candidates(
    paper_id: int,
    keyword: str | None = None,
    type: str | None = None,
    difficulty: str | None = None,
    page: int = 1,
    pageSize: int = 50,
    user: dict = Depends(current_user),
):
    """可加入该试卷的题目（默认排除已在卷内的），支持关键词 / 题型 / 难度筛选。"""
    paper = _owned_paper(paper_id, user)
    clauses = ["q.user_id = ?", "q.course_id = ?"]
    params: list = [user["id"], paper["course_id"]]
    if keyword:
        clauses.append("(q.question LIKE ? OR q.answer LIKE ?)")
        params.extend([f"%{keyword}%", f"%{keyword}%"])
    if type:
        clauses.append("q.type = ?")
        params.append(type)
    if difficulty:
        clauses.append("q.difficulty = ?")
        params.append(difficulty)
    clauses.append("q.id NOT IN (SELECT question_id FROM paper_items WHERE paper_id = ?)")
    params.append(paper_id)
    where = " AND ".join(clauses)
    total = db.get(f"SELECT COUNT(*) n FROM questions q WHERE {where}", params)["n"]
    rows = db.query(
        f"SELECT q.* FROM questions q WHERE {where} ORDER BY q.id DESC LIMIT ? OFFSET ?",
        params + [pageSize, max(0, (page - 1) * pageSize)],
    )
    return {"questions": [row_to_question(r) for r in rows], "total": total, "page": page, "pageSize": pageSize}


@router.patch("/{paper_id}")
def rename_paper(paper_id: int, body: PaperRenameIn, user: dict = Depends(current_user)):
    """重命名试卷（试卷名称可在生成时指定，也可事后修改）。"""
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(400, "试卷名称不能为空")
    if len(name) > 120:
        raise HTTPException(400, "试卷名称过长（最多 120 字）")
    paper = db.get("SELECT id FROM papers WHERE id = ? AND user_id = ?", (paper_id, user["id"]))
    if not paper:
        raise HTTPException(404, "试卷不存在")
    db.execute("UPDATE papers SET name = ? WHERE id = ? AND user_id = ?", (name, paper_id, user["id"]))
    return {"ok": True, "id": paper_id, "name": name}


@router.delete("/{paper_id}")
def delete_paper(paper_id: int, user: dict = Depends(current_user)):
    with db.transaction() as conn:
        conn.execute("DELETE FROM paper_items WHERE paper_id = ?", (paper_id,))
        conn.execute("DELETE FROM papers WHERE id = ? AND user_id = ?", (paper_id, user["id"]))
    return {"ok": True}
