import { beforeEach, describe, expect, it } from 'vitest'

import { correctEntry, listEntries, runAction } from '@/api/local-service'
import { resetRows } from '@/data/local-store'
import { MODULES } from '@/data/modules'
import {
  adoptedVersionForSummary,
  conflictForRow,
  summarizePoolConflict,
  traceAdoptedCredential,
} from '@/domain/carbon'

function carbon(id: number) {
  return listEntries('carbon').items.find((row) => Number(row.id) === id)!
}

function summary(id: number) {
  return listEntries('summary').items.find((row) => Number(row.id) === id)!
}

describe('年度汇总与本轮采用版本', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
  })

  it('从汇总回查本轮实际采用的完整方法、密度与理由', () => {
    const trace = traceAdoptedCredential(summary(3), listEntries('carbon').items)
    expect(trace.found).toBe(true)
    expect(trace.method).toBe('常规估算法')
    expect(trace.density).toBe('31.80')
    expect(trace.reviewNo).toBe('CR-2024-土壤层-0001')
    expect(trace.reviewResult).toBe('复核通过')
    expect(trace.reason).toContain('2024')
  })

  it('凭据指向的版本就是本轮采用的版本', () => {
    const adopted = adoptedVersionForSummary(summary(2), listEntries('carbon').items)
    expect(adopted).toBeTruthy()
    expect(String(adopted!['复核登记号'])).toBe(summary(2)['误差凭据号'])
  })

  it('同一碳库本轮多方法未签发时判为本轮重审', () => {
    const report = summarizePoolConflict('灌木层', '2026', listEntries('carbon').items)
    expect(report.methods).toContain('常规估算法')
    expect(report.methods).toContain('遥感反演法')
    expect(report.decision).toBe('本轮重审')
  })

  it('本轮签发后另一套资料转为新一期复测材料', () => {
    runAction('carbon', 2, '复核通过')
    runAction('carbon', 2, '复核签发')
    const report = summarizePoolConflict('灌木层', '2026', listEntries('carbon').items)
    expect(report.decision).toBe('新一期复测材料')
    expect(report.adoptedReviewNo).toBe(carbon(2)['复核登记号'])
  })

  it('更正与汇总在途相遇时仍能追到完整有效版本', () => {
    runAction('carbon', 2, '复核通过')
    const result = correctEntry('carbon', 2, { '碳密度': '22.55', '估算方法': '常规估算法' })
    expect(result.ok).toBe(true)
    const reopened = carbon(2)
    expect(reopened.status).toBe('待复核')
    expect(reopened['复核登记号']).toBe('CR-2026-灌木层-0002')
    const trace = traceAdoptedCredential(summary(2), listEntries('carbon').items)
    expect(trace.reviewNo).toBe('CR-2026-灌木层-0002')
  })

  it('上年签发的报告保持原样，不被本轮更正改写', () => {
    const before = { ...summary(3) }
    correctEntry('carbon', 2, { '碳密度': '22.55', '估算方法': '常规估算法' })
    const after = summary(3)
    expect(after['误差方法']).toBe(before['误差方法'])
    expect(after['误差方法碳密度']).toBe(before['误差方法碳密度'])
    expect(after['误差凭据号']).toBe(before['误差凭据号'])
    expect(after['误差采用说明']).toBe(before['误差采用说明'])
  })

  it('签发后自动给在途汇总补齐凭据', () => {
    runAction('carbon', 5, '复核通过')
    // 草本层零值不能签发
    const blocked = runAction('carbon', 5, '复核签发')
    expect(blocked.ok).toBe(false)
    // 先把草本层改到合格区间
    const corrected = correctEntry('carbon', 5, { '碳密度': '12.30', '估算方法': '样地实测法' })
    expect(corrected.ok).toBe(true)
    runAction('carbon', 5, '复核通过')
    expect(runAction('carbon', 5, '复核签发').ok).toBe(true)
    const filled = summary(4)
    expect(filled['误差方法']).toBe('样地实测法')
    expect(filled['误差方法碳密度']).toBe('12.30')
    expect(filled['误差凭据号']).toBe(carbon(5)['复核登记号'])
  })
})

describe('同碳库冲突的界面口径', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
  })

  it('22.50 常规估算法被受理但未签发时显示本轮重审', () => {
    const report = conflictForRow(carbon(2), listEntries('carbon').items)
    expect(report.hasConflict).toBe(true)
    expect(report.decision?.decision).toBe('本轮重审')
  })

  it('另一周期版本不触发本轮重审', () => {
    const report = conflictForRow(carbon(3), listEntries('carbon').items)
    expect(report.hasConflict).toBe(false)
  })
})
