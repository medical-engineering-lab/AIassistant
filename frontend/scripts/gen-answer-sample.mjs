/**
 * 生成「试卷 + 文末参考答案」样例 docx，用于核对答案卷排版。
 *
 * 用法（在 frontend 目录下）：
 *   npx esbuild src/utils/paperDoc.ts --bundle --format=esm --platform=node --external:docx --outfile=.tmp/paperDoc.mjs
 *   node scripts/gen-answer-sample.mjs [输出路径]
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Packer } from 'docx'

const API = 'http://127.0.0.1:8000/api'
const OUT = process.argv[2] || path.resolve('samples', '答案卷样例.docx')

async function main() {
  const login = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@demo.com', password: 'demo123' }),
  }).then((r) => r.json())
  const token = login.token

  const courses = await fetch(`${API}/courses`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())
  const course = courses.courses[0]
  console.log('课程：', course.name)

  const want = [
    ['single', 12],
    ['multiple', 3],
    ['judge', 7],
    ['short', 2],
    ['case', 1],
  ]
  const questions = []
  for (const [type, n] of want) {
    const r = await fetch(`${API}/questions?courseId=${course.id}&type=${type}&pageSize=${n}`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json())
    questions.push(...(r.questions || []).slice(0, n))
  }
  console.log('题目数：', questions.length, questions.map((q) => q.type).join(','))

  const mod = await import(pathToFileURL(path.resolve('.tmp/paperDoc.mjs')).href)
  const doc = mod.buildPaperDocument(questions, {
    paperName: '答案卷样例',
    school: '哈尔滨医科大学大庆校区',
    examTime: '2024-2025学年第二学期',
    headerInfo: true,
    footer: true,
    withAnswer: false,
    withAnalysis: false,
    answerSheet: true,
  })
  const buf = await Packer.toBuffer(doc)
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, buf)
  console.log('已生成：', OUT, buf.length, '字节')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
