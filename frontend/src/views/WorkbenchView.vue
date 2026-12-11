<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p v-if="meta.key === 'carbon'" class="status-legend">
      <span
        v-for="item in densitySummary"
        :key="item.label"
        class="legend-item"
        :data-testid="`density-count-${item.kind}`"
      >
        {{ item.label }}：{{ item.count }}
      </span>
    </p>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reloadPage">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
      <button
        v-if="meta.key === 'carbon'"
        class="btn ghost"
        :class="{ primary: missingOnly }"
        data-testid="missing-queue"
        type="button"
        @click="toggleMissingQueue"
      >
        空密度申请（原处置）：{{ missingCount }}
      </button>
      <RouterLink v-if="meta.key === 'carbon'" class="btn" to="/summary" data-testid="goto-summary">
        切换到年报实办
      </RouterLink>
    </form>

    <div v-if="meta.key === 'carbon'" class="review-panel" data-testid="carbon-review-panel">
      <div class="review-head">
        <strong>估值复核</strong>
        <span class="review-hint">
          准入阈值：碳密度须落在（0，1000] tC/ha；空密度、负值、零值分别处置。
        </span>
      </div>
      <p v-if="selectedCarbon" class="review-line">
        <span data-testid="review-selected">
          当前记录 #{{ selectedCarbon.id }} · {{ selectedCarbon['碳库类型'] }}
        </span>
        <span data-testid="density-raw">碳密度：{{ selectedCarbon['碳密度'] || '（空）' }}</span>
        <span data-testid="density-verdict">判定：{{ selectedVerdict.label }} · {{ selectedVerdict.conclusion }}</span>
        <span data-testid="density-reason">{{ selectedVerdict.reason }}</span>
        <span data-testid="density-threshold">
          准入阈值：漏填 = 空值；异常 = 非数值 / 负数 / 大于 1000；零值单独暂缓。单位 tC/ha
        </span>
        <span data-testid="review-no">复核登记号：{{ selectedCarbon['复核登记号'] || '未生成' }}</span>
        <span data-testid="review-history">复核历史：{{ selectedCarbon['复核历史'] || '—' }}</span>
      </p>
      <p v-else class="review-line muted" data-testid="review-empty">选择一条碳储量记录查看复核判定</p>
      <div v-if="selectedCarbon" class="review-conflict" data-testid="conflict-panel">
        <span data-testid="conflict-decision">
          版本研判：{{ conflict.hasConflict ? conflict.decision?.decision : '暂无冲突版本' }}
        </span>
        <span data-testid="conflict-reason">
          {{ conflict.hasConflict ? conflict.decision?.reason : '同一碳库目前只有一个核验版本' }}
        </span>
        <span v-if="conflict.hasConflict" data-testid="conflict-adopted">
          本轮采用：{{ conflict.adoptedReviewNo || '待定' }}
        </span>
      </div>
    </div>

    <div v-if="meta.key === 'summary'" class="review-panel" data-testid="summary-credential-panel">
      <div class="review-head">
        <strong>实办误差采用凭据</strong>
        <span class="review-hint">方法、碳密度与复核登记号必须同源，两个方法的样本不能混搭。</span>
      </div>
      <p v-if="selectedSummary" class="review-line">
        <span data-testid="credential-selected">当前汇总 #{{ selectedSummary.id }} · {{ selectedSummary['汇总年份'] }}</span>
        <span data-testid="credential-method">采用方法：{{ trace.method || '未填写' }}</span>
        <span data-testid="credential-density">碳密度：{{ trace.density || '未填写' }}</span>
        <span data-testid="credential-review-no">复核登记号：{{ trace.reviewNo || '未填写' }}</span>
        <span data-testid="credential-reason">采用理由：{{ trace.reason || '未填写' }}</span>
        <span data-testid="credential-result">审定结果：{{ trace.reviewResult || '—' }}（{{ trace.adoptedStatus || '—' }}）</span>
        <span data-testid="credential-source">
          凭据来源：#{{ trace.sourceId ?? '—' }} {{ trace.found ? '同源命中' : '未能同源命中' }}
        </span>
        <span data-testid="credential-adopted">
          本轮实际采用版本：{{ adoptedLabel }}
        </span>
        <span data-testid="credential-notice">{{ credentialNotice }}</span>
        <span data-testid="pool-conflict">
          同碳库本轮研判：{{ poolConflict.decision }} —— {{ poolConflict.reason }}
          （方法：{{ poolConflict.methods.join('、') || '—' }}）
        </span>
      </p>
      <p v-else class="review-line muted" data-testid="credential-empty">选择一条年度汇总记录核对凭据</p>
    </div>

    <div class="table-scroll"><table class="data-table" :data-testid="`table-${meta.key}`">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in pagedRows"
          :key="String(row.id)"
          :data-testid="`row-${row.id}`"
          :data-status="String(row.status)"
          :class="{ selected: Number(row.id) === Number(selectedId) }"
          @click="selectRow(row)"
        >
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in actionList"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click.stop="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              v-if="meta.key === 'carbon' || meta.key === 'summary'"
              class="link"
              type="button"
              :data-testid="`edit-${row.id}`"
              @click.stop="openEdit(row)"
            >
              更正
            </button>
          </td>
        </tr>
        <tr v-if="!visibleRows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            {{ emptyText }}
          </td>
        </tr>
      </tbody>
    </table></div>
    <nav v-if="visibleRows.length > pageSize" class="pager" data-testid="pager">
      <button class="btn ghost" type="button" :disabled="page === 0" data-testid="prev-page" @click="gotoPage(page - 1)">
        上一页
      </button>
      <span data-testid="page-indicator">
        第 {{ page + 1 }} / {{ pageCount }} 页（每页 {{ pageSize }} 条，当前页 {{ pagedRows.length }} 条）
      </span>
      <button class="btn ghost" type="button" :disabled="page + 1 >= pageCount" data-testid="next-page" @click="gotoPage(page + 1)">
        下一页
      </button>
    </nav>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in createFields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input
            v-model="createValues[field]"
            :data-testid="`create-${field}`"
            :required="requiredFields.includes(field)"
          />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <div v-if="showEdit" class="modal-backdrop" data-testid="edit-modal">
      <form class="modal" @submit.prevent="submitEdit">
        <h3>更正{{ meta.entity }} #{{ editingId }}</h3>
        <p class="review-hint">按原复核登记号重开；值与估算方法必须在各自范围内一起出现。</p>
        <label v-for="field in editFields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="editValues[field]" :data-testid="`edit-${field}`" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showEdit = false">取消</button>
          <button class="btn primary" data-testid="submit-edit" type="submit" :disabled="editing">
            {{ editing ? '提交中…' : '确认更正' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="error-message">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { RouterLink } from 'vue-router'

import {
  correctEntry,
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import {
  adoptedVersionForSummary,
  conflictForRow,
  densityLabel,
  evaluateDensity,
  reviewOutcome,
  summarizePoolConflict,
  traceAdoptedCredential,
} from '@/domain/carbon'
import type { ConflictReport } from '@/domain/carbon'
import { inspectCredential } from '@/domain/summary'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = shallowRef<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const showEdit = ref(false)
const editing = ref(false)
const editingId = ref(0)
const editValues = ref<Record<string, string>>({})
const selectedId = ref(0)
const missingOnly = ref(false)
const page = ref(0)
const pageSize = 50

const createFields = meta.createFields ?? meta.fields
const requiredFields = meta.requiredFields ?? meta.fields.slice(0, 3)
const editFields = meta.key === 'carbon'
  ? ['碳库类型', '碳密度', '估算方法', '复核年度', '附注']
  : meta.key === 'summary'
    ? ['误差方法', '误差方法碳密度', '误差凭据号', '误差采用说明']
    : meta.fields.slice(0, 3)
const actionList = meta.actions

const visibleRows = computed(() => {
  const base = missingOnly.value
    ? rows.value.filter((row) => String(row['碳密度'] ?? '').trim() === '')
    : rows.value
  if (meta.key !== 'carbon') return base
  // 碳储量按复核结论严重度排序：异常和漏填排在正常受理件前面。
  return [...base].sort(
    (a, b) =>
      reviewOutcome(a).severity - reviewOutcome(b).severity
      || (Number(a.id) || 0) - (Number(b.id) || 0),
  )
})
const missingCount = computed(
  () => rows.value.filter((row) => String(row['碳密度'] ?? '').trim() === '').length,
)
const pageCount = computed(() => Math.max(1, Math.ceil(visibleRows.value.length / pageSize)))
const pagedRows = computed(() =>
  visibleRows.value.slice(page.value * pageSize, (page.value + 1) * pageSize),
)

function gotoPage(target: number) {
  page.value = Math.min(Math.max(0, target), pageCount.value - 1)
}
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === '待复核').length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === '已确认').length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)
const densitySummary = computed(() => {
  const kinds = ['missing', 'negative', 'zero', 'nonnumeric', 'out_of_range', 'valid'] as const
  return kinds.map((kind) => ({
    kind,
    label: densityLabel(kind),
    count: rows.value.filter((row) => evaluateDensity(row['碳密度']).kind === kind).length,
  }))
})

