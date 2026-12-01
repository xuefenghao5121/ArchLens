import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { ArchivedTask, BenchmarkInfo, LayerPackageView, TaskStatus, TaskView } from '../../types'
import { STATE_META, TASK_STATUS_META, iterStatusLabel, layerName, stateWordLabel, taskStatusLabel } from '../../status'
import { t as tr, useLang, type Lang } from '../../i18n'
import { COPY, fill, iterationLabel } from '../../i18n/dashboardFlow'
import { actionError, useAction } from '../shared/useAction'
import { ActionNotice, EmptyState, PageErr, PageLoad } from '../shared/ui'
import { flowHref, layerHref, useWork } from '../tasks/useWork'
import { useOperator } from '../tasks/useOperator'
import TaskForm from '../tasks/TaskForm'
import TaskReceipts from '../tasks/TaskReceipts'
import './dashboard.css'

function statusChip(task: TaskView, lang: Lang) {
  const m = TASK_STATUS_META[task.status]
  return <span className="state-chip" style={{ color: m.color, borderColor: m.color }}>{taskStatusLabel(task.status, lang)}</span>
}

/** 一轮的进展一句话：完成 / 结束 / 终止 / 卡在哪个框（以及那个框的状态） */
function roundText(it: TaskView['iterations'][number], lang: Lang): { text: string; color: string } {
  const c = COPY[lang]
  if (it.status === 'aborted') return { text: iterStatusLabel('aborted', lang), color: TASK_STATUS_META.aborted.color }
  if (it.complete) return { text: c['dash.roundAllPassed'], color: STATE_META['核对通过'].color }
  if (it.status === 'sealed') return { text: iterStatusLabel('sealed', lang), color: TASK_STATUS_META.sealed.color }
  const stuck = it.nodes.find((n) => n.layer === it.frontier)
  if (!stuck) return { text: iterStatusLabel('active', lang), color: TASK_STATUS_META.active.color }
  return {
    text: fill(c['dash.roundStuck'], { layer: stuck.layer, name: layerName(stuck.layer, lang), state: stateWordLabel(stuck.state, lang) }),
    color: STATE_META[stuck.state].color,
  }
}

function TaskCard({ task, onArchive, lang }: { task: TaskView; onArchive?: (t: TaskView) => void; lang: Lang }) {
  const c = COPY[lang]
  const pending = task.receipts.filter((r) => r.pending)
  return (
    <div className="tcard">
      <div className="tcard-head">
        <span className="tcard-title">{task.title}</span>
        {statusChip(task, lang)}
        <Link className="tf-link" to={flowHref(task.task_id, task.default_iteration)}>{c['dash.openFlow']}</Link>
        {onArchive && (
          <button className="tf-link muted" onClick={() => onArchive(task)}>{c['dash.archive']}</button>
        )}
      </div>
      <div className="tcard-goal">{task.goal.statement}</div>
      <div className="tcard-meta">
        <span>{c['common.flowPrefix']}{task.template_label || task.flow_template}</span>
        <span>{c['common.benchPrefix']}{task.benchmarks.map((b) => b.name).join(c['common.listSep']) || '—'}</span>
      </div>
      <div className="tcard-iters">
        {task.iterations.map((i) => {
          const r = roundText(i, lang)
          return (
            <Link key={i.iteration_id} className="ichip" to={flowHref(task.task_id, i.iteration_id)}
              style={{ color: r.color, borderColor: r.color }}>
              {iterationLabel(i.label, lang)} {r.text}
            </Link>
          )
        })}
        {task.iterations.length === 0 && <span className="muted small">{c['dash.noLayers']}</span>}
        {task.pending_decisions > 0 && (
          <span className="ichip" style={{ color: '#fbbf24', borderColor: '#fbbf24' }}>{fill(c['dash.pendingChip'], { n: task.pending_decisions })}</span>
        )}
      </div>
      {/* 任务级的人的决定：章程、开某一轮、封板。有待批事项时直接展开 */}
      {(pending.length > 0 || task.receipts.length > 0) && (
        pending.length > 0
          ? (
            <div>
              <div className="block-k">{c['dash.humanDecisions']}</div>
              <TaskReceipts receipts={task.receipts} />
            </div>
          )
          : (
            <details className="tcard-receipts">
              <summary>{fill(c['dash.receiptsSummary'], { n: task.receipts.length })}</summary>
              <TaskReceipts receipts={task.receipts} />
            </details>
          )
      )}
    </div>
  )
}

