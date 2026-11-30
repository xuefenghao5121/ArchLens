import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { BenchmarkCase, BenchmarkInfo } from '../../types'
import { PageErr, PageLoad } from '../shared/ui'
import './benchmarks.css'

/** Benchmark：每份 benchmark 是什么、agent 看什么、怎么判、哪些案例已经被看过。
 *  这一版只登记与展示——判分材料目前 agent 仍可读取，页面上如实写着。 */
export default function BenchmarksPage() {
  const { data, isError, error } = useQuery({ queryKey: ['benchmarks'], queryFn: api.benchmarks })
  const [picked, setPicked] = useState<string>('')
  const [seen, setSeen] = useState<'all' | 'unseen' | 'seen'>('all')
  const [disc, setDisc] = useState('all')
  const detailQ = useQuery({
    queryKey: ['benchmark', picked],
    queryFn: () => api.benchmark(picked),
    enabled: !!picked,
  })

  if (isError) return <PageErr error={error} />
  if (!data) return <PageLoad />

  const name = (b: BenchmarkInfo) => b.name

  return (
    <div className="bmp">
      <div className="page-head">
        <div>
          <h1>Benchmark</h1>
          <p className="page-sub">
            每份 benchmark 是什么形态、用什么语言、怎么构建与运行、怎么判、哪些文件对 agent 不可见。
            形态为「未声明」的说明它没有描述文件——agent 看什么、怎么判都没有记录。
          </p>
        </div>
      </div>

      {data.length === 0 && <div className="muted small">还没有 benchmark。新建任务时可以导入，或用 <code>wf bench-import --descriptor</code>。</div>}

      <div className="bmp-grid">
        {data.map((b) => (
          <button key={name(b)} type="button" className={'bmp-card' + (picked === name(b) ? ' on' : '')}
            onClick={() => setPicked(name(b))}>
            <h3>
              <span className="mono">{b.name}</span>
              {b.superseded_by && <span className="cfg-badge">已被 {b.superseded_by} 取代</span>}
            </h3>
            <div className="bmp-badges">
              <span className={'bmp-form ' + b.form}>{b.form === 'undeclared' ? '未声明形态' : formLabel(b.form)}</span>
              {b.language && <span className="cfg-badge">{langLabel(b.language)}</span>}
              {b.oracle && <span className="cfg-badge">{b.oracle}</span>}
            </div>
            <div className="cfg-meta">
              {b.kind && <span>{b.kind}</span>}
            </div>
            <div className="cfg-meta">
              {!!b.cases_count && <span>案例 {b.cases_count}</span>}
              {!!b.exposed_count && <span>已看过 {b.exposed_count}</span>}
              {!!b.hidden_count && <span>判分材料 {b.hidden_count}</span>}
              {!!b.unclassified_count && <span className="warn">未归类 {b.unclassified_count}</span>}
            </div>
            {b.form === 'undeclared'
              ? <div className="bmp-complete"><span className="bmp-check bad">没有描述文件：构建 / 运行 / 判据 / 指标都没有记录</span></div>
              : <div className="bmp-complete">
                <Check ok={b.has_build} label="构建" />
                <Check ok={b.has_run} label="运行" />
                <Check ok={!!b.oracle} label="判据" />
                <Check ok={b.has_metrics} label="指标" />
              </div>}
          </button>
        ))}
      </div>

      {picked && (
        detailQ.isError ? <PageErr error={detailQ.error} />
          : !detailQ.data ? <PageLoad text="读取 benchmark 详情…" />
            : <BenchmarkDetailView d={detailQ.data} seen={seen} setSeen={setSeen} disc={disc} setDisc={setDisc} />
      )}
    </div>
  )
}

function Check({ ok, label }: { ok?: boolean | null; label: string }) {
  if (ok == null) return <span className="bmp-check na">{label} 本形态不要求</span>
  return <span className={'bmp-check ' + (ok ? 'ok' : 'bad')}>{ok ? '✓' : '✗'} {label}</span>
}

function formLabel(f: string) {
  return ({ workload: '负载', rtl_issue: '修缺陷', spec_to_rtl: '看规格写 RTL', design_unit: '设计单元' } as Record<string, string>)[f] ?? f
}
function langLabel(l: string) {
  return ({ asm: '汇编', c: 'C', cpp: 'C++', systemverilog: 'SystemVerilog', verilog: 'Verilog',
    pycircuit: 'pyCircuit', text: '自然语言规格' } as Record<string, string>)[l] ?? l
}
function discLabel(l: string) {
  return ({ proven: '已证实', weak: '弱', limited: '受限', unknown: '未知', none: '无' } as Record<string, string>)[l] ?? l
}

