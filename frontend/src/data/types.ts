/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
  /** 登记时必填的字段；缺省为 fields 的前三项。 */
  requiredFields?: string[]
  /** 登记弹窗里可填写的字段；缺省为全部 fields。 */
  createFields?: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type ActionContext = {
  /** 当前模块的全部记录。 */
  rows: EntryRow[]
  /** 所有模块的当前记录，用于跨模块核对凭据来源。 */
  all: Record<string, EntryRow[]>
  /** 当前动作所属模块。 */
  currentKey?: string
}

/** 领域动作产生的连带写入：追加台账、或按编号补写其它模块的记录。 */
export type FollowUp =
  | { kind: 'append'; key: string; row: EntryRow }
  | { kind: 'patch'; key: string; id: number; patch: Partial<EntryRow>; status?: string }

/** 领域模块可选的校验 / 补丁钩子，供 local-service 在状态流转时调用。 */
export type DomainApi = {
  validate(values: Record<string, string>): string[]
  actionTarget(action: string): string | undefined
  guardAction?(row: EntryRow, action: string, context: ActionContext): string | null
  patchAction?(
    row: EntryRow,
    action: string,
    context: ActionContext,
  ): Partial<EntryRow> | undefined
  /** 允许按记录内容改写动作的目标状态（例如按碳密度给出不同复核结论）。 */
  resolveAction?(
    row: EntryRow,
    action: string,
    context: ActionContext,
  ): { target: string; patch?: Partial<EntryRow>; error?: string } | undefined
  /** 动作落盘后的连带写入，例如复核接件台账。 */
  afterAction?(
    row: EntryRow,
    action: string,
    target: string,
    context: ActionContext,
  ): FollowUp[] | undefined
  /** 登记时的初始补丁，例如按碳密度预置复核状态。 */
  initialPatch?(values: Record<string, string>): Partial<EntryRow>
  /** 是否允许执行某个动作（例如漏填记录不能提交复核）。 */
  actionAllowed?(row: EntryRow, action: string): boolean
  /** 更正时保留原复核登记号并重开。 */
  correctEntry?(
    row: EntryRow,
    values: Record<string, string>,
    context: ActionContext,
  ): { ok: true; patch: Partial<EntryRow>; followUps?: FollowUp[] } | { ok: false; message: string }
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}

export type LedgerEntry = {
  reviewNo: string
  action: string
  result: string
  at: string
  note: string
}
