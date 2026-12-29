# AI题库管理系统（个人版）

面向多门课程的试题库管理平台：课程 / 章节 / 知识点三层结构 + 题库管理 + 数据看板 + Excel 批量导入 + 智能组卷 + AI 出题。
在原 `ai-question-bank-deploy.zip`（Express + SQLite + React）基础上重构：后端改为 **Python FastAPI + SQLite**，前端沿用并升级 React 18 + Ant Design 5 + ECharts。

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 后端 | Python 3 + **FastAPI** + Uvicorn | 单进程，接口文档 `/api/docs` |
| 数据库 | **SQLite**（标准库 sqlite3 + WAL） | 文件库 `backend/data/app.db`，可直接拷贝备份 |
| 认证 | JWT（PyJWT）+ PBKDF2-SHA256 口令散列 | 无第三方加密依赖 |
| 前端 | React 18 + Vite + TypeScript + Ant Design 5 + ECharts | 响应式：断点侧边栏 / 移动端抽屉菜单 / 表格横向滚动 |
| 导入 | openpyxl 解析入库版题库 Excel | 自动建课程、章节、知识点 |

前端构建产物由 FastAPI 直接托管，**只需启动后端一个进程**即可同时使用界面与接口。

## 快速开始

```bash
cd question-bank/backend
pip install -r requirements.txt
python scripts/import_xlsx.py     # 可选：批量导入 backend/data/import 下的题库 Excel
python run.py                     # http://127.0.0.1:8000
```

浏览器打开 <http://127.0.0.1:8000> ，管理员账号：**admin / admin123**（登录支持用户名或邮箱；请在首次部署后立即修改默认密码）。

Windows 用户也可直接双击根目录 `启动系统.bat`（自动装依赖 → 导入题库 → 启动服务）。

常用参数：`python run.py --port 8080 --reload`（`--reload` 为开发热重载）。

### 前端二次开发（可选）

`frontend/dist` 已构建好，正常只需启动后端。如需改动前端：

```bash
cd frontend
npm install          # 国内建议加 --registry=https://registry.npmmirror.com
npm run dev          # http://localhost:5173，已配置 /api 代理到 8000
npm run build        # 产物写入 frontend/dist，由后端托管
```

## 目录结构

```
question-bank/
├─ 启动系统.bat                # Windows 一键启动
├─ backend/
│  ├─ run.py                   # 服务入口
│  ├─ requirements.txt
│  ├─ data/app.db              # SQLite 数据库（本地持久化）
│  ├─ data/import/             # 待导入的题库 Excel
│  ├─ app/
│  │  ├─ main.py               # FastAPI 应用、静态托管、异常处理
│  │  ├─ db.py                 # 连接、建表、事务
│  │  ├─ auth.py               # 口令散列 + JWT + 登录依赖
│  │  ├─ importer.py           # Excel 解析与入库
│  │  ├─ seed.py               # 首次启动初始化：仅创建管理员账号
│  │  ├─ schemas.py            # Pydantic 模型
│  │  ├─ services/llm.py       # AI 出题（OpenAI 兼容，无 Key 时演示生成）
│  │  └─ routers/              # auth / courses / knowledge / questions / generate / exam / stats /
│  │                           # import / schedule / syllabus / teaching_plan / ai / admin / fs
│  └─ scripts/
│     ├─ import_xlsx.py        # 命令行批量导入
│     ├─ set_admin_account.py  # 修改管理员账号 / 密码
│     └─ fix_orphan_plans.py   # 修复课表重建后的教案归属
└─ frontend/
   ├─ src/pages/               # 登录、数据看板、课程与知识点、题库管理、题库导入、AI出题、组卷、统计、导出
   └─ dist/                    # 构建产物（由后端托管）
```

## 功能地图

