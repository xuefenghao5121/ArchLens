import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { FlowNode, GuideResponse as Guides, LayerPackageView } from '../../types'
import { ITER_STATUS_META, iterStatusLabel, iterationTitle, layerName, stateWordLabel } from '../../status'
import { useLang, type Lang } from '../../i18n'
import { COPY, fill, iterationLabel } from '../../i18n/dashboardFlow'
import { layerHref, useWork } from '../tasks/useWork'
import { useOperator } from '../tasks/useOperator'
import { actionError, useAction } from '../shared/useAction'
import { ActionNotice, EmptyState, PageErr, PageLoad, StateChip, StateLegend } from '../shared/ui'
import TaskForm, { ReasonForm } from '../tasks/TaskForm'
import TaskReceipts from '../tasks/TaskReceipts'
import WorkPicker from '../tasks/WorkPicker'
import './flow.css'

// 编排的是什么：先说清楚，再让人看图

type Form = 'iter_new' | 'iter_seal' | 'iter_abort' | 'task_seal' | null

function formText(which: Exclude<Form, null>, lang: Lang): { title: string; hint: string; verb: string; done: string; signerHint?: string } {
  const c = COPY[lang]
  return {
    title: c[`flow.form.${which}.title`],
    verb: c[`flow.form.${which}.verb`],
    hint: c[`flow.form.${which}.hint`],
    signerHint: which === 'iter_new' ? c['flow.form.iter_new.signerHint'] : undefined,
    done: c[`flow.form.${which}.done`],
  }
}

