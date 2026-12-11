import { beforeEach, describe, expect, it } from 'vitest'

import { correctEntry, createEntry, listEntries, runAction } from '@/api/local-service'
import { resetRows } from '@/data/local-store'
import { MODULES } from '@/data/modules'
import {
  adoptedVersionFor,
  conflictForRow,
  evaluateDensity,
  resolveVersionConflict,
  reviewOutcome,
  traceAdoptedCredential,
} from '@/domain/carbon'
import { inspectCredential } from '@/domain/summary'

function carbonRow(id: number) {
  return listEntries('carbon').items.find((row) => Number(row.id) === id)!
}

function summaryRow(id: number) {
  return listEntries('summary').items.find((row) => Number(row.id) === id)!
}

describe('碳密度准入阈值', () => {
  it('漏填、负数、零值分别给出不同结论', () => {
    expect(evaluateDensity('').conclusion).toBe('退回补填')
    expect(evaluateDensity('   ').conclusion).toBe('退回补填')
    expect(evaluateDensity('-2').conclusion).toBe('不予受理')
    expect(evaluateDensity('0').conclusion).toBe('暂缓受理')
    expect(evaluateDensity('0').code).not.toBe(evaluateDensity('-2').code)
  })

  it('非数值与越界按异常数值处理，正常值可受理', () => {
    expect(evaluateDensity('abc').kind).toBe('nonnumeric')
    expect(evaluateDensity('1000.01').kind).toBe('out_of_range')
    expect(evaluateDensity('22.50').kind).toBe('valid')
    expect(evaluateDensity('1000').admitted).toBe(true)
  })
})

describe('碳储量复核流转', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
  })

  it('填 -2 的记录提交复核不会进入已确认，而是给出异常结论', () => {
    const target = listEntries('carbon').items.find((row) => String(row['碳密度']).startsWith('-'))!
    const result = runAction('carbon', Number(target.id), '提交复核')
    expect(result.ok).toBe(true)
    const updated = carbonRow(Number(target.id))
    expect(updated.status).not.toBe('已确认')
    expect(updated['复核结论']).toBe('不予受理')
    expect(updated['复核历史']).toContain('不予受理')
  })

  it('空密度走原处置队列，不计入可复核件', () => {
    const result = runAction('carbon', 1, '提交复核')
    expect(result.ok).toBe(true)
    const updated = carbonRow(1)
    expect(updated.status).toBe('草稿')
    expect(updated['复核结论']).toBe('退回补填')
  })

  it('零值暂缓受理，与漏填和负数结论不同', () => {
    runAction('carbon', 5, '提交复核')
    expect(carbonRow(5)['复核结论']).toBe('暂缓受理')
  })

  it('正常值提交复核生成复核登记号并可签发', () => {
    runAction('carbon', 2, '提交复核')
    const submitted = carbonRow(2)
    expect(submitted.status).toBe('待复核')
    expect(submitted['复核登记号']).toBeTruthy()
    const reviewNo = submitted['复核登记号']
    expect(runAction('carbon', 2, '复核通过').ok).toBe(true)
    expect(carbonRow(2).status).toBe('已复核')
    expect(carbonRow(2)['复核登记号']).toBe(reviewNo)
  })

  it('复核动作写入接件台账，台账随动作累积', () => {
    runAction('carbon', 2, '复核通过')
    const ledger = listEntries('carbon-ledger').items
    expect(ledger.length).toBeGreaterThan(0)
    expect(String(ledger[ledger.length - 1]['复核登记号'])).toBe(carbonRow(2)['复核登记号'])
    expect(String(ledger[ledger.length - 1]['动作'])).toBe('复核通过')
  })
})