function BenchmarkDetailView({ d, seen, setSeen, disc, setDisc }: {
  d: import('../../types').BenchmarkDetail
  seen: 'all' | 'unseen' | 'seen'; setSeen: (v: 'all' | 'unseen' | 'seen') => void
  disc: string; setDisc: (v: string) => void
}) {
  const b = d.benchmark
  const cases = useMemo(() => d.cases.filter((c) => {
    const isSeen = !!(c.exposure?.seen)
    if (seen === 'seen' && !isSeen) return false
    if (seen === 'unseen' && isSeen) return false
    if (disc !== 'all' && (c.scoring?.discrimination ?? 'unknown') !== disc) return false
    return true
  }), [d.cases, seen, disc])
  const desc = d.descriptor as Record<string, unknown> | null
  return (
    <section className="bmp-detail">
      <div className="bmp-detail-head">
        <h2><span className="mono">{b.name}</span></h2>
        <div className="cfg-meta">
          {b.root && <span className="mono">{b.root}</span>}
          {b.frames?.length ? <span>基架 {b.frames.join(' / ')}</span> : null}
        </div>
      </div>

      {!desc ? (
        <div className="bmp-warn">
          这份 benchmark 没有描述文件。它是什么形态、agent 看什么、怎么构建、怎么判，都没有记录。
          补一份 <code>benchmark.json</code>，用 <code>wf bench-check</code> 预览后再导入。
        </div>
      ) : (
        <>
          <div className="bmp-sent">
            <div><b>是什么</b>：{String(desc.summary || desc.title || '—')}</div>
            <div><b>形态</b>：{formLabel(String(desc.form || b.form))}——{formWhat(String(desc.form || b.form))}</div>
            <div><b>语言</b>：{langLabel(String(desc.language || b.language || '—'))}</div>
            {!!desc.oracle && typeof desc.oracle === 'object' && (
              <div><b>判据</b>：{String((desc.oracle as Record<string, unknown>).kind)}——{String((desc.oracle as Record<string, unknown>).spec)}</div>
            )}
            {!!desc.build && typeof desc.build === 'object' && (
              <div><b>构建</b>：<span className="mono">{String((desc.build as Record<string, unknown>).cmd)}</span></div>
            )}
            {!!desc.run && typeof desc.run === 'object' && (
              <div><b>运行</b>：<span className="mono">{String((desc.run as Record<string, unknown>).cmd_template)}</span></div>
            )}
          </div>

          <div className="bmp-cols">
            <div>
              <div className="block-k">agent 可见（{d.classification.counts.inputs ?? 0}）</div>
              <div className="bmp-files">
                {d.classification.inputs.slice(0, 80).map((x) => (
                  <div key={String(x.path)} className="mono small">{String(x.path)}</div>
                ))}
                {(d.classification.counts.inputs ?? 0) > 80 && <div className="muted small">…还有 {(d.classification.counts.inputs ?? 0) - 80} 个</div>}
              </div>
            </div>
            <div>
              <div className="block-k">判分材料（{d.classification.counts.hidden ?? 0}）</div>
              <div className="bmp-files">
                {d.classification.hidden.slice(0, 80).map((x) => (
                  <div key={String(x.path)} className="mono small warn">{String(x.path)}</div>
                ))}
                {(d.classification.counts.hidden ?? 0) > 80 && <div className="muted small">…还有 {(d.classification.counts.hidden ?? 0) - 80} 个</div>}
              </div>
            </div>
          </div>
          <div className="bmp-isolation">{d.isolation}</div>
        </>
      )}

      {d.cases.length > 0 && (
        <div className="bmp-cases">
          <div className="bmp-cases-head">
            <strong>案例（{d.cases.length}）</strong>
            <span className="muted small">已看过 {d.case_summary.seen}，题目有缺陷 {d.case_summary.defect}</span>
            <span className="bmp-filters">
              <select value={seen} onChange={(e) => setSeen(e.target.value as typeof seen)}>
                <option value="all">全部</option>
                <option value="unseen">没看过</option>
                <option value="seen">已看过</option>
              </select>
              <select value={disc} onChange={(e) => setDisc(e.target.value)}>
                <option value="all">区分度不限</option>
                <option value="proven">区分度已证实</option>
                <option value="weak">区分度弱</option>
                <option value="limited">区分度受限</option>
                <option value="unknown">区分度未知</option>
              </select>
            </span>
          </div>
          <div className="bmp-table">
            <div className="bmp-tr head">
              <span>案例</span><span>难度</span><span>判分</span><span>已看过</span><span>输入 / 判分材料</span>
            </div>
            {cases.slice(0, 300).map((c) => <CaseRow key={c.id} c={c} />)}
          </div>
          {cases.length > 300 && <div className="muted small">只显示前 300 个（共 {cases.length} 个）</div>}
          {cases.length === 0 && <div className="muted small">没有符合筛选条件的案例。</div>}
        </div>
      )}
    </section>
  )
}

function CaseRow({ c }: { c: BenchmarkCase }) {
  return (
    <div className="bmp-tr">
      <span>
        <span className="mono">{c.id}</span>
        {c.defect && <span className="bmp-defect" title={c.defect}>题目有缺陷</span>}
      </span>
      <span className="muted">{c.difficulty || '—'}</span>
      <span className={(c.scoring?.discrimination === 'proven' ? 'ok' : 'muted')}>
        {discLabel(c.scoring?.discrimination || 'unknown')}
      </span>
      <span className={c.exposure?.seen ? 'warn' : 'muted'}>
        {c.exposure?.seen ? `是（${(c.exposure.why || []).length} 处记录）` : '否'}
      </span>
      <span className="muted">{c.inputs?.length ?? 0} / {c.hidden?.length ?? 0}</span>
    </div>
  )
}

function formWhat(f: string) {
  return ({ workload: '跑在 CPU 模型上的程序，量周期与计数', rtl_issue: '仓库里有缺陷的 RTL 加一份 issue，修到与参考等价',
    spec_to_rtl: '一份规格，写出能过隐藏测试的 RTL', design_unit: '一个新设计或改造的微架构单元，以及它怎么接进仿真器' } as Record<string, string>)[f] ?? ''
}