/** 流程里的一个框：这一层在本轮只有一个包时整个框可点；有多个包时在框内并列 */
function NodeBox({ node, question, pkgOf, reusedOf, iterationId, lang }: {
  node: FlowNode
  question: string
  pkgOf: (id: string) => LayerPackageView | undefined
  reusedOf: (id: string) => string | undefined
  iterationId: string
  lang: Lang
}) {
  const c = COPY[lang]
  const pkgs = node.own.concat(node.reused).map(pkgOf).filter((p): p is LayerPackageView => !!p)
  const single = node.own.length === 1 && node.reused.length === 0 ? pkgs[0] : undefined
  const firstGive = (p: LayerPackageView) => p.card.interface.gives[0]?.text ?? ''
  // 「还没有产出」只写一次：框里已经用它占位时，不再重复状态原因
  const whyOf = (p: LayerPackageView) => (firstGive(p) || p.card.state.why !== '还没有产出' ? p.card.state.why : '')

  return (
    <div
      className={'fnode' + (single ? ' one' : '') + (node.reused.length ? ' has-reuse' : '') + (!pkgs.length ? ' empty' : '')}
      data-state={node.state}
    >
      <div className="fnode-head">
        <span className="fnode-layer">
          {node.layer} {layerName(node.layer, lang)}
          {node.agent && <span className="fnode-agent" title={c['flow.agentTitle']}>{node.agent}</span>}
        </span>
        {pkgs.length ? <StateChip word={node.state} small /> : <span className="muted small">{c['flow.noPkgs']}</span>}
      </div>
      <div className="fnode-q">{question}</div>
      {single ? (
        <Link to={layerHref(single.package_id)} className="fnode-link" title={single.title}>
          <span className={'fnode-give' + (firstGive(single) ? '' : ' muted')}>
            {firstGive(single) || (single.state === '未开始' ? c['flow.noOutput'] : c['flow.viewGive'])}
          </span>
          {whyOf(single) && <span className="fnode-why">{whyOf(single)}</span>}
        </Link>
      ) : pkgs.length ? (
        <ul className="fnode-list">
          {pkgs.map((p) => (
            <li key={p.package_id}>
              <Link to={layerHref(p.package_id)} title={p.title}>
                <StateChip word={p.state} small />
                <span className="fnode-item">{firstGive(p) || p.title}</span>
                {reusedOf(p.package_id) && <span className="fnode-reuse">{fill(c['flow.reused'], { ref: iterationLabel(reusedOf(p.package_id) ?? '', lang) })}</span>}
              </Link>
              {whyOf(p) && <div className="fnode-why">{whyOf(p)}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <Link className="fnode-new" to={`/layer/new?iteration=${encodeURIComponent(iterationId)}&layer=${node.layer}`}>
          {c['flow.newPkg']}
        </Link>
      )}
    </div>
  )
}

function Chain({ nodes, questions, pkgOf, reusedOf, iterationId, lang }: {
  nodes: FlowNode[]
  questions: Record<string, string>
  pkgOf: (id: string) => LayerPackageView | undefined
  reusedOf: (id: string) => string | undefined
  iterationId: string
  lang: Lang
}) {
  // 一行最多放四个框；超过就分成两行，行与行之间用「↓」表示结论接着往下交
  const n = nodes.length
  const sizes = n <= 4 ? [n] : [Math.ceil(n / 2), n - Math.ceil(n / 2)]
  const rows: FlowNode[][] = []
  let at = 0
  for (const size of sizes) {
    rows.push(nodes.slice(at, at + size))
    at += size
  }
  return (
    <div className="fchain">
      {rows.map((row, ri) => (
        <div key={ri}>
          {ri > 0 && <div className="fbreak" aria-hidden>↓</div>}
          <div className="frow" style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}>
            {row.map((node, i) => (
              <div key={node.layer} className="fcell">
                {i > 0 && <span className="farrow" aria-hidden>→</span>}
                <NodeBox node={node} question={questions[node.layer] ?? ''} pkgOf={pkgOf} reusedOf={reusedOf} iterationId={iterationId} lang={lang} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** 每一层由谁做、用什么、怎样算做完。改定义文件后重跑投影器，这里跟着变。 */
function AgentTable({ nodes, guide, lang }: { nodes: FlowNode[]; guide: Guides | undefined; lang: Lang }) {
  const c = COPY[lang]
  if (!nodes.length) return null
  const layerOf = (L: string) => guide?.layers.find((x) => x.layer === L)
  return (
    <section className="block flow-agents">
      <div className="block-title">
        <strong>{c['flow.agentsTitle']}</strong>
        <span className="note">{c['flow.agentsNote']}</span>
      </div>
      <table className="agent-table">
        <thead>
          <tr><th>{c['flow.thLayer']}</th><th>{c['flow.thAgent']}</th><th>{c['flow.thSkills']}</th><th>{c['flow.thTools']}</th><th>{c['flow.thDone']}</th></tr>
        </thead>
        <tbody>
          {nodes.map((n) => {
            const g = layerOf(n.layer)
            const a = g?.agent
            const done = g ? [g.human ? c['flow.doneHuman'] : '', g.needs_test ? c['flow.doneTest'] : ''].filter(Boolean).join(' · ') : ''
            return (
              <tr key={n.layer}>
                <td className="mono">{n.layer} {layerName(n.layer, lang)}</td>
                <td>{a ? <><span className="agent-name">{a.name}</span><span className="muted small"> {a.host_name}</span></> : '—'}</td>
                <td>{a?.skills.length ? a.skills.map((x) => <span key={x.name} className="tag" title={x.what}>{x.name}</span>) : '—'}</td>
                <td>{a?.tools.length ? a.tools.map((x) => <span key={x.name} className="tag" title={x.what}>{x.name}</span>) : '—'}</td>
                <td className="small muted">{done || c['flow.doneNone']}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

export default function Flow() {
  const work = useWork()
  const { state: data, task, iteration, pkgOf, reusedOf } = work
  const [lang] = useLang()
  const c = COPY[lang]
  const [agent] = useOperator()
  const { run, busy } = useAction()
  const [showNewTask, setShowNewTask] = useState(false)
  const [form, setForm] = useState<Form>(null)
  const [more, setMore] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const { data: guide } = useQuery({ queryKey: ['guide'], queryFn: api.guide })
  const questions: Record<string, string> = {}
  for (const l of guide?.layers ?? []) questions[l.layer] = l.question

  if (work.isLoading) return <PageLoad />
  if (work.error) return <PageErr error={work.error} />
  if (!data) return null

  const open = (f: Form) => { setNotice(null); setForm(f) }

  // ReasonForm 的提交：成功返回 null（表单收起），失败返回一句话（表单留在原地）
  const submitForm = async (which: Exclude<Form, null>, reason: string, signer: string): Promise<string | null> => {
    if (!task) return null
    const who = agent.trim()
    const sign = signer || who
    let resp
    if (which === 'iter_new') {
      resp = await run({ action: 'iter_new', task: task.task_id, reason, create: true, as: signer || undefined, agent: who })
    } else if (which === 'iter_seal') {
      resp = await run({ action: 'iter_seal', iteration: iteration?.iteration_id, reason, as: sign, agent: who })
    } else if (which === 'iter_abort') {
      resp = await run({ action: 'iter_abort', iteration: iteration?.iteration_id, reason, as: sign, agent: who })
    } else {
      resp = await run({ action: 'task_seal', task: task.task_id, reason, as: sign, agent: who })
    }
    if (!resp.ok) return actionError(resp)
    if (which === 'iter_new') work.select({ task: task.task_id, iteration: String(resp.result?.iteration_id ?? '') })
    setForm(null)
    setMore(false)
    setNotice({ kind: 'ok', text: formText(which, lang).done })
    return null
  }

  const live = task?.status === 'draft' || task?.status === 'active'
  const roundLive = iteration?.status === 'draft' || iteration?.status === 'active'
  const pending = task?.receipts.filter((r) => r.pending) ?? []
  const nodes = iteration?.nodes ?? []
  const done = nodes.filter((n) => n.state === '核对通过').length
  const stuck = nodes.filter((n) => n.state !== '核对通过')

  return (
    <div className="flowp">
      <div className="page-head">
        <h1>{c['flow.title']}</h1>
        <div className="head-actions">
          <button className="tf-btn" onClick={() => setShowNewTask(true)}>{c['common.newTask']}</button>
        </div>
      </div>

      <WorkPicker work={work} right={<Link className="tf-link" to="/evidence">{c['flow.linkEvidence']}</Link>} />

      {!task && (
        <EmptyState title={c['common.noTasks.title']} sub={c['common.noTasks.sub']}>
          <button className="tf-btn primary" onClick={() => setShowNewTask(true)}>{c['common.newTask']}</button>
        </EmptyState>
      )}

      {task && (
        <>
          <p className="flow-legend">{c['flow.legend']}</p>

          <div className="block flow-goal">
            <div className="block-k">{c['flow.goalLabel']}</div>
            <div className="flow-goal-text">{task.goal.statement}</div>
            <div className="flow-meta">
              <span>{c['common.flowPrefix']}{task.template_label || task.flow_template}</span>
              <span>{c['common.benchPrefix']}{task.benchmarks.map((b) => b.name).join(c['common.listSep']) || '—'}</span>
            </div>
          </div>

          {/* 每一层由谁做、用什么：编排在这里被摊开给人看 */}
          <AgentTable nodes={nodes} guide={guide} lang={lang} />

          {/* 任务级的人的决定：章程没批、开某一轮没批……在这里处理 */}
          {(pending.length > 0 || task.status === 'draft') && (
            <div className="block flow-decisions">
              <div className="block-title">
                <strong>{c['flow.humanDecisions']}</strong>
                <span className="note">{c['flow.decisionsNote']}</span>
              </div>
              <TaskReceipts receipts={task.receipts} />
            </div>
          )}

          {notice && <ActionNotice kind={notice.kind}>{notice.text}</ActionNotice>}

          {!iteration && (
            <>
              <EmptyState
                title={c['flow.bmOnlyTitle']}
                sub={c['flow.bmOnlySub']}
              />
              {live && !form && (
                <div className="flow-foot">
                  <span />
                  <button className="tf-btn" onClick={() => open('task_seal')}>{c['flow.sealTask']}</button>
                </div>
              )}
            </>
          )}

          {iteration && (
            <>
              <div className="flow-round">
                <span className="flow-round-label">
                  {iterationLabel(iteration.label, lang)}{iterationTitle(iteration) ? ` · ${iterationTitle(iteration)}` : ''}
                  <span style={{ color: ITER_STATUS_META[iteration.status].color }}> · {iterStatusLabel(iteration.status, lang)}</span>
                </span>
                {iteration.seq > 1 && iteration.reason && (
                  <span className="muted small">{fill(c['flow.roundReason'], { reason: iteration.reason })}</span>
                )}
              </div>

              <Chain nodes={nodes} questions={questions} pkgOf={pkgOf} reusedOf={reusedOf} iterationId={iteration.iteration_id} lang={lang} />

              <div className="flow-foot">
                <div className="flow-progress" data-complete={iteration.complete}>
                  {iteration.complete
                    ? fill(c['flow.roundComplete'], { n: nodes.length })
                    : fill(c['flow.roundProgress'], { done, total: nodes.length })}
                </div>
                {live && !form && !roundLive && (
                  <div className="head-actions">
                    <button className="tf-btn primary" onClick={() => open('iter_new')}>{c['flow.nextRound']}</button>
                    <button className="tf-btn" onClick={() => open('task_seal')}>{c['flow.sealTask']}</button>
                  </div>
                )}
                {live && !form && roundLive && (iteration.complete ? (
                  <div className="head-actions">
                    <button className="tf-btn primary" onClick={() => open('iter_new')}>{c['flow.nextRound']}</button>
                    <button className="tf-btn" onClick={() => open('task_seal')}>{c['flow.sealTask']}</button>
                  </div>
                ) : more ? (
                  <div className="head-actions">
                    <button className="tf-btn" onClick={() => open('iter_seal')}>{c['flow.endRound']}</button>
                    <button className="tf-btn danger" onClick={() => open('iter_abort')}>{c['flow.abortRound']}</button>
                    <button className="tf-link muted" onClick={() => setMore(false)}>{c['flow.collapse']}</button>
                  </div>
                ) : (
                  <div className="head-actions">
                    <button className="tf-btn" onClick={() => open('task_seal')}>{c['flow.sealTask']}</button>
                    <button className="tf-link muted" onClick={() => setMore(true)}>{c['flow.endEarly']}</button>
                  </div>
                ))}
              </div>
              {stuck.length > 0 && (
                <div className="muted small flow-stuck">
                  {fill(c['flow.stuck'], {
                    list: stuck.map((n) => fill(c['flow.stuckItem'], { layer: n.layer, name: layerName(n.layer, lang), state: stateWordLabel(n.state, lang) })).join(c['common.listSep']),
                  })}
                </div>
              )}

              {form && (
                <ReasonForm
                  title={formText(form, lang).title}
                  hint={formText(form, lang).hint}
                  verb={formText(form, lang).verb}
                  signerHint={formText(form, lang).signerHint}
                  onSubmit={(v) => submitForm(form, v.reason, v.signer)}
                  onCancel={() => setForm(null)}
                />
              )}
              {busy && !form && <div className="muted small">{c['common.submitting']}</div>}
            </>
          )}
        </>
      )}

      <StateLegend />

      {showNewTask && (
        <TaskForm
          onClose={() => setShowNewTask(false)}
          onCreated={(taskId, iterationId) => {
            setShowNewTask(false)
            work.select({ task: taskId, iteration: iterationId })
          }}
        />
      )}
    </div>
  )
}
