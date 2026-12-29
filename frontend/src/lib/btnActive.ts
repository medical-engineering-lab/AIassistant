/**
 * 全局按钮点击高亮。
 *
 * 需求：按钮点击之后做反色处理，让用户在按钮密集的界面里一眼看到
 * 「当前点击的是哪一个」，并且这个状态一直保持，直到点击下一个按钮。
 *
 * 实现：在 document 上做捕获阶段的一次性委托监听，给被点击的按钮加
 * `.qb-btn-active` 类（反色样式见 index.css），同时清掉上一个按钮的高亮。
 * 纯 DOM 层面处理，业务代码零改动。
 *
 * 注意：React 重渲染（例如 Popconfirm / Tooltip 打开时会重新渲染它的 trigger
 * 按钮）会把手动加的 class 冲掉，所以额外用一个 MutationObserver 做自愈：
 * 只要「最后点击的按钮」还在文档里却没有高亮类，就补回来。
 */

const CLS = 'qb-btn-active'

/** 这些元素虽然是 button，但自身已有明确的开关/状态表达，不做反色 */
const SKIP_SELECTOR = '.ant-switch, .ant-btn-disabled, [disabled], .ant-pagination-item'

let inited = false
/** 最后点击的按钮（用于 MutationObserver 自愈） */
let lastBtn: HTMLElement | null = null

function clearAll() {
  document.querySelectorAll(`.${CLS}`).forEach((el) => el.classList.remove(CLS))
}

export function initButtonActive() {
  if (inited || typeof document === 'undefined') return
  inited = true

  document.addEventListener(
    'click',
    (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target || !target.closest) return

      const btn = target.closest(
        'button, a.ant-btn, [role="button"], .ant-btn',
      ) as HTMLElement | null
      if (!btn) return
      if (btn.matches(SKIP_SELECTOR) || btn.closest(SKIP_SELECTOR)) return

      // 先清掉上一个高亮，再给当前按钮反色
      clearAll()
      lastBtn = btn
      btn.classList.add(CLS)
    },
    true,
  )

  // 自愈：React 重渲染冲掉 class 时补回来（Popconfirm / Tooltip 等场景）
  if (typeof MutationObserver !== 'undefined') {
    const ensure = () => {
      if (!lastBtn) return
      if (!lastBtn.isConnected) {
        lastBtn = null
        return
      }
      if (!lastBtn.classList.contains(CLS)) lastBtn.classList.add(CLS)
    }
    const mo = new MutationObserver(ensure)
    mo.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
    })
  }

  // 路由切换 / 弹窗关闭后页面结构变化，避免残留一个已经不存在的按钮高亮
  window.addEventListener('popstate', () => {
    clearAll()
    lastBtn = null
  })
}
