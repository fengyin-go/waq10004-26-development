import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import type {
  ActionResult,
  EntryRow,
  FollowUp,
  ModuleMeta,
  OverviewResult,
  PageResult,
} from '@/data/types'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const missing = domain.validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const now = Date.now()
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
    createdAt: now,
    updatedAt: now,
    ...(domain.initialPatch?.(values) ?? {}),
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const target = domain.actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const context = { rows, all: allRows(), currentKey: key }
  const blocked = domain.guardAction?.(rows[index], action, context)
  if (blocked) {
    return { ok: false, message: blocked }
  }
  const resolved = domain.resolveAction?.(rows[index], action, context)
  if (resolved?.error) {
    return { ok: false, message: resolved.error }
  }
  const resolvedTarget = resolved?.target ?? target
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const patch = {
    ...(domain.patchAction?.(rows[index], action, context) ?? {}),
    ...(resolved?.patch ?? {}),
  }
  const updated: EntryRow = {
    ...rows[index],
    ...patch,
    status: resolvedTarget,
    pending: resolvedTarget !== lastStatus && resolvedTarget !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb))
      || resolvedTarget === '已退回',
    updatedAt: Date.now(),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  const followUps = domain.afterAction?.(updated, action, resolvedTarget, context)
  applyFollowUps(followUps)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${resolvedTarget}」` }
}

function applyFollowUps(followUps: FollowUp[] | undefined): void {
  for (const item of followUps ?? []) {
    const rows = listRows(item.key)
    if (item.kind === 'append') {
      const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
      saveRows(item.key, [...rows, { ...item.row, id }])
      continue
    }
    const index = rows.findIndex((row) => Number(row.id) === item.id)
    if (index < 0) continue
    const next = [...rows]
    next[index] = {
      ...rows[index],
      ...item.patch,
      status: item.status ?? rows[index].status,
      updatedAt: Date.now(),
    }
    saveRows(item.key, next)
  }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

/** 更正一条已有记录。领域模块可拒绝字段自相矛盾的更正，或保留原号重开。 */
export function correctEntry(
  key: string,
  id: number,
  values: Record<string, string>,
): ActionResult {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const context = { rows, all: allRows(), currentKey: key }
  let patch: Partial<EntryRow>
  let followUps: FollowUp[] | undefined
  if (domain.correctEntry) {
    const outcome = domain.correctEntry(rows[index], values, context)
    if (!outcome.ok) return { ok: false, message: outcome.message }
    patch = outcome.patch
    followUps = outcome.followUps
  } else {
    patch = Object.fromEntries(
      meta.fields
        .filter((field) => values[field] !== undefined)
        .map((field) => [field, String(values[field]).trim()]),
    )
  }
  const next = [...rows]
  next[index] = {
    ...rows[index],
    ...patch,
    pending: true,
    updatedAt: Date.now(),
  }
  saveRows(key, next)
  applyFollowUps(followUps)
  return { ok: true, message: `${meta.entity}已更正并重开` }
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}


export function getOverview() {
  const all = allRows()
  const plots = all['plot'] || []
  const quadrats = all['quadrat'] || []
  const wildlifes = all['wildlife'] || []
  const summaries = all['summary'] || []
  const species = [...new Set(wildlifes.map(w => w['物种名称']).filter(Boolean))]
  return {
    totalPlots: plots.length,
    confirmedPlots: plots.filter(p => p.status === '已确认').length,
    pendingQuadrats: quadrats.filter(q => q.pending).length,
    speciesCount: species.length,
    summariesCompleted: summaries.filter(s => s.status === '已确认').length,
  }
}
