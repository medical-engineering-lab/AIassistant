import * as XLSX from 'xlsx'
import { saveAs } from 'file-saver'
import { Packer } from 'docx'
import html2canvas from 'html2canvas'
import jsPDF from 'jspdf'
import { Question, QuestionType, QUESTION_TYPE_LABEL, DIFFICULTY_LABEL } from '../types'
import {
  buildPaperDocument,
  groupByType,
  normOption,
  shortOptions,
  typeHeading,
  ANSWER_COLS,
  TABLE_TYPES,
  PaperOptions,
} from './paperDoc'

export interface ExportOptions extends PaperOptions {
  /** PDF 用的副标题（可选，Word 不需要，页眉已含信息） */
  subtitle?: string
}

export { groupByType, typeHeading, normOption, shortOptions } from './paperDoc'

function escapeHtml(s: string): string {
  return (s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
}

// ===== Excel 导出 =====
export function exportExcel(questions: Question[], filename = '题库', opts: ExportOptions = {}) {
  const withAnswer = !!opts.withAnswer
  const withAnalysis = !!opts.withAnalysis
  const rows = questions.map((q, i) => {
    const row: Record<string, any> = {
      题号: i + 1,
      题型: QUESTION_TYPE_LABEL[q.type],
      难度: DIFFICULTY_LABEL[q.difficulty],
      题干: q.question,
      分值: q.score,
    }
    if (q.options?.length) row.选项 = q.options.join('\n')
    if (withAnswer) row.答案 = q.answer
    if (withAnalysis) row.解析 = q.analysis
    return row
  })
  const ws = XLSX.utils.json_to_sheet(rows)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, '题目')
  // 文末参考答案：另建一个 sheet
  if (opts.answerSheet !== false) {
    const ans = questions.map((q, i) => ({
      题号: i + 1,
      题型: QUESTION_TYPE_LABEL[q.type],
      答案: q.answer || '',
    }))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ans), '参考答案')
  }
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  saveAs(new Blob([out], { type: 'application/octet-stream' }), `${filename}.xlsx`)
}

// ===== Word 导出（排版严格参照标准试卷）=====
export async function exportWord(questions: Question[], title = '试题', opts: ExportOptions = {}) {
  const doc = buildPaperDocument(questions, { ...opts, paperName: opts.paperName || title })
  const blob = await Packer.toBlob(doc)
  saveAs(blob, `${opts.paperName || title}.docx`)
}

// ===== PDF 导出（与 Word 同版式：宋体五号、固定行距、选项两列）=====
export async function exportPdf(questions: Question[], title = '试题', opts: ExportOptions = {}) {
  const node = document.createElement('div')
  node.style.cssText =
    'position:fixed;left:-9999px;top:0;width:700px;padding:44px 48px;background:#fff;' +
    'font-family:SimSun,"宋体","Songti SC",serif;color:#000;font-size:14px;line-height:18.7px;'

  const school = (opts.school || '').trim()
  const paperName = (opts.paperName || title || '试题').trim()
  let html = ''
  html += `<div style="text-align:center;font-size:24px;font-weight:bold;margin-bottom:4px">${escapeHtml(
    school ? `${school}　　　　${paperName}` : paperName,
  )}</div>`
  if (opts.headerInfo !== false) {
    html += `<div style="font-size:18px;font-weight:bold;margin-bottom:12px">年级&nbsp;&nbsp;&nbsp;&nbsp;专业&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;层次&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;考试时间：${escapeHtml(
      (opts.examTime || '').trim(),
    )}</div>`
  }

  const groups = groupByType(questions)
  groups.forEach((g, gi) => {
    html += `<p style="font-weight:bold;margin:${gi === 0 ? '0' : '14px'} 0 4px">${escapeHtml(typeHeading(g, gi))}</p>`
    g.items.forEach((q, i) => {
      const stem = escapeHtml(q.question).replace(/\r?\n/g, '<br/>')
      html += `<p style="margin:0">${i + 1}. ${stem}</p>`
      const os = (q.options || []).map(normOption)
      if (os.length) {
        if (shortOptions(os)) {
          for (let k = 0; k < os.length; k += 2) {
            const pair = [os[k], os[k + 1]].filter(Boolean)
            html += `<div style="display:flex;gap:32px"><span style="flex:1">${escapeHtml(pair[0] || '')}</span><span style="flex:1">${escapeHtml(
              pair[1] || '',
            )}</span></div>`
          }
        } else {
          os.forEach((o) => (html += `<p style="margin:0">${escapeHtml(o)}</p>`))
        }
      }
      if (opts.withAnswer) {
        html += `<p style="margin:0;color:#1d4ed8">答案：${escapeHtml(q.answer || '')}</p>`
      }
      if (opts.withAnalysis && q.analysis) {
        html += `<p style="margin:0;color:#555">解析：${escapeHtml(q.analysis)}</p>`
      }
    })
  })

  // ===== 文末参考答案（与 Word 一致：选择题用表格）=====
  if (opts.answerSheet !== false) {
    html += `<div style="margin-top:26px;text-align:center;font-size:16px;font-weight:bold">参考答案</div>`
    groups.forEach((g, gi) => {
      html += `<p style="font-weight:bold;margin:10px 0 4px">${escapeHtml(typeHeading(g, gi))}</p>`
      if (TABLE_TYPES.includes(g.type)) {
        html +=
          '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;width:100%;text-align:center;font-size:14px">'
        for (let start = 0; start < g.items.length; start += ANSWER_COLS) {
          let r1 = ''
          let r2 = ''
          for (let c = 0; c < ANSWER_COLS; c++) {
            const q = g.items[start + c]
            r1 += `<td>${q ? start + c + 1 : ''}</td>`
            r2 += `<td>${q ? escapeHtml((q.answer || '').trim()) : ''}</td>`
          }
          html += `<tr>${r1}</tr><tr>${r2}</tr>`
        }
        html += '</table>'
      } else {
        g.items.forEach((q, i) => {
          html += `<p style="margin:0">${i + 1}. ${escapeHtml(q.answer || '').replace(/\r?\n/g, '<br/>')}</p>`
        })
      }
    })
  }

  node.innerHTML = html
  document.body.appendChild(node)
  const canvas = await html2canvas(node, { scale: 2, backgroundColor: '#ffffff' })
  document.body.removeChild(node)

  const pdf = new jsPDF('p', 'mm', 'a4')
  const pw = 210
  const ph = 297
  const iw = pw
  const ih = (canvas.height * iw) / canvas.width
  let heightLeft = ih
  let position = 0
  const img = canvas.toDataURL('image/png')
  pdf.addImage(img, 'PNG', 0, position, iw, ih)
  heightLeft -= ph
  while (heightLeft > 0) {
    position -= ph
    pdf.addPage()
    pdf.addImage(img, 'PNG', 0, position, iw, ih)
    heightLeft -= ph
  }
  pdf.save(`${opts.paperName || title}.pdf`)
}
