import { useEffect, useState } from 'react'

/**
 * 安全的客户端分页状态。
 *
 * 背景：列表数据条数变化（筛选 / 删除 / 重新加载）后，当前页码可能大于总页数，
 * 导致「第 8 / 3 页」这种越界文案或空白列表。这里统一把页码收敛到 [1, totalPages]，
 * 并在修改「每页条数」时自动回到第 1 页。
 *
 * 用法（数据已全量在前端时）：
 *   const { page, pageSize, totalPages, slice, pagination } = usePaged(list.length, 10)
 *   const rows = list.slice(...slice)
 *   <Table dataSource={rows} pagination={pagination} />
 */
export function usePaged(total: number, initialPageSize = 10) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(initialPageSize)

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)

  useEffect(() => {
    if (page !== safePage) setPage(safePage)
  }, [page, safePage])

  const onChange = (p: number, s: number) => {
    if (s !== pageSize) {
      setPageSize(s)
      setPage(1)
    } else {
      setPage(p)
    }
  }

  return {
    page: safePage,
    pageSize,
    totalPages,
    /** 配合 Array.prototype.slice(start, end) 使用 */
    slice: [(safePage - 1) * pageSize, safePage * pageSize] as const,
    /** 直接交给 antd Table / List 的 pagination 属性 */
    pagination: {
      current: safePage,
      pageSize,
      total,
      onChange,
    },
  }
}
