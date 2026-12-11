import type { ActionContext, EntryRow, FollowUp } from '@/data/types'

export const MODULE = 'carbon'
export const ENTITY = '碳储量'
export const NAME = '碳储量'
export const OPERATION_TERM = "提交复核"
export const FIELDS = [
  "碳库类型",
  "碳密度",
  "估算方法",
  "复核年度",
  "复核登记号",
  "复核状态",
  "复核结论",
  "登记编号",
  "负责人",
  "生效版本",
  "附注",
  "复核历史",
]
// 登记只要求碳库类型和估算方法；碳密度允许先留空，
// 留空申请会进入「漏填」原处置队列，而不是在登记时被静默丢弃。
export const REQUIRED_FIELDS = ["碳库类型", "估算方法"]
export const REVIEW_REQUIRED_FIELDS = ["碳库类型", "碳密度", "估算方法"]
export const STATUS_ORDER = ["草稿", "待复核", "待确认", "已复核", "已退回", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {
  "提交复核": "待复核",
  "更正重开": "待复核",
  "复核通过": "已复核",
  "复核退回": "已退回",
  "复核签发": "已确认",
  "确认记录": "已确认",
  "提交确认": "待确认",
  "撤回记录": "已撤回",
}

/**
 * 碳密度准入阈值。
 * - 漏填：空串 / 只有空白。
 * - 异常数值：非数值、负数、超过上限。
 * - 零值单独成档：不是「异常」，但也不能直接受理，需要补充实测依据。
 */
export const CARBON_DENSITY_ADMISSION = {
  minExclusive: 0,
  maxInclusive: 1000,
  unit: 'tC/ha',
  missingThreshold: '空值或仅空白字符',
  abnormalThreshold: '非数值、小于等于 0 的负数，或大于 1000',
  zeroPolicy: '零值暂缓受理，补充实测依据后再复核',
} as const

export type DensityKind =
  | 'missing'
  | 'nonnumeric'
  | 'negative'
  | 'zero'
  | 'out_of_range'
  | 'valid'

export type DensityVerdict = {
  kind: DensityKind
  code: string
  admitted: boolean
  conclusion: string
  reason: string
  raw: string
  value: number | null
}

const VERDICTS: Record<DensityKind, Omit<DensityVerdict, 'raw' | 'value'>> = {
  missing: {
    kind: 'missing',
    code: 'DENSITY_MISSING',
    admitted: false,
    conclusion: '退回补填',
    reason: '碳密度漏填，申请资料不完整，按原处置退回补填',
  },
  nonnumeric: {
    kind: 'nonnumeric',
    code: 'DENSITY_NOT_NUMERIC',
    admitted: false,
    conclusion: '退回更正',
    reason: '碳密度不是有效数值，无法进入估值复核',
  },
  negative: {
    kind: 'negative',
    code: 'DENSITY_NEGATIVE',
    admitted: false,
    conclusion: '不予受理',
    reason: '碳密度为负数，属于异常数值，不予受理',
  },
  zero: {
    kind: 'zero',
    code: 'DENSITY_ZERO',
    admitted: false,
    conclusion: '暂缓受理',
    reason: '碳密度为零，需补充实测依据后另行复核',
  },
  out_of_range: {
    kind: 'out_of_range',
    code: 'DENSITY_OUT_OF_RANGE',
    admitted: false,
    conclusion: '不予受理',
    reason: '碳密度超出准入区间（0，1000] tC/ha，属于异常数值',
  },
  valid: {
    kind: 'valid',
    code: 'DENSITY_OK',
    admitted: true,
    conclusion: '受理复核',
    reason: '碳密度在准入区间内，可提交估值复核',
  },
}

export function normalizeDensity(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  return String(raw).trim()
}

export function parseDensity(raw: unknown): number | null {
  const text = normalizeDensity(raw).replace(/,/g, '')
  if (!text) return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

export function evaluateDensity(raw: unknown): DensityVerdict {
  const text = normalizeDensity(raw)
  if (!text) return { ...VERDICTS.missing, raw: text, value: null }
  const value = parseDensity(text)
  if (value === null) return { ...VERDICTS.nonnumeric, raw: text, value: null }
  if (value < 0) return { ...VERDICTS.negative, raw: text, value }
  if (value === 0) return { ...VERDICTS.zero, raw: text, value }
  if (value > CARBON_DENSITY_ADMISSION.maxInclusive) {
    return { ...VERDICTS.out_of_range, raw: text, value }
  }
  return { ...VERDICTS.valid, raw: text, value }
}

export type Credential = {
  year: string
  pool: string
  method: string
  density: string
  reviewNo: string
  result: string
}

/** 登记时按碳密度预置复核状态：合格可提交，不合格留在待补正。 */
export function initialPatch(values: Record<string, string>): Partial<EntryRow> {
  const verdict = evaluateDensity(values['碳密度'])
  return {
    '复核状态': verdict.admitted ? '待提交' : '待补正',
    '复核结论': verdict.admitted ? '待提交复核' : verdict.conclusion,
    '复核登记号': '',
    '复核历史': '',
  }
}

export type CredentialResult =
  | { ok: true; credential: Credential }
  | { ok: false; code: string; message: string }

/**
 * 一条凭据只能来自同一条估算记录：方法、碳密度、复核登记号必须同源。
 * 禁止把两个方法的字段拼在一起。
 */
export function buildCredentialFromRow(row: EntryRow, year: string): CredentialResult {
  const verdict = evaluateDensity(row['碳密度'])
  if (!verdict.admitted) {
    return { ok: false, code: verdict.code, message: `${verdict.conclusion}：${verdict.reason}` }
  }
  const method = String(row['估算方法'] ?? '').trim()
  const reviewNo = String(row['复核登记号'] ?? '').trim()
  const pool = String(row['碳库类型'] ?? '').trim()
  if (!method || !reviewNo || !pool) {
    return {
      ok: false,
      code: 'CREDENTIAL_INCOMPLETE',
      message: '误差采用凭据必须同时包含所选估算方法、碳密度和复核登记号，当前记录字段不完整',
    }
  }
  return {
    ok: true,
    credential: {
      year,
      pool,
      method,
      density: normalizeDensity(row['碳密度']),
      reviewNo,
      result: String(row['复核结论'] ?? '受理复核').trim() || '受理复核',
    },
  }
}

export type ReviewVersion = {
  pool: string
  method: string
  density: string
  reviewNo: string
  period: string
  version: number
  issued: boolean
}

export type ConflictDecision = {
  decision: '本轮重审' | '新一期复测材料' | '维持原受理' | '同轮同方法补充'
  requiresReReview: boolean
  blocked: boolean
  reason: string
  adoptedReviewNo: string
}

/**
 * 同一碳库两个核验版本冲突时的研判：
 * 1. 本轮已签发 → 后续资料只能作为新一期复测材料。
 * 2. 周期不同 → 新一期复测材料。
 * 3. 同轮、未签发、方法不同 → 本轮重审，且两个方法字段不可拼装。
 * 4. 同轮、同方法 → 作为补充核验，维持原受理。
 */
export function resolveVersionConflict(
  current: ReviewVersion,
  incoming: ReviewVersion,
): ConflictDecision {
  if (current.pool !== incoming.pool) {
    return {
      decision: '新一期复测材料',
      requiresReReview: false,
      blocked: true,
      reason: '两份资料不是同一碳库，不能合并采用',
      adoptedReviewNo: current.reviewNo,
    }
  }
  if (current.issued) {
    return {
      decision: '新一期复测材料',
      requiresReReview: false,
      blocked: false,
      reason: '本轮已签发，后续独立估算作为新一期复测材料归档，不回改已签发版本',
      adoptedReviewNo: current.reviewNo,
    }
  }
  if (current.period !== incoming.period) {
    return {
      decision: '新一期复测材料',
      requiresReReview: false,
      blocked: false,
      reason: '复核登记号对应周期不同，按新一期复测材料另行受理',
      adoptedReviewNo: current.reviewNo,
    }
  }
  if (current.method !== incoming.method) {
    return {
      decision: '本轮重审',
      requiresReReview: true,
      blocked: true,
      reason: '同一碳库两个核验版本在本轮未签发前冲突，独立方法可验证，需本轮重审；两个方法的字段不可拼装',
      adoptedReviewNo: current.reviewNo,
    }
  }
  return {
    decision: '同轮同方法补充',
    requiresReReview: false,
    blocked: false,
    reason: '同一方法同一轮次的补充核验，维持原受理版本',
    adoptedReviewNo: current.reviewNo,
  }
}

export type ConflictReport = {
  hasConflict: boolean
  decision: ConflictDecision | null
  current: ReviewVersion | null
  incoming: ReviewVersion | null
  peerId: number | null
  adoptedReviewNo: string
  /** 本版本是否已被本轮重审采纳。 */
  settled: boolean
}

function rowIssued(row: EntryRow): boolean {
  return String(row.status ?? '') === '已确认'
    || String(row['复核状态'] ?? '') === '已签发'
}

function rowSettled(row: EntryRow): boolean {
  return rowIssued(row)
    || String(row['复核结论'] ?? '').startsWith('本轮重审采纳')
}

function rowActive(row: EntryRow): boolean {
  const status = String(row.status ?? '')
  const reviewStatus = String(row['复核状态'] ?? '')
  return status !== '已撤回' && reviewStatus !== '另案归档'
}

export function toReviewVersion(row: EntryRow): ReviewVersion {
  const versionText = String(row['生效版本'] ?? '')
  const versionNumber = Number(versionText.replace(/[^\d.]/g, '')) || Number(row.id) || 0
  return {
    pool: String(row['碳库类型'] ?? '').trim(),
    method: String(row['估算方法'] ?? '').trim(),
    density: normalizeDensity(row['碳密度']),
    reviewNo: String(row['复核登记号'] ?? '').trim(),
    period: String(row['复核年度'] ?? '').trim(),
    version: versionNumber,
    issued: rowIssued(row),
  }
}

/**
 * 找出同一碳库的另一个核验版本并给出研判。
 * 本轮未签发、同周期、方法不同 → 本轮重审；
 * 本轮已签发 / 已重审采纳 / 周期不同 → 另一套资料按新一期复测材料归档。
 */
export function conflictForRow(row: EntryRow, rows: EntryRow[]): ConflictReport {
  const pool = String(row['碳库类型'] ?? '').trim()
  const period = String(row['复核年度'] ?? '').trim()
  const method = String(row['估算方法'] ?? '').trim()
  const empty: ConflictReport = {
    hasConflict: false,
    decision: null,
    current: null,
    incoming: null,
    peerId: null,
    adoptedReviewNo: String(row['复核登记号'] ?? '').trim(),
    settled: rowSettled(row),
  }
  if (!pool || !method) return empty
  const peers = rows.filter(
    (candidate) =>
      Number(candidate.id) !== Number(row.id)
      && String(candidate['碳库类型'] ?? '').trim() === pool
      && String(candidate['估算方法'] ?? '').trim() !== method
      && rowActive(candidate),
  )
  if (peers.length === 0) return empty
  const samePeriod = peers.filter(
    (candidate) => String(candidate['复核年度'] ?? '').trim() === period,
  )
  const peer = samePeriod[0] ?? peers[0]
  const current = toReviewVersion(row)
  const incoming = toReviewVersion(peer)
  const settledPeer = rowSettled(peer)
  const settledSelf = rowSettled(row)
  let decision: ConflictDecision
  if (settledPeer && !settledSelf) {
    // 对方已经是本轮定版，本版本只能作为新一期复测材料。
    decision = resolveVersionConflict(toReviewVersion(peer), current)
  } else if (settledSelf && !settledPeer) {
    decision = resolveVersionConflict(current, incoming)
  } else {
    decision = resolveVersionConflict(current, incoming)
  }
  return {
    hasConflict: true,
    decision,
    current,
    incoming,
    peerId: Number(peer.id) || null,
    adoptedReviewNo: decision.adoptedReviewNo,
    settled: settledSelf,
  }
}

/** 本轮实际采用的完整版本：优先本轮定版（已签发 / 已重审采纳），其次已复核，最后已受理。 */
export function adoptedVersionFor(pool: string, period: string, rows: EntryRow[]): EntryRow | null {
  const candidates = rows.filter(
    (row) =>
      String(row['碳库类型'] ?? '').trim() === pool
      && String(row['复核年度'] ?? '').trim() === period
      && rowActive(row),
  )
  if (candidates.length === 0) return null
  const rank = (row: EntryRow): number => {
    if (rowSettled(row)) return 0
    if (String(row.status ?? '') === '已复核') return 1
    if (String(row.status ?? '') === '待复核') return 2
    return 3
  }
  return [...candidates].sort((a, b) => rank(a) - rank(b) || (Number(a.id) || 0) - (Number(b.id) || 0))[0]
}

/**
 * 年度汇总这一轮实际采用的版本：
 * 先看汇总凭据指向的那条碳储量记录，再看同碳库同年度里状态最高的一条。
 * 若碳储量记录已被「更正重开」，同一凭据号下唯一有效的那条就是重开后的版本。
 */
export function adoptedVersionForSummary(
  summaryRow: EntryRow,
  carbonRows: EntryRow[],
): EntryRow | null {
  const reviewNo = String(summaryRow['误差凭据号'] ?? '').trim()
  const pool = String(summaryRow['监测指标'] ?? '').trim()
  const period = String(summaryRow['汇总年份'] ?? '').trim()
  const pointed = reviewNo
    ? carbonRows.filter((row) => String(row['复核登记号'] ?? '').trim() === reviewNo)
    : []
  const live = pointed.filter(rowActive)
  if (live.length > 0) {
    // 同一凭据号可能同时存在历史版本与更正后的版本，取最新更新的那条。
    return [...live].sort((a, b) => Number(b.updatedAt ?? b.id ?? 0) - Number(a.updatedAt ?? a.id ?? 0))[0]
  }
  return adoptedVersionFor(pool, period, carbonRows)
}

export type AdoptedTrace = {
  found: boolean
  method: string
  density: string
  reviewNo: string
  pool: string
  year: string
  reviewResult: string
  adoptedStatus: string
  history: string
  sourceId: number | null
  reason: string
}

/** 回查一条已采用凭据在当年报告中的方法、值、复核登记号与审定结果。 */
export function traceAdoptedCredential(
  summaryRow: EntryRow,
  carbonRows: EntryRow[],
): AdoptedTrace {
  const method = String(summaryRow['误差方法'] ?? '').trim()
  const density = normalizeDensity(summaryRow['误差方法碳密度'])
  const reviewNo = String(summaryRow['误差凭据号'] ?? '').trim()
  const pool = String(summaryRow['监测指标'] ?? '').trim()
  const year = String(summaryRow['汇总年份'] ?? '').trim()
  const reason = String(summaryRow['误差采用说明'] ?? '').trim()
  const source = carbonRows.find(
    (row) =>
      String(row['复核登记号'] ?? '').trim() === reviewNo
      && String(row['估算方法'] ?? '').trim() === method
      && normalizeDensity(row['碳密度']) === density,
  )
  const fallback = source ?? carbonRows.find(
    (row) => String(row['复核登记号'] ?? '').trim() === reviewNo,
  )
  return {
    found: Boolean(source),
    method,
    density,
    reviewNo,
    pool,
    year,
    reviewResult: String(fallback?.['复核结论'] ?? summaryRow['误差采用说明'] ?? '').trim(),
    adoptedStatus: String(fallback?.['复核状态'] ?? '').trim(),
    history: String(fallback?.['复核历史'] ?? '').trim(),
    sourceId: fallback ? Number(fallback.id) : null,
    reason,
  }
}

export function densityLabel(kind: DensityKind): string {
  return {
    missing: '漏填',
    nonnumeric: '非数值',
    negative: '负值异常',
    zero: '零值待核',
    out_of_range: '超出区间',
    valid: '可复核',
  }[kind]
}

function reviewNoFor(row: EntryRow): string {
  const existing = String(row['复核登记号'] ?? '').trim()
  if (existing) return existing
  const year = String(row['复核年度'] ?? '').trim() || String(new Date().getFullYear())
  const pool = String(row['碳库类型'] ?? '').trim() || '未标注碳库'
  const id = Number(row.id) || 0
  return `CR-${year}-${pool}-${String(id).padStart(4, '0')}`
}

/**
 * 复核结论按碳密度分档：
 * - 漏填 → 退回补填（不是驳回，按原处置另行查看）
 * - 负数 / 非数值 / 越界 → 不予受理
 * - 零值 → 暂缓受理
 * - 正常 → 受理复核
 */
export function reviewConclusion(row: EntryRow): DensityVerdict {
  return evaluateDensity(row['碳密度'])
}

/**
 * 提交复核按碳密度分档给出结论；
 * 「复核签发 / 确认记录」必须拿合格密度，防止异常件被签成已确认。
 */
export function guardAction(
  row: EntryRow,
  action: string,
  _context: ActionContext,
): string | null {
  if (action !== '复核签发' && action !== '确认记录') return null
  const verdict = reviewConclusion(row)
  if (verdict.admitted) return null
  return `${verdict.conclusion}：${verdict.reason}（复核结论「${verdict.conclusion}」，不能签发）`
}

/** 碳密度按分档给出结论，动作目标随之改写，不做静默放行。 */
export function resolveAction(
  row: EntryRow,
  action: string,
  _context: ActionContext,
): { target: string; patch?: Partial<EntryRow>; error?: string } | undefined {
  if (action === '复核通过') {
    const verdict = reviewConclusion(row)
    if (verdict.admitted) return undefined
    // 不合格的密度不能被「复核通过」洗成已复核，落回退回档并在结论里写清原因。
    return {
      target: '已退回',
      patch: {
        '复核状态': verdict.conclusion,
        '复核结论': verdict.conclusion,
        '复核历史': appendHistory(row, `复核通过被拒：${verdict.conclusion}（${verdict.reason}）`),
      },
    }
  }
  if (action !== '提交复核') return undefined
  const verdict = reviewConclusion(row)
  if (verdict.kind === 'valid') {
    const reviewNo = reviewNoFor(row)
    return {
      target: '待复核',
      patch: {
        '复核登记号': reviewNo,
        '复核状态': '待复核',
        '复核结论': '受理复核',
        '复核历史': appendHistory(row, `受理复核（${reviewNo}）`),
      },
    }
  }
  // 漏填、负数、零值、非数值：各自落到不同的复核结论，记录保留原处可查。
  return {
    target: verdict.kind === 'missing' ? '草稿' : '已退回',
    patch: {
      '复核状态': verdict.conclusion,
      '复核结论': verdict.conclusion,
      '复核历史': appendHistory(row, `${verdict.conclusion}：${verdict.reason}`),
    },
  }
}

export function patchAction(
  row: EntryRow,
  action: string,
  _context: ActionContext,
): Partial<EntryRow> | undefined {
  if (action === '复核通过') {
    const verdict = reviewConclusion(row)
    if (!verdict.admitted) {
      return {
        '复核状态': verdict.conclusion,
        '复核结论': verdict.conclusion,
        '复核历史': appendHistory(row, `${verdict.conclusion}：${verdict.reason}`),
      }
    }
    return {
      '复核登记号': reviewNoFor(row),
      '复核状态': '已复核',
      '复核结论': '复核通过',
      '复核历史': appendHistory(row, '复核通过'),
      '生效版本': String(row['生效版本'] ?? '').trim() || `v${Number(row.id) || 1}`,
    }
  }
  if (action === '复核退回') {
    const verdict = reviewConclusion(row)
    return {
      '复核登记号': reviewNoFor(row),
      '复核状态': '已退回',
      '复核结论': verdict.conclusion === '受理复核' ? '退回更正' : verdict.conclusion,
      '复核历史': appendHistory(row, verdict.conclusion === '受理复核' ? '退回更正' : verdict.conclusion),
    }
  }
  if (action === '复核签发' || action === '确认记录') {
    if (action === '确认记录') {
      return {
        '复核状态': '已签发',
        '复核结论': String(row['复核结论'] ?? '').trim() || '复核通过',
        '复核历史': appendHistory(row, '确认签发'),
      }
    }
    return {
      '复核状态': '已签发',
      '复核结论': String(row['复核结论'] ?? '').trim() || '复核通过',
      '复核历史': appendHistory(row, '复核签发'),
    }
  }
  if (action === '更正重开') {
    return {
      // 按原号重开：保留原复核登记号，只把轮次状态打回复核中。
      '复核登记号': reviewNoFor(row),
      '复核状态': '待复核',
      '复核结论': '更正重开',
      '复核历史': appendHistory(row, `更正重开（原号 ${reviewNoFor(row)}）`),
    }
  }
  return undefined
}

function appendHistory(row: EntryRow, entry: string): string {
  const previous = String(row['复核历史'] ?? '').trim()
  return previous ? `${previous} | ${entry}` : entry
}

export type CarbonCorrection = {
  ok: true
  patch: Partial<EntryRow>
} | { ok: false; message: string }

/**
 * 更正：只允许改动碳储量字段本身。
 * 值和方法必须在各自范围内一起出现：更正后的碳密度必须落在准入区间内，
 * 估算方法必须非空；任何一项不合格整笔更正都不落盘。
 * 年度汇总在途时按原复核登记号重开，并记入复核历史。
 */
export function correctEntry(
  row: EntryRow,
  values: Record<string, string>,
  _context: ActionContext,
): CarbonCorrection {
  const reviewNo = reviewNoFor(row)
  const merged: EntryRow = {
    ...row,
    ...Object.fromEntries(
      Object.entries(values).map(([field, value]) => [field, String(value ?? '').trim()]),
    ),
  }
  if (!String(merged['估算方法'] ?? '').trim()) {
    return { ok: false, message: '估算方法不能为空，值与估算方法必须在各自范围内一起出现' }
  }
  const verdict = reviewConclusion(merged)
  if (!verdict.admitted) {
    return {
      ok: false,
      message: `更正后的碳密度不合格：${verdict.conclusion}（${verdict.reason}）`,
    }
  }
  return {
    ok: true,
    patch: {
      ...Object.fromEntries(
        Object.entries(values).map(([field, value]) => [field, String(value ?? '').trim()]),
      ),
      status: '待复核',
      pending: true,
      '复核登记号': reviewNo,
      '复核状态': '待复核',
      '复核结论': '更正重开',
      '复核历史': appendHistory(row, `更正重开（原号 ${reviewNo}）`),
    },
  }
}

/** 动作落盘后的连带写入：签发时把凭据补给同年度、同碳库的在途汇总，并记入复核台账。 */
export function afterAction(
  row: EntryRow,
  action: string,
  target: string,
  context: ActionContext,
): FollowUp[] | undefined {
  const pool = String(row['碳库类型'] ?? '').trim()
  const year = String(row['复核年度'] ?? '').trim()
  const reviewNo = String(row['复核登记号'] ?? '').trim()
  if (!pool || !reviewNo) return undefined
  const followUps: FollowUp[] = []
  if (String(context.currentKey ?? '') === MODULE) {
    followUps.push({
      kind: 'append',
      key: 'carbon-ledger',
      row: {
        id: 0,
        status: '已接件',
        pending: false,
        abnormal: false,
        '复核登记号': reviewNo,
        '动作': action,
        '结果': target,
        '登记时间': new Date().toISOString(),
        '说明': `${pool} ${year} ${String(row['估算方法'] ?? '').trim()} / ${normalizeDensity(row['碳密度'])}`,
      },
    })
  }
  if ((action !== '复核签发' && action !== '确认记录') || target !== '已确认') return followUps
  const summaries = context.all['summary'] ?? []
  for (const summary of summaries) {
    if (
      String(summary.status ?? '') !== '待确认'
      || String(summary['监测指标'] ?? '').trim() !== pool
      || String(summary['汇总年份'] ?? '').trim() !== year
      || String(summary['误差凭据号'] ?? '').trim() !== ''
    ) {
      continue
    }
    followUps.push({
      kind: 'patch',
      key: 'summary',
      id: Number(summary.id),
      patch: {
        '误差方法': String(row['估算方法'] ?? '').trim(),
        '误差方法碳密度': normalizeDensity(row['碳密度']),
        '误差凭据号': reviewNo,
        '误差采用说明': `本轮签发后按实办补录（${pool} ${year}，${reviewNo}）`,
      },
    })
  }
  return followUps
}

/**
 * 复核结论的严重度：数值越小越严重。
 * 同一批申请按此排序，异常与漏填优先于正常受理件。
 */
export const REVIEW_SEVERITY: Record<string, number> = {
  '不予受理': 0,
  '退回更正': 1,
  '退回补填': 2,
  '暂缓受理': 3,
  '受理复核': 4,
  '复核通过': 5,
  '复核签发': 6,
}

export function reviewSeverity(conclusion: string): number {
  return REVIEW_SEVERITY[conclusion] ?? 9
}

/** 一条记录的复核结论与严重度，供工作台排序和展示。 */
export function reviewOutcome(row: EntryRow): {
  conclusion: string
  severity: number
  label: string
  note: string
} {
  const verdict = evaluateDensity(row['碳密度'])
  const stored = String(row['复核结论'] ?? '').trim()
  const conclusion = stored && stored in REVIEW_SEVERITY ? stored : verdict.conclusion
  return {
    conclusion,
    severity: reviewSeverity(conclusion),
    label: densityLabel(verdict.kind),
    note: verdict.reason,
  }
}

/**
 * 年度汇总视角的版本研判：同一碳库同一轮次里有多个方法时，
 * 若其中一套已经本轮定版，另一套按新一期复测材料归档；否则需要本轮重审。
 */
export function summarizePoolConflict(
  pool: string,
  period: string,
  rows: EntryRow[],
): { decision: string; reason: string; methods: string[]; adoptedReviewNo: string } {
  const live = rows.filter(
    (row) =>
      String(row['碳库类型'] ?? '').trim() === pool
      && String(row['复核年度'] ?? '').trim() === period
      && rowActive(row)
      && String(row['估算方法'] ?? '').trim() !== '',
  )
  const methods = [...new Set(live.map((row) => String(row['估算方法'] ?? '').trim()))]
  if (methods.length <= 1) {
    return {
      decision: '无冲突',
      reason: '同一碳库本轮只有一个核验方法',
      methods,
      adoptedReviewNo: live[0] ? String(live[0]['复核登记号'] ?? '') : '',
    }
  }
  const settled = live.find(rowSettled)
  if (settled) {
    return {
      decision: '新一期复测材料',
      reason: '本轮已有定版签发，另一套独立方法作为新一期复测材料归档，不回改本轮版本',
      methods,
      adoptedReviewNo: String(settled['复核登记号'] ?? ''),
    }
  }
  return {
    decision: '本轮重审',
    reason: '同一碳库本轮出现多套独立方法且尚未签发，需要本轮重审；字段不可跨方法拼装',
    methods,
    adoptedReviewNo: live
      .map((row) => String(row['复核登记号'] ?? ''))
      .filter(Boolean)
      .join(' / '),
  }
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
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
