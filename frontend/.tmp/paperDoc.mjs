// src/utils/paperDoc.ts
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  LineRuleType,
  PageNumber,
  Paragraph,
  TabStopType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from "docx";

// src/types.ts
var QUESTION_TYPE_LABEL = {
  single: "\u5355\u9009\u9898",
  multiple: "\u591A\u9009\u9898",
  judge: "\u5224\u65AD\u9898",
  fill: "\u586B\u7A7A\u9898",
  short: "\u7B80\u7B54\u9898",
  case: "\u6848\u4F8B\u5206\u6790\u9898"
};

// src/utils/paperDoc.ts
var SONG = { ascii: "\u5B8B\u4F53", eastAsia: "\u5B8B\u4F53", hAnsi: "\u5B8B\u4F53", cs: "\u5B8B\u4F53", hint: "eastAsia" };
var BODY_SIZE = 21;
var HEAD_SIZE = 36;
var INFO_SIZE = 28;
var LINE = { line: 280, lineRule: LineRuleType.EXACT };
var MARGIN = 1134;
var SECOND_COL = 4819;
var TYPE_ORDER = ["single", "multiple", "judge", "fill", "short", "case"];
var CN_NUM = ["\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94", "\u516D", "\u4E03", "\u516B", "\u4E5D", "\u5341"];
var PAPER_TYPE_LABEL = {
  single: "\u5355\u9879\u9009\u62E9\u9898",
  multiple: "\u591A\u9879\u9009\u62E9\u9898",
  judge: "\u5224\u65AD\u9898",
  fill: "\u586B\u7A7A\u9898",
  short: "\u7B80\u7B54\u9898",
  case: "\u7EFC\u5408\u9898"
};
var DEFAULT_SCORE = {
  single: 1,
  multiple: 2,
  judge: 1,
  fill: 2,
  short: 5,
  case: 10
};
function normOption(opt, idx) {
  const letter = String.fromCharCode(65 + idx);
  let raw = (opt || "").trim().replace(/^[A-Da-d][.．、）)\]:：]\s*/, "");
  raw = raw.replace(/[。.]\s*$/, "");
  if (raw && !/[；;，,、？?！!）)]$/.test(raw)) raw += "\uFF1B";
  return `${letter}. ${raw}`;
}
function shortOptions(opts) {
  return opts.length > 0 && opts.every((o) => (o || "").length <= 20);
}
function groupByType(questions) {
  const map = /* @__PURE__ */ new Map();
  questions.forEach((q) => {
    const list = map.get(q.type) || [];
    list.push(q);
    map.set(q.type, list);
  });
  const types = TYPE_ORDER.filter((t) => map.has(t));
  map.forEach((_, t) => {
    if (!types.includes(t)) types.push(t);
  });
  return types.map((t) => {
    const items = map.get(t) || [];
    const scores = new Set(items.map((q) => q.score || DEFAULT_SCORE[t] || 1));
    return {
      type: t,
      label: PAPER_TYPE_LABEL[t] || QUESTION_TYPE_LABEL[t] || t,
      items,
      score: scores.size === 1 ? Number([...scores][0]) : 0
    };
  });
}
function typeHeading(g, index) {
  const n = g.items.length;
  if (g.score > 0) {
    return `${CN_NUM[index] || index + 1}\u3001${g.label}\uFF08${n}\u9898\xD7${g.score}\u5206=${n * g.score}\u5206\uFF09`;
  }
  const sum = g.items.reduce((s, q) => s + (q.score || DEFAULT_SCORE[g.type] || 1), 0);
  return `${CN_NUM[index] || index + 1}\u3001${g.label}\uFF08${n}\u9898\uFF0C\u5171${sum}\u5206\uFF09`;
}
function bodyPara(text, opts = {}) {
  return new Paragraph({
    spacing: LINE,
    tabStops: opts.twoCol ? [{ type: TabStopType.LEFT, position: SECOND_COL }] : void 0,
    children: [
      new TextRun({ text, bold: opts.bold, color: opts.color, font: SONG, size: BODY_SIZE })
    ]
  });
}
function pushLines(out, text, prefix = "", color) {
  const lines = (text || "").split(/\r?\n/);
  lines.forEach((ln, i) => {
    out.push(bodyPara((i === 0 ? prefix : "") + ln, { color }));
  });
}
var ANSWER_COLS = 5;
var TABLE_TYPES = ["single", "multiple", "judge"];
function answerCell(text, bold = false) {
  const bd = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
  return new TableCell({
    borders: { top: bd, bottom: bd, left: bd, right: bd },
    margins: { top: 40, bottom: 40, left: 60, right: 60 },
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: LINE,
        children: [new TextRun({ text, bold, font: SONG, size: BODY_SIZE })]
      })
    ]
  });
}
function buildAnswerSheet(groups) {
  const out = [];
  groups.forEach((g, gi) => {
    out.push(bodyPara(typeHeading(g, gi), { bold: true }));
    if (TABLE_TYPES.includes(g.type)) {
      const rows = [];
      for (let start = 0; start < g.items.length; start += ANSWER_COLS) {
        const nums = [];
        const ans = [];
        for (let c = 0; c < ANSWER_COLS; c++) {
          const q = g.items[start + c];
          nums.push(q ? String(start + c + 1) : "");
          ans.push(q ? (q.answer || "").trim() : "");
        }
        rows.push(new TableRow({ children: nums.map((n) => answerCell(n, true)) }));
        rows.push(new TableRow({ children: ans.map((a) => answerCell(a)) }));
      }
      out.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
      out.push(new Paragraph({ spacing: LINE, children: [] }));
    } else {
      g.items.forEach((q, i) => {
        const tmp = [];
        pushLines(tmp, `${i + 1}. ${q.answer || ""}`);
        out.push(...tmp);
      });
    }
  });
  return out;
}
function buildPaperDocument(questions, opts = {}) {
  const school = (opts.school || "").trim();
  const paperName = (opts.paperName || "\u8BD5\u9898").trim();
  const showInfo = opts.headerInfo !== false;
  const showFooter = opts.footer !== false;
  const headerChildren = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: LINE,
      children: [
        new TextRun({
          text: school ? `${school}${"\u3000".repeat(8)}${paperName}` : paperName,
          bold: true,
          font: SONG,
          size: HEAD_SIZE
        })
      ]
    })
  ];
  if (showInfo) {
    headerChildren.push(
      new Paragraph({
        spacing: LINE,
        children: [
          new TextRun({
            text: `\u5E74\u7EA7        \u4E13\u4E1A                \u5C42\u6B21                        \u8003\u8BD5\u65F6\u95F4\uFF1A${(opts.examTime || "").trim()}`,
            bold: true,
            font: SONG,
            size: INFO_SIZE
          })
        ]
      })
    );
  }
  const footerChildren = [];
  if (showFooter) {
    footerChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: LINE,
        children: [
          new TextRun({ text: "\u7B2C ", font: SONG, size: BODY_SIZE }),
          new TextRun({ children: [PageNumber.CURRENT], font: SONG, size: BODY_SIZE }),
          new TextRun({ text: " \u9875    \u5171 ", font: SONG, size: BODY_SIZE }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], font: SONG, size: BODY_SIZE }),
          new TextRun({ text: " \u9875", font: SONG, size: BODY_SIZE })
        ]
      })
    );
    if (school) {
      footerChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: LINE,
          children: [new TextRun({ text: `${school}\u6559\u52A1\u5904\u76D1\u5236`, font: SONG, size: BODY_SIZE })]
        })
      );
    }
  }
  const children = [];
  const groups = groupByType(questions);
  groups.forEach((g, gi) => {
    children.push(bodyPara(typeHeading(g, gi), { bold: true }));
    g.items.forEach((q, i) => {
      pushLines(children, q.question, `${i + 1}. `);
      const os = (q.options || []).map(normOption);
      if (shortOptions(os)) {
        for (let k = 0; k < os.length; k += 2) {
          const pair = [os[k], os[k + 1]].filter(Boolean);
          children.push(bodyPara(pair.join("	"), { twoCol: true }));
        }
      } else if (os.length) {
        os.forEach((o) => pushLines(children, o));
      }
      if (opts.withAnswer) {
        pushLines(children, `\u7B54\u6848\uFF1A${q.answer || ""}`, "", "1d4ed8");
      }
      if (opts.withAnalysis && q.analysis) {
        pushLines(children, `\u89E3\u6790\uFF1A${q.analysis}`, "", "555555");
      }
    });
  });
  if (opts.answerSheet !== false) {
    children.push(
      new Paragraph({
        pageBreakBefore: true,
        alignment: AlignmentType.CENTER,
        spacing: LINE,
        children: [new TextRun({ text: "\u53C2\u8003\u7B54\u6848", bold: true, font: SONG, size: 24 })]
      })
    );
    children.push(...buildAnswerSheet(groups));
  }
  return new Document({
    styles: { default: { document: { run: { font: SONG, size: BODY_SIZE } } } },
    sections: [
      {
        properties: {
          page: { margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } }
        },
        headers: headerChildren.length ? { default: new Header({ children: headerChildren }) } : void 0,
        footers: footerChildren.length ? { default: new Footer({ children: footerChildren }) } : void 0,
        children
      }
    ]
  });
}
export {
  ANSWER_COLS,
  TABLE_TYPES,
  buildAnswerSheet,
  buildPaperDocument,
  groupByType,
  normOption,
  shortOptions,
  typeHeading
};
