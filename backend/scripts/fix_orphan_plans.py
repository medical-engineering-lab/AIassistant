# -*- coding: utf-8 -*-
"""修复孤儿教案：教案挂在已被删除的旧课表（schedule_id 不存在）上，前端查询不到。

把这类教案的 schedule_id 改挂到该用户当前最新的课表上（仅在日期+节次能对应上时才迁移）。
"""
import sqlite3, os, sys, json, shutil

sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from app.routers.teaching_plans import _dedup_events  # noqa: E402

DB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'app.db')
con = sqlite3.connect(DB)
con.row_factory = sqlite3.Row

# 最新课表（每个用户取 id 最大的）
latest = {}
for r in con.execute("SELECT id, user_id, events FROM schedules"):
    cur = latest.get(r['user_id'])
    if not cur or r['id'] > cur['id']:
        latest[r['user_id']] = dict(r)

orphans = con.execute(
    """SELECT * FROM teaching_plans
       WHERE schedule_id NOT IN (SELECT id FROM schedules)
       ORDER BY user_id, course, date"""
).fetchall()
print(f"孤儿教案：{len(orphans)} 条")

if not orphans:
    print("无需修复")
    sys.exit(0)

shutil.copy(DB, DB + ".bak-before-orphan-fix")
print("已备份数据库")

moved = skipped = 0
for o in orphans:
    tgt = latest.get(o['user_id'])
    if not tgt:
        print(f"  #{o['id']} 用户 {o['user_id']} 没有任何课表，跳过")
        skipped += 1
        continue
    events = json.loads(tgt['events'] or '[]')
    ded = _dedup_events([e for e in events if e.get('course') == o['course']])
    ev = next((e for e in ded if e.get('date') == o['date'] and e.get('section') == o['section']), None)
    if not ev:
        print(f"  #{o['id']} {o['course']} {o['date']} {o['section']} 在当前课表里找不到对应课次，跳过")
        skipped += 1
        continue
    con.execute(
        """UPDATE teaching_plans SET schedule_id=?, teacher=?, week=?, start_time=?, end_time=?
           WHERE id=?""",
        (tgt['id'], (ev.get('teacher') or '').split(',')[0].strip(), ev.get('week'),
         ev.get('startTime'), ev.get('endTime'), o['id']),
    )
    moved += 1

con.commit()
print(f"\n迁移 {moved} 条，跳过 {skipped} 条")

print("\n迁移后按 (schedule_id, course) 统计：")
for r in con.execute("""SELECT schedule_id, course, COUNT(*) n FROM teaching_plans
                        GROUP BY schedule_id, course ORDER BY schedule_id, course"""):
    print("  ", dict(r))
con.close()