- **登录认证**：登录 / 注册，JWT 鉴权，未登录自动跳转登录页，接口层统一 401
- **数据看板**：题目总数、课程数、知识点数、知识点覆盖率；难度 / 题型 / 考查能力分布图、各课程题量、课程概览、最近导入
- **课程与知识点**：课程增删改，章节增删改（自动排序），知识点增删改 + 批量导入，逐知识点统计已出题量
- **题库管理（列表 + 表单）**：
  - 列表：默认进入「第一门课程的第一章」；编号列（跨页连续）；题干、选项、课程/知识点、题型、难度、分值、来源；可展开行查看完整选项、答案与解析；课程 / 章节 / 知识点 / 题型 / 难度 / 来源 / 关键词多维筛选，服务端分页，多选批量删除
  - 批量导出：勾选后导出选中题，未勾选则导出当前筛选全部，支持 Excel / Word / PDF（文件名自动带课程-章节-题数）
  - 表单：新增 / 编辑弹窗，题型联动选项编辑（判断题自动填充正确/错误），分值按题型默认
  - 详情抽屉：题干、选项、答案、解析 / 采分点、所属课程章节知识点
- **题库导入**：Web 端拖拽上传 Excel（可指定课程名、追加 / 覆盖），或一键导入服务端 `data/import` 目录；导入记录可查
- **智能组卷**：按课程 / 章节 / 题型 + 难度比例随机抽题，生成试卷并存档
- **AI 出题**：按知识点与难度比例生成，未配置 Key 时自动降级为演示生成
- **导出中心**：Excel / Word / PDF

## 数据说明

本仓库**不包含任何课程与试题数据**：数据库（`backend/data/app.db`）与导入源 Excel 均已在 `.gitignore` 中排除。
首次启动仅创建管理员账号（`admin` / `admin123`），课程 / 章节 / 知识点 / 题目需通过「题库导入」自行录入。

## 题库导入映射规则：试题类型（单选/多选/判断/填空/简答/案例分析）、难度等级（容易 0.85 / 中等 0.65 / 难 0.4）、考查能力（记忆/分析/应用）、知识点要求（掌握/了解）均按入库版题库字段写入，选项自动补全 `A. B. C. D.` 前缀。

## API 一览

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/register` `/api/auth/login` | 注册 / 登录 |
| GET | `/api/auth/me` | 当前用户 |
| GET/POST | `/api/courses` | 课程列表 / 新建 |
| PUT/DELETE | `/api/courses/{id}` | 修改 / 删除课程（级联清数据） |
| GET/POST | `/api/courses/{id}/chapters` | 章节列表 / 新建 |
| PUT/DELETE | `/api/courses/chapters/{id}` | 章节修改 / 删除 |
| GET/POST | `/api/knowledge`（`?courseId=&chapterId=`） | 知识点列表 / 新建 |
| POST | `/api/knowledge/batch` | 知识点批量导入 |
| PUT/DELETE | `/api/knowledge/{id}` | 知识点修改 / 删除 |
| GET | `/api/questions` | 题库分页查询（课程/章节/知识点/题型/难度/来源/关键词） |
| GET/POST | `/api/questions` `/api/questions/{id}` | 题目详情 / 新增 / 修改 / 删除 |
| POST | `/api/questions/bulk-delete` | 批量删除 |
| POST | `/api/import/xlsx` | 上传 Excel 导入 |
| POST | `/api/import/local?mode=append\|replace` | 导入服务端目录题库 |
| GET | `/api/import/logs` | 导入记录 |
| GET | `/api/stats` | 看板统计 |
| POST | `/api/generate` | AI 出题 |
| POST | `/api/exam/generate`、GET `/api/exam`、`/api/exam/{id}` | 智能组卷 / 试卷列表 / 详情 |

## 测试

接口可用 `GET /api/health` 做存活检查；浏览器访问 <http://127.0.0.1:8000/api/docs> 可查看并在线调用全部接口。

自测建议：启动服务后依次验证「登录 → 新建课程/章节/知识点 → 导入题库 Excel → 数据看板统计 → 智能组卷 → 导出」，覆盖主要链路。

> 开发期的自动化测试与界面验证脚本仅用于内部回归，未随本仓库发布。