export default function Dashboard() {
  const work = useWork()
  const { state: data, tasks } = work
  const [lang] = useLang()
  const c = COPY[lang]
  const [showNewTask, setShowNewTask] = useState(false)
  const nav = useNavigate()
  const [agent] = useOperator()
  const { run, busy } = useAction()
  const [archiveFor, setArchiveFor] = useState<TaskView | null>(null)
  const [archiveReason, setArchiveReason] = useState('')
  const [deleteFor, setDeleteFor] = useState<ArchivedTask | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [modalError, setModalError] = useState('')
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const { data: archivedData } = useQuery({ queryKey: ['archived-tasks'], queryFn: api.archivedTasks })
  const { data: benchmarks = [] } = useQuery({ queryKey: ['benchmarks'], queryFn: api.benchmarks })
  const archived = archivedData?.tasks ?? []

  if (work.isLoading) return <PageLoad />
  if (work.error) return <PageErr error={work.error} />
  if (!data) return null

  const needAgent = () => {
    if (agent.trim()) return true
    setMsg({ kind: 'err', text: c['dash.needAgent'] })
    return false
  }

  const doArchive = async () => {
    if (!archiveFor || !needAgent()) return
    setMsg(null)
    setModalError('')
    const what = archiveFor
    const resp = await run({ action: 'task_archive', task: what.task_id, reason: archiveReason.trim(), agent: agent.trim() })
    if (!resp.ok) return setModalError(actionError(resp))
    setMsg({ kind: 'ok', text: fill(c['dash.archivedOk'], { id: what.task_id }) })
    setArchiveFor(null); setArchiveReason('')
  }

  const doRestore = async (t: ArchivedTask) => {
    if (!needAgent()) return
    setMsg(null)
    const resp = await run({ action: 'task_archive', task: t.task_id, restore: true, agent: agent.trim() })
    if (!resp.ok) return setMsg({ kind: 'err', text: actionError(resp) })
    setMsg({ kind: 'ok', text: fill(c['dash.restoredOk'], { id: t.task_id }) })
  }

  const doDelete = async () => {
    if (!deleteFor || !needAgent()) return
    setMsg(null)
    setModalError('')
    if (deleteConfirm.trim() !== deleteFor.task_id) {
      return setModalError(fill(c['dash.deleteMismatch'], { id: deleteFor.task_id }))
    }
    const resp = await run({ action: 'task_delete', task: deleteFor.task_id, confirm: deleteConfirm.trim(), agent: agent.trim() })
    if (!resp.ok) return setModalError(actionError(resp))
    setMsg({ kind: 'ok', text: fill(c['dash.deletedOk'], { id: deleteFor.task_id, n: String(resp.result?.packages ?? 0) }) })
    setDeleteFor(null); setDeleteConfirm('')
  }

  const live = tasks.filter((t) => t.status === 'draft' || t.status === 'active')
  const ended = tasks.filter((t) => t.status === 'sealed' || t.status === 'aborted')
  const pkgIndex = new Map<string, LayerPackageView>()
  for (const g of Object.values(data.layers)) for (const p of g.packages) pkgIndex.set(p.package_id, p)
  const pending = data.pending_decisions

  return (
    <div className="dash">
      <div className="page-head">
        <h1>{c['dash.title']}</h1>
        <div className="head-actions">
          <button className="tf-btn primary" onClick={() => setShowNewTask(true)}>{c['common.newTask']}</button>
        </div>
      </div>

      {msg && <ActionNotice kind={msg.kind}>{msg.text}</ActionNotice>}

      {/* 等你决定：从哪里进 */}
      <section className="block">
        <div className="block-title">
          <strong>{c['dash.waiting']}</strong>
          <span className="note">{pending.length ? fill(c['dash.pendingCount'], { n: pending.length }) : c['dash.nothingPending']}</span>
        </div>
        {pending.map((d) => {
          const pkg = pkgIndex.get(d.package_ids[0] ?? '')
          const task = tasks.find((t) => t.task_id === (d.task_id || pkg?.task_id))
          const where = pkg
            ? `${iterationLabel(pkg.card.iteration_label ?? '', lang)} ${pkg.card.layer} ${layerName(pkg.card.layer, lang)}`.trim()
            : task ? c['dash.taskCharter'] : ''
          return (
            <Link key={d.decision_id} className="pend"
              to={pkg ? layerHref(pkg.package_id) : flowHref(task?.task_id ?? null, null)}>
              <span className="pend-where">{task?.title ?? ''} · {where}</span>
              <span className="pend-text">{d.summary || d.headline}</span>
              <span className="pend-go">{c['dash.goHandle']}</span>
            </Link>
          )
        })}
      </section>

      <section>
        <div className="block-title" style={{ margin: '18px 0 10px' }}>
          <strong>Benchmark</strong>
          <span className="note">{c['dash.bmNote']}</span>
          <Link className="tf-link" style={{ marginLeft: 'auto' }} to="/benchmarks">{c['dash.viewAll']}</Link>
        </div>
        {benchmarks.length === 0
          ? <div className="muted small">{c['dash.noBenchmarks']}</div>
          : <div className="bm-sum">
            {benchmarks.map((b: BenchmarkInfo) => (
              <Link key={b.name} className="bm-sum-row" to="/benchmarks">
                <span className="mono">{b.name}</span>
                <span className={'bm-form ' + b.form}>{formLabel(b.form, lang)}</span>
                {b.language && <span className="muted small">{langLabel(b.language, lang)}</span>}
                {!!b.cases_count && <span className="muted small">{fill(c['dash.cases'], { n: b.cases_count })}</span>}
                {!!b.exposed_count && <span className="muted small">{fill(c['dash.seen'], { n: b.exposed_count })}</span>}
                {b.form === 'undeclared' && <span className="warn small">{c['dash.missingDescriptor']}</span>}
              </Link>
            ))}
          </div>}
      </section>

      <section>
        <div className="block-title" style={{ margin: '18px 0 10px' }}>
          <strong>{c['dash.tasks']}</strong>
          <span className="note">{fill(c['dash.liveCount'], { n: live.length })}</span>
        </div>
        {tasks.length === 0 && (
          <EmptyState title={c['common.noTasks.title']} sub={c['common.noTasks.sub']}>
            <button className="tf-btn primary" onClick={() => setShowNewTask(true)}>{c['common.newTask']}</button>
          </EmptyState>
        )}
        <div className="tlist">
          {live.map((t) => <TaskCard key={t.task_id} task={t} lang={lang}
            onArchive={(x) => { setArchiveFor(x); setArchiveReason(''); setModalError(''); setMsg(null) }} />)}
          {tasks.length > 0 && live.length === 0 && <div className="muted small">{c['dash.noLive']}</div>}
        </div>
        {ended.length > 0 && (
          <details className="ended">
            <summary>{fill(c['dash.ended'], { n: ended.length })}</summary>
            <div className="tlist">
              {ended.map((t) => <TaskCard key={t.task_id} task={t} lang={lang}
                onArchive={(x) => { setArchiveFor(x); setArchiveReason(''); setModalError(''); setMsg(null) }} />)}
            </div>
          </details>
        )}
      </section>

      {archived.length > 0 && (
        <section style={{ marginTop: 18 }}>
          <details className="ended">
            <summary>{fill(c['dash.archived'], { n: archived.length })}</summary>
            <div className="tlist">
              {archived.map((a) => (
                <div className="tcard" key={a.task_id}>
                  <div className="tcard-head">
                    <span className="tcard-title">{a.title}</span>
                    <span className="state-chip" style={{ color: 'var(--muted)', borderColor: 'var(--muted)' }}>{archivedStatus(a.status, lang)}</span>
                    <button className="tf-link" onClick={() => doRestore(a)}>{c['dash.restore']}</button>
                    <button className="tf-link" style={{ color: 'var(--danger)' }}
                      onClick={() => { setDeleteFor(a); setDeleteConfirm(''); setModalError(''); setMsg(null) }}>
                      {c['dash.delete']}
                    </button>
                  </div>
                  <div className="tcard-meta">
                    <span className="mono">{a.task_id}</span>
                    <span>{fill(c['dash.archivedAt'], { at: a.archived_at || '—' })}</span>
                    <span>{fill(c['dash.roundsPkgs'], { rounds: a.iteration_count, pkgs: a.package_count })}</span>
                    {a.archived_reason && <span>{fill(c['dash.reason'], { reason: a.archived_reason })}</span>}
                  </div>
                </div>
              ))}
            </div>
          </details>
        </section>
      )}

      <div className="dash-foot mono">
        {c['dash.storePrefix']}{data.store_isolated ? tr('badge.isolated', lang) : tr('badge.real', lang)} · {data.store_root} · {c['dash.hash']} {data.store_env_hash.slice(0, 16)}…
        {data.summary.hidden_packages > 0 ? ` · ${fill(c['dash.hiddenPkgs'], { n: data.summary.hidden_packages })}` : ''}
      </div>

      {showNewTask && (
        <TaskForm
          onClose={() => setShowNewTask(false)}
          onCreated={(taskId, iterationId) => {
            setShowNewTask(false)
            nav(flowHref(taskId, iterationId))
          }}
        />
      )}

      {archiveFor && (
        <div className="modal-mask" onClick={() => setArchiveFor(null)}>
          <div className="task-form" style={{ width: 540 }} onClick={(e) => e.stopPropagation()}>
            <div className="tf-head">
              <h2>{c['dash.archiveTitle']}</h2>
              <button className="tf-close" onClick={() => setArchiveFor(null)}>{c['common.close']}</button>
            </div>
            <p className="tf-sub">
              {c['dash.archiveBody']}
            </p>
            <div className="cfg-meta" style={{ marginBottom: 8 }}>
              <span className="mono">{archiveFor.task_id}</span>
              <span>{archiveFor.title}</span>
            </div>
            <label className="tf-row tf-block">
              <span>{c['dash.archiveReasonLabel']}</span>
              <textarea rows={2} value={archiveReason} placeholder={c['dash.archiveReasonPlaceholder']}
                onChange={(e) => setArchiveReason(e.target.value)} />
            </label>
            {modalError && <div className="form-error">{modalError}</div>}
            <div className="tf-foot">
              <button className="tf-btn primary" disabled={busy} onClick={doArchive}>{c['dash.confirmArchive']}</button>
              <button className="tf-btn" onClick={() => setArchiveFor(null)}>{c['common.cancel']}</button>
            </div>
          </div>
        </div>
      )}

      {deleteFor && (
        <div className="modal-mask" onClick={() => setDeleteFor(null)}>
          <div className="task-form" style={{ width: 580 }} onClick={(e) => e.stopPropagation()}>
            <div className="tf-head">
              <h2>{c['dash.deleteTitle']}</h2>
              <button className="tf-close" onClick={() => setDeleteFor(null)}>{c['common.close']}</button>
            </div>
            <p className="tf-sub">
              {c['dash.deleteBody']}
            </p>
            <div className="notice err">
              {c['dash.taskPrefix']}<span className="mono">{deleteFor.task_id}</span> · {fill(c['dash.deletePkgs'], { n: deleteFor.package_count })}
            </div>
            <label className="tf-row">
              <span>{c['dash.confirmTaskId']}</span>
              <input className="mono" value={deleteConfirm} placeholder={deleteFor.task_id}
                onChange={(e) => setDeleteConfirm(e.target.value)} />
            </label>
            <div className="form-hint">{c['dash.deleteHint']}</div>
            {modalError && <div className="form-error">{modalError}</div>}
            <div className="tf-foot">
              <button className="tf-btn danger" disabled={busy} onClick={doDelete}>{c['dash.deleteConfirm']}</button>
              <button className="tf-btn" onClick={() => setDeleteFor(null)}>{c['common.cancel']}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const formLabel = (f: string, lang: Lang) => COPY[lang][`form.${f}`] ?? f
const langLabel = (l: string, lang: Lang) => COPY[lang][`lang.${l}`] ?? l
const archivedStatus = (s: string, lang: Lang) =>
  (Object.prototype.hasOwnProperty.call(TASK_STATUS_META, s) ? taskStatusLabel(s as TaskStatus, lang) : s)