describe('同碳库版本冲突研判', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
  })

  it('本轮未签发时，22.50 常规估算法与独立方法冲突判为本轮重审', () => {
    const current = carbonRow(2)
    const report = conflictForRow(current, listEntries('carbon').items)
    expect(report.hasConflict).toBe(true)
    expect(report.decision?.decision).toBe('本轮重审')
    expect(report.decision?.requiresReReview).toBe(true)
    expect(report.decision?.reason).toContain('不可拼装')
  })

  it('本轮已签发后，新资料作为新一期复测材料', () => {
    const decision = resolveVersionConflict(
      {
        pool: '灌木层',
        method: '常规估算法',
        density: '22.50',
        reviewNo: 'CR-2026-A',
        period: '2026',
        version: 1,
        issued: true,
      },
      {
        pool: '灌木层',
        method: '遥感反演法',
        density: '24.10',
        reviewNo: 'CR-2026-B',
        period: '2026',
        version: 1,
        issued: false,
      },
    )
    expect(decision.decision).toBe('新一期复测材料')
    expect(decision.requiresReReview).toBe(false)
    expect(decision.adoptedReviewNo).toBe('CR-2026-A')
  })

  it('同轮同方法只作补充，维持原受理', () => {
    const decision = resolveVersionConflict(
      {
        pool: '灌木层',
        method: '常规估算法',
        density: '22.50',
        reviewNo: 'CR-2026-A',
        period: '2026',
        version: 1,
        issued: false,
      },
      {
        pool: '灌木层',
        method: '常规估算法',
        density: '22.60',
        reviewNo: 'CR-2026-C',
        period: '2026',
        version: 2,
        issued: false,
      },
    )
    expect(decision.decision).toBe('同轮同方法补充')
    expect(decision.adoptedReviewNo).toBe('CR-2026-A')
  })

  it('同一碳库同一轮只采用一个完整有效版本', () => {
    const adopted = adoptedVersionFor('灌木层', '2026', listEntries('carbon').items)
    expect(adopted).toBeTruthy()
    expect(adopted!['复核登记号']).toBeTruthy()
  })
})

describe('年度汇总误差采用凭据', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
  })

  it('三件套齐全且同源时认定为完整凭据', () => {
    const view = inspectCredential(summaryRow(1), listEntries('carbon').items)
    expect(view.complete).toBe(true)
    expect(view.mismatch).toBe(false)
  })

  it('缺碳密度或复核登记号即视为不完整', () => {
    const view = inspectCredential(summaryRow(4), listEntries('carbon').items)
    expect(view.complete).toBe(false)
    expect(view.missing).toContain('误差方法碳密度')
    expect(view.missing).toContain('误差凭据号')
  })

  it('两个方法的字段拼在一起时判定不同源，不能签认', () => {
    const view = inspectCredential(summaryRow(5), listEntries('carbon').items)
    expect(view.complete).toBe(true)
    expect(view.mismatch).toBe(true)
    const result = runAction('summary', 5, '确认记录')
    expect(result.ok).toBe(false)
    expect(result.message).toContain('不同源')
  })

  it('凭据对应碳储量未复核通过时不能核定汇总', () => {
    // SUMM-0002 指向仍在待复核的 CR-2026-灌木层-0002
    const result = runAction('summary', 2, '确认记录')
    expect(result.ok).toBe(false)
  })

  it('复核签发后，按原号重开的更正仍能在年报中回查', () => {
    const result = correctEntry('summary', 3, {
      '误差方法': '常规估算法',
      '误差方法碳密度': '31.80',
      '误差凭据号': 'CR-2024-土壤层-0001',
      '误差采用说明': '2024 年度复核后更正，保留原凭据号',
    })
    expect(result.ok).toBe(true)
    const trace = traceAdoptedCredential(summaryRow(3), listEntries('carbon').items)
    expect(trace.found).toBe(true)
    expect(trace.method).toBe('常规估算法')
    expect(trace.density).toBe('31.80')
    expect(trace.reviewNo).toBe('CR-2024-土壤层-0001')
  })
})

describe('更正与重开', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
  })

  it('更正按原复核登记号重开，不换号', () => {
    const before = carbonRow(2)
    const original = String(before['复核登记号'])
    const result = correctEntry('carbon', 2, {
      '碳库类型': '灌木层',
      '碳密度': '22.55',
      '估算方法': '常规估算法',
      '复核年度': '2026',
      '附注': '更正后重开',
    })
    expect(result.ok).toBe(true)
    const after = carbonRow(2)
    expect(after['复核登记号']).toBe(original)
    expect(after.status).toBe('待复核')
    expect(after['复核结论']).toBe('更正重开')
  })

  it('更正值超出准入区间时整笔拒绝，不产生半套版本', () => {
    const result = correctEntry('carbon', 2, { '碳密度': '-1', '估算方法': '常规估算法' })
    expect(result.ok).toBe(false)
    expect(carbonRow(2)['碳密度']).toBe('22.50')
  })

  it('空密度登记仍可建立，但结论落在漏填档', () => {
    const result = createEntry('carbon', {
      '碳库类型': '乔木层',
      '碳密度': '',
      '估算方法': '样地实测法',
      '复核年度': '2026',
    })
    expect(result.ok).toBe(true)
    const created = listEntries('carbon').items.at(-1)!
    expect(created['复核结论']).toBe('退回补填')
    expect(reviewOutcome(created).conclusion).toBe('退回补填')
  })
})
