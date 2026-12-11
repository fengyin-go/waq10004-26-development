import type { ActionContext, EntryRow } from '@/data/types'

export const MODULE = 'summary'
export const ENTITY = '年度汇总'
export const NAME = '年度汇总'
export const OPERATION_TERM = "确认记录"
export const FIELDS = [
  "汇总年份",
  "监测指标",
  "汇总人员",
  "误差方法",
  "误差方法碳密度",
  "误差凭据号",
  "误差采用说明",
  "登记编号",
  "负责人",
  "生效版本",
  "附注",
]
export const REQUIRED_FIELDS = ["汇总年份", "监测指标", "汇总人员"]
// 年度汇总实际采用误差时，凭据三件套必须同时在场且同源。
export const CREDENTIAL_FIELDS = ["误差方法", "误差方法碳密度", "误差凭据号"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认记录": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export type CredentialView = {
  complete: boolean
  mismatch: boolean
  method: string
  density: string
  reviewNo: string
  pool: string
  reason: string
  missing: string[]
}

/**
 * 误差采用凭据必须同时包含所选估算方法、碳密度和复核登记号，
 * 且三者属于同一条碳储量记录；两个方法的样本不能混搭。
 */
export function inspectCredential(row: EntryRow, carbonRows: EntryRow[] = []): CredentialView {
  const method = String(row['误差方法'] ?? '').trim()
  const density = String(row['误差方法碳密度'] ?? '').trim()
  const reviewNo = String(row['误差凭据号'] ?? '').trim()
  const missing = CREDENTIAL_FIELDS.filter((field) => !String(row[field] ?? '').trim())
  const pool = String(row['监测指标'] ?? '').trim()
  const reason = String(row['误差采用说明'] ?? '').trim()
  const complete = missing.length === 0
  // 三件套必须能在同一条碳储量记录里同源命中；否则视为两个方法的字段拼接。
  const mismatch = complete
    && carbonRows.length > 0
    && !carbonRows.some(
      (candidate) =>
        String(candidate['估算方法'] ?? '').trim() === method
        && normalizeCredentialDensity(candidate['碳密度']) === normalizeCredentialDensity(density)
        && String(candidate['复核登记号'] ?? '').trim() === reviewNo,
    )
  return { complete, mismatch, method, density, reviewNo, pool, reason, missing }
}

function normalizeCredentialDensity(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  const value = Number(text.replace(/,/g, ''))
  return Number.isFinite(value) ? String(value) : text
}

/** 同源且复核通过、可以支撑本年度核定的碳储量记录。 */
export function credentialSources(row: EntryRow, carbonRows: EntryRow[]): EntryRow[] {
  const view = inspectCredential(row, carbonRows)
  if (!view.complete) return []
  return carbonRows.filter(
    (candidate) =>
      String(candidate['估算方法'] ?? '').trim() === view.method
      && normalizeCredentialDensity(candidate['碳密度']) === normalizeCredentialDensity(view.density)
      && String(candidate['复核登记号'] ?? '').trim() === view.reviewNo,
  )
}

function reviewUsable(row: EntryRow): boolean {
  const status = String(row.status ?? '')
  const reviewState = String(row['复核状态'] ?? '')
  return status === '已复核'
    || status === '已确认'
    || status === '已签发'
    || reviewState === '已复核'
    || reviewState === '已签发'
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

/**
 * 年度汇总签认前核对凭据：
 * - 三件套缺任何一个 → 不能签认。
 * - 三个字段在碳储量记录里不同源 → 视为两个方法的样本混搭，不能签认。
 * - 凭据对应记录未复核通过 → 不能签认。
 */
export function guardAction(
  row: EntryRow,
  action: string,
  context: ActionContext,
): string | null {
  if (action !== '确认记录') return null
  const carbonRows = context.all['carbon'] ?? []
  const view = inspectCredential(row, carbonRows)
  if (!view.complete) {
    return `误差采用凭据不完整：缺少${view.missing.join('、')}，不能用作整套估算的核定依据`
  }
  const sources = credentialSources(row, carbonRows)
  if (sources.length === 0) {
    return '误差采用凭据的方法、碳密度与复核登记号不同源，两个方法的样本不能混搭'
  }
  if (!sources.some(reviewUsable)) {
    const status = String(sources[0].status ?? '') || '未知'
    return `误差采用凭据对应的碳储量记录尚未复核通过（当前「${status}」），不能核定年度汇总`
  }
  return null
}

export function patchAction(
  row: EntryRow,
  action: string,
  context: ActionContext,
): Partial<EntryRow> | undefined {
  if (action !== '确认记录') return undefined
  const carbonRows = context.all['carbon'] ?? []
  const view = inspectCredential(row, carbonRows)
  const source = credentialSources(row, carbonRows)[0]
  if (!source) return undefined
  const reason = String(row['误差采用说明'] ?? '').trim() || '凭据同源，按年度汇总实办采用'
  return {
    '误差采用说明': `${reason}（方法：${view.method}；碳密度：${view.density}；复核登记号：${view.reviewNo}）`,
    '生效版本': String(row['生效版本'] ?? '').trim() || String(source['生效版本'] ?? '').trim() || 'v1',
  }
}

export type SummaryCorrection =
  | { ok: true; patch: Partial<EntryRow> }
  | { ok: false; message: string }

/**
 * 另页更正：凭据三件套要么一起改、要么都不改。
 * 只换方法不换碳密度和复核登记号，等于把两个方法的字段拼在一起，直接拒绝。
 * 更正后按原凭据号重开，原号保留，便于与去年报告对照。
 */
export function correctEntry(
  row: EntryRow,
  values: Record<string, string>,
  context: ActionContext,
): SummaryCorrection {
  const carbonRows = context.all['carbon'] ?? []
  const next: EntryRow = {
    ...row,
    ...Object.fromEntries(
      Object.entries(values).map(([field, value]) => [field, String(value ?? '').trim()]),
    ),
  }
  const method = String(next['误差方法'] ?? '').trim()
  const density = String(next['误差方法碳密度'] ?? '').trim()
  const reviewNo = String(next['误差凭据号'] ?? '').trim()
  const touched = ['误差方法', '误差方法碳密度', '误差凭据号'].filter(
    (field) => values[field] !== undefined,
  )
  if (touched.length === 0) {
    return { ok: true, patch: { ...values, status: row.status } }
  }
  if (!method || !density || !reviewNo) {
    return {
      ok: false,
      message: '值与估算方法必须在各自范围内一起出现：方法、碳密度、复核登记号需同时在场',
    }
  }
  const source = credentialSources(
    { ...next, '误差方法': method, '误差方法碳密度': density, '误差凭据号': reviewNo },
    carbonRows,
  )[0]
  if (!source) {
    return {
      ok: false,
      message: '更正后的方法、碳密度与复核登记号在碳储量记录中不同源，两个方法的样本不能混搭',
    }
  }
  if (!reviewUsable(source)) {
    const status = String(source.status ?? '')
    return {
      ok: false,
      message: `更正后的凭据对应碳储量记录尚未复核通过（当前「${status || '未知'}」）`,
    }
  }
  return {
    ok: true,
    patch: {
      '误差方法': method,
      '误差方法碳密度': density,
      '误差凭据号': reviewNo,
      status: '待确认',
      pending: true,
      '误差采用说明': String(next['误差采用说明'] ?? '').trim()
        || `按原号 ${reviewNo} 更正重开`,
    },
  }
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}