const selectedCarbon = computed(() =>
  meta.key === 'carbon'
    ? rows.value.find((row) => Number(row.id) === Number(selectedId.value)) ?? null
    : null,
)
const selectedVerdict = computed(() => {
  if (!selectedCarbon.value) {
    return { label: '—', conclusion: '—', reason: '—', kind: 'valid' as const }
  }
  const verdict = evaluateDensity(selectedCarbon.value['碳密度'])
  return { ...verdict, label: densityLabel(verdict.kind) }
})
const conflict = computed<ConflictReport>(() => {
  if (!selectedCarbon.value) {
    return {
      hasConflict: false,
      decision: null,
      current: null,
      incoming: null,
      peerId: null,
      adoptedReviewNo: '',
      settled: false,
    }
  }
  return conflictForRow(selectedCarbon.value, rows.value)
})

const selectedSummary = computed(() =>
  meta.key === 'summary'
    ? rows.value.find((row) => Number(row.id) === Number(selectedId.value)) ?? null
    : null,
)
const carbonRows = computed(() =>
  meta.key === 'summary' ? listEntries('carbon').items : [],
)
const trace = computed(() => {
  if (!selectedSummary.value) {
    return {
      found: false,
      method: '',
      density: '',
      reviewNo: '',
      pool: '',
      year: '',
      reviewResult: '',
      adoptedStatus: '',
      history: '',
      sourceId: null,
      reason: '',
    }
  }
  return traceAdoptedCredential(selectedSummary.value, carbonRows.value)
})
const adoptedLabel = computed(() => {
  if (!selectedSummary.value) return '—'
  const adopted = adoptedVersionForSummary(selectedSummary.value, carbonRows.value)
  if (!adopted) return '暂无本轮版本'
  return `#${adopted.id} ${adopted['估算方法']} / ${adopted['碳密度']} / ${adopted['复核登记号'] || '无号'}（${adopted.status}）`
})
const credentialState = computed(() =>
  selectedSummary.value ? inspectCredential(selectedSummary.value, carbonRows.value) : null,
)
const poolConflict = computed(() => {
  if (!selectedSummary.value) {
    return { decision: '—', reason: '—', methods: [] as string[], adoptedReviewNo: '' }
  }
  return summarizePoolConflict(
    String(selectedSummary.value['监测指标'] ?? '').trim(),
    String(selectedSummary.value['汇总年份'] ?? '').trim(),
    carbonRows.value,
  )
})
const credentialNotice = computed(() => {
  const state = credentialState.value
  if (!state) return ''
  if (!state.complete) return `凭据不完整：缺少${state.missing.join('、')}`
  if (state.mismatch) return '方法、碳密度与复核登记号不同源，两个方法的样本不能混搭'
  return '凭据三件套同源，可核定整套估算'
})
const emptyText = computed(() =>
  missingOnly.value ? '暂无空密度申请' : `暂无${meta.name}数据，可先登记${meta.entity}`,
)

function resetFilters() {
  filters.value = {}
  missingOnly.value = false
  void reload()
}

function toggleMissingQueue() {
  missingOnly.value = !missingOnly.value
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

function openEdit(row: EntryRow) {
  editingId.value = Number(row.id)
  editValues.value = Object.fromEntries(
    editFields.map((field) => [field, String(row[field] ?? '')]),
  )
  errorMessage.value = ''
  showEdit.value = true
}

async function submitEdit() {
  editing.value = true
  errorMessage.value = ''
  try {
    const result = await correctEntry(meta.key, editingId.value, editValues.value)
    if (!result.ok) throw new Error(result.message)
    showEdit.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '更正失败'
  } finally {
    editing.value = false
  }
}

function selectRow(row: EntryRow) {
  selectedId.value = Number(row.id)
  const index = visibleRows.value.findIndex((item) => Number(item.id) === Number(row.id))
  if (index >= 0) page.value = Math.floor(index / pageSize)
}

function reloadPage() {
  page.value = 0
  missingOnly.value = false
  void reload()
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  selectedId.value = Number(row.id)
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload(row)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload(changedRow?: EntryRow) {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    if (changedRow) {
      // 单条动作只替换命中行，避免整表重新渲染拖慢下一件定时工作。
      const nextId = Number(changedRow.id)
      const stored = payload.items.find((item) => Number(item.id) === nextId)
      if (stored) {
        const index = rows.value.findIndex((item) => Number(item.id) === nextId)
        if (index >= 0) {
          const next = rows.value.slice()
          next[index] = stored
          rows.value = next
        } else {
          rows.value = payload.items
        }
        total.value = payload.total
        return
      }
    }
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(() => {
  void reload().then(() => {
    if (meta.key === 'carbon') {
      // 默认选中最需要处置的一条（严重度最高且仍在途）。
      const urgent = visibleRows.value.find((row) =>
        ['不予受理', '退回更正', '退回补填', '暂缓受理'].includes(reviewOutcome(row).conclusion),
      )
      const first = urgent ?? visibleRows.value[0]
      if (first) selectRow(first)
      return
    }
    const first = rows.value[0]
    if (first) selectedId.value = Number(first.id)
  })
})
</script>
