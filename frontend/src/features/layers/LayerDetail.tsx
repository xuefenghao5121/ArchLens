import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { GateReport, GiveKind, JobEvent, JobInfo, LayerCard, Receipt, StateWord } from '../../types'
import { fmtTime, frameLabel, layerName, receiptAction, stateWordLabel, truthLabel } from '../../status'
import { GiveRow, artifactPurpose, comparisonFlag, comparisonText, giveKind, originText, pkgShort } from '../shared/Give'
import { actionError, useAction } from '../shared/useAction'
import { ActionNotice, PageErr, PageLoad, StateChip } from '../shared/ui'
import { flowHref, layerHref, useWork } from '../tasks/useWork'
import { useOperator } from '../tasks/useOperator'
import { COPY, fill } from '../../i18n/layerDetail'
import { t as tr, useLang, type Lang } from '../../i18n'
import { ArtifactViewer } from './ArtifactViewer'
import '../config/config.css'
import './layer.css'

const JOB_TERMINAL = new Set(['passed', 'needs_decision', 'gate_failed', 'error', 'stopped', 'max_turns'])

const jobStatusLabel = (status: string, lang: Lang): string =>
  COPY[lang][`jobstatus.${status}`] ?? status

const verdictLabel = (v: string | null | undefined, lang: Lang): string =>
  v ? (COPY[lang][`verdict.${v}`] ?? v) : '—'

const giveKindLabel = (k: GiveKind, lang: Lang): string => COPY[lang][`givekind.${k}`] ?? k

const listSep = (lang: Lang): string => COPY[lang]['list.sep']

function jobEventText(e: JobEvent, lang: Lang): string {
  const c = COPY[lang]
  const at = String(e.at ?? '').slice(11, 19)
  const v = (k: string) => String(e[k] ?? '')
  const f = (key: string, vars: Record<string, string | number> = {}) => fill(c[key], vars)
  switch (e.event) {
    case 'created': return `${at}  ${f('jobEvent.created', { pkg: v('package_id'), auto: e.auto ? c['bool.yes'] : c['bool.no'] })}`
    case 'dispatch': return `${at}  ${f('jobEvent.dispatch', { pkg: v('package_id'), layer: v('layer') })}`
    case 'plan': return `${at}  ${f('jobEvent.plan', { graph: v('graph'), checklist: JSON.stringify(e.checklist ?? []) })}`
    case 'turn': return `${at}  ${f('jobEvent.turn', { n: v('turn') })}`
    case 'budget_final': return `${at}  ${c['jobEvent.budgetFinal']}`
    case 'assistant': return `${at}  ${f('jobEvent.assistant', { text: v('text').slice(0, 300) })}`
    case 'thought': return `${at}  ${f('jobEvent.thought', { text: v('text').slice(0, 300) })}`
    case 'thought_error': return `${at}  ${f('jobEvent.thoughtError', { error: v('error').slice(0, 200) })}`
    case 'tool_call': return `${at}  ${f('jobEvent.toolCall', { name: v('name'), args: v('args').slice(0, 240) })}`
    case 'tool_result': return `${at}  ${f('jobEvent.toolResult', { name: v('name'), result: v('result').slice(0, 300) })}`
    case 'finish': return `${at}  ${f('jobEvent.finish', { summary: v('summary').slice(0, 300) })}`
    case 'final_text': return `${at}  ${f('jobEvent.finalText', { text: v('text').slice(0, 300) })}`
    case 'gate': return `${at}  ${f('jobEvent.gate', { verdict: v('verdict') })}`
    case 'chain_next': return `${at}  ${f('jobEvent.chainNext', { from: v('from_package'), to: v('to_package') })}`
    case 'chain_end': return `${at}  ${f('jobEvent.chainEnd', { reason: v('reason') })}`
    case 'stopped': return `${at}  ${c['jobEvent.stopped']}`
    case 'error': return `${at}  ${f('jobEvent.error', { error: v('error') })}`
    case 'done': return `${at}  ${f('jobEvent.done', { status: jobStatusLabel(v('status'), lang) })}`
    default: return `${at}  ${e.event}`
  }
}

type Panel = 'propose' | 'revise' | 'brief' | null
interface Notice { kind: 'ok' | 'err' | 'info'; title: string; report?: GateReport }

/** 核对的详细结论 → 一句人话。状态词与原因在页头，由卡片刷新后给出。 */
function verdictText(v: string, lang: Lang): { kind: 'ok' | 'err' | 'info'; title: string } {
  const c = COPY[lang]
  if (v === 'pass') return { kind: 'ok', title: c['verdictText.pass'] }
  if (v === 'needs_decision') return { kind: 'info', title: c['verdictText.needs'] }
  if (v === 'unresolved') return { kind: 'info', title: c['verdictText.unresolved'] }
  return { kind: 'err', title: c['verdictText.fail'] }
}

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

// ---- 作业日志的人读投影：一屏看“每步想了什么、做了什么、观察到什么” ----

const toolLabel = (name: string, lang: Lang): string => COPY[lang][`tool.${name}`] ?? name

const baseName = (p?: string) => (p ? p.split('/').pop() ?? p : '')

function parseObj(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>
  if (typeof raw !== 'string') return null
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? v as Record<string, unknown> : null
  } catch { return null }
}

function toolActionText(name: string, rawArgs: unknown, lang: Lang): string {
  const c = COPY[lang]
  const a = parseObj(rawArgs) ?? {}
  switch (name) {
    case 'case_inspect': return fill(c['toolAct.caseInspect'], { case: String(a.case ?? '') })
    case 'case_read': return fill(c['toolAct.caseRead'], { path: String(a.path ?? '') })
    case 'wf_register_artifact': return fill(c['toolAct.register'], { path: String(a.path ?? '') })
    case 'wf_payload_patch': {
      const patch = parseObj(a.patch) ?? {}
      return fill(c['toolAct.payload'], { keys: Object.keys(patch).join(' / ') || c['toolAct.payloadEmpty'] })
    }
    case 'wf_interface_patch': {
      const iface = parseObj(a.interface ?? a.patch) ?? {}
      const ids = Array.isArray(iface.gives)
        ? iface.gives.map((g) => (parseObj(g)?.id as string) ?? '').filter(Boolean).join(listSep(lang))
        : ''
      return ids ? fill(c['toolAct.interfaceIds'], { ids }) : c['toolAct.interface']
    }
    default: return toolLabel(name, lang)
  }
}

function toolObservationText(name: string, raw: unknown, lang: Lang): string {
  const c = COPY[lang]
  const r = parseObj(raw) ?? {}
  if (r.error) {
    const details = Array.isArray(r.details) ? fill(c['toolObs.details'], { details: r.details.join(c['list.semi']) }) : ''
    return fill(c['toolObs.failed'], { error: String(r.error) }) + details
  }
  if (r.verdict) {
    const blocks = Array.isArray(r.blocks) && r.blocks.length
      ? fill(c['toolObs.blocks'], { blocks: r.blocks.join(c['list.semi']) })
      : ''
    return fill(c['toolObs.gate'], { verdict: verdictLabel(String(r.verdict), lang) }) + blocks
  }
  if (r.artifact_id) return fill(c['toolObs.registered'], { id: String(r.artifact_id), file: baseName(String(r.relpath ?? '')) })
  if (name === 'wf_payload_patch' && r.ok) {
    const keys = Array.isArray(r.payload_keys) ? r.payload_keys.join(' / ') : ''
    return keys ? fill(c['toolObs.writtenKeys'], { keys }) : c['toolObs.written']
  }
  if (name === 'wf_interface_patch' && r.ok) return c['toolObs.ifaceWritten']
  if (name === 'wf_brief' && r.brief) return c['toolObs.brief']
  if (Array.isArray(r.cases)) return fill(c['toolObs.cases'], { n: r.cases.length })
  if (Array.isArray(r.files)) {
    return fill(c['toolObs.files'], {
      files: r.files.slice(0, 5).join(listSep(lang)) + (r.files.length > 5 ? '…' : ''),
    })
  }
  if (Array.isArray(r.benchmarks)) return fill(c['toolObs.benchmarks'], { n: r.benchmarks.length })
  if (typeof r.text === 'string') return fill(c['toolObs.readChars'], { n: r.text.length })
  if (r.ok) return c['toolObs.done']
  return String(raw ?? '').slice(0, 120)
}

interface JobAction { name: string; action: string; observation: string }
interface JobStep { turn: number; thoughts: string[]; actions: JobAction[]; notes: string[] }
interface JobTimelineData { plan: string; notes: string[]; steps: JobStep[] }

function buildJobTimeline(log: JobEvent[], lang: Lang): JobTimelineData {
  const c = COPY[lang]
  const steps: JobStep[] = []
  const notes: string[] = []
  let plan = ''
  let cur: JobStep = { turn: 0, thoughts: [], actions: [], notes: [] }
  const flush = () => {
    if (cur.turn || cur.thoughts.length || cur.actions.length || cur.notes.length) steps.push(cur)
  }
  const thought = (text: string) => {
    const t = text.trim()
    if (t && !cur.thoughts.includes(t)) cur.thoughts.push(t)
  }
  for (const e of log) {
    const v = (k: string) => String(e[k] ?? '')
    switch (e.event) {
      case 'plan': plan = v('graph'); break
      case 'experience_loaded':
        notes.push(fill(c['tl.experience'], {
          jobs: Array.isArray(e.jobs) ? e.jobs.join(listSep(lang)) : '',
        }))
        break
      case 'turn':
        flush()
        cur = { turn: Number(e.turn ?? 0), thoughts: [], actions: [], notes: [] }
        break
      case 'thought': thought(v('text')); break
      case 'assistant': thought(v('text')); break
      case 'tool_call':
        cur.actions.push({ name: v('name'), action: toolActionText(v('name'), e.args, lang), observation: '' })
        break
      case 'tool_result': {
        const a = [...cur.actions].reverse().find((x) => x.name === v('name') && !x.observation)
        if (a) a.observation = toolObservationText(v('name'), e.result, lang)
        break
      }
      case 'finish': cur.notes.push(c['tl.finish']); break
      case 'gate': cur.notes.push(fill(c['tl.gate'], { verdict: verdictLabel(v('verdict'), lang) })); break
      case 'error': cur.notes.push(fill(c['tl.error'], { error: v('error') })); break
      case 'budget_final': cur.notes.push(c['tl.budget']); break
      case 'chain_next': notes.push(fill(c['tl.chainNext'], { from: v('from_package'), to: v('to_package') })); break
      case 'chain_end': notes.push(fill(c['tl.chainEnd'], { reason: v('reason') })); break
      case 'stopped': notes.push(c['tl.stopped']); break
      case 'done': notes.push(fill(c['tl.done'], { status: jobStatusLabel(v('status'), lang) })); break
      default: break
    }
  }
  flush()
  return { plan, notes, steps }
}

function JobTimeline({ job, onJump }: { job: JobInfo; onJump: () => void }) {
  const [lang] = useLang()
  const c = COPY[lang]
  const t = buildJobTimeline(job.log ?? [], lang)
  const shown = t.steps.slice(-8)
  const [fullSummary, setFullSummary] = useState(false)
  const summary = job.summary ?? ''
  const summaryShown = fullSummary || summary.length <= 360 ? summary : `${summary.slice(0, 360)}…`
  return (
    <div className="job-result">
      <div className="job-result-head">
        <span>{c['job.title']}</span>
        <b>{jobStatusLabel(job.status, lang)}</b>
        <span className="muted small">
          {fill(c['job.turns'], { n: job.turns })} · {fill(c['job.steps'], { n: t.steps.length })}
          {job.gate_verdict ? fill(c['job.gate'], { verdict: verdictLabel(job.gate_verdict, lang) }) : ''}
        </span>
        <button className="tf-link" onClick={onJump}>{c['job.jump']}</button>
      </div>
      {summary && (
        <div className="job-summary">
          {summaryShown}
          {summary.length > 360 && (
            <button className="tf-link job-summary-more" onClick={() => setFullSummary((x) => !x)}>
              {fullSummary ? c['job.collapse'] : c['job.expand']}
            </button>
          )}
        </div>
      )}
      {t.plan && <div className="cfg-hint">{fill(c['job.graph'], { plan: t.plan })}</div>}
      <div className="job-timeline">
        {shown.length === 0 && <div className="muted small">{c['job.noSteps']}</div>}
        {shown.length < t.steps.length && (
          <div className="muted small">{fill(c['job.truncated'], { n: t.steps.length })}</div>
        )}
        {shown.map((s, i) => (
          <div className="job-step" key={`${s.turn}-${i}`}>
            <div className="job-step-head">{s.turn ? fill(c['job.step'], { n: s.turn }) : c['job.stepUnknown']}</div>
            {s.thoughts.map((x, j) => (
              <div className="job-thought" key={j}>{fill(c['job.thought'], { text: x })}</div>
            ))}
            {s.actions.map((a, j) => (
              <div className="job-action" key={j}>
                <span className="job-act">{fill(c['job.action'], { text: a.action })}</span>
                {a.observation && <span className="job-obs">{fill(c['job.observation'], { text: a.observation })}</span>}
              </div>
            ))}
            {s.notes.map((x, j) => <div className="job-note" key={j}>{x}</div>)}
          </div>
        ))}
      </div>
      {t.notes.length > 0 && <div className="job-notes">{t.notes.join(c['job.noteSep'])}</div>}
      <details className="job-raw">
        <summary>{c['job.raw']}</summary>
        <pre className="cfg-pre">
          {(job.log ?? []).filter((e) => e.event !== 'graph_node').slice(-40)
            .map((e) => jobEventText(e, lang)).join('\n') || c['job.noLog']}
        </pre>
      </details>
    </div>
  )
}


/** 人的决定窗口：待人决定的事项在这里批准或驳回；也可以直接记一个署名的决定 */
function DecisionWindow({ pkg, card, onNotice }: { pkg: string; card: LayerCard; onNotice: (n: Notice) => void }) {
  const [lang] = useLang()
  const c = COPY[lang]
  const [agent] = useOperator()
  const { run, busy } = useAction()
  const [deciding, setDeciding] = useState(false)
  const [summary, setSummary] = useState('')
  const [rationale, setRationale] = useState('')
  const [signer, setSigner] = useState('')
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [approving, setApproving] = useState<string | null>(null)
  const [approveNote, setApproveNote] = useState('')
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)

  const pending = card.receipts.filter((r) => r.pending)
  const signed = card.receipts.filter((r) => !r.pending)
  const hasValidSign = signed.some((r) => !r.stale)
  const shown = more ? signed : signed.slice(0, 4)

  const approve = async (r: Receipt) => {
    setError('')
    if (!agent.trim()) return setError(c['err.operatorApprove'])
    if (!approveNote.trim()) return setError(c['err.approveNote'])
    const resp = await run({ action: 'approve', dec: r.decision_id, as: agent.trim(), agent: agent.trim(), note: approveNote.trim() })
    if (!resp.ok) return setError(actionError(resp))
    setApproving(null)
    setApproveNote('')
    onNotice({ kind: 'ok', title: fill(c['dec.approved'], { who: agent.trim(), summary: r.summary, note: approveNote.trim() }) })
  }
  const reject = async (r: Receipt) => {
    setError('')
    if (!reason.trim()) return setError(c['err.rejectReason'])
    if (!agent.trim()) return setError(c['err.operatorReject'])
    const resp = await run({ action: 'reject', dec: r.decision_id, reason: reason.trim(), as: agent.trim(), agent: agent.trim() })
    if (!resp.ok) return setError(actionError(resp))
    setRejecting(null)
    setReason('')
    onNotice({ kind: 'ok', title: fill(c['dec.rejected'], { who: agent.trim(), summary: r.summary }) })
  }
  const decide = async () => {
    setError('')
    const who = signer.trim() || agent.trim()
    if (!summary.trim()) return setError(c['err.summary'])
    if (!who) return setError(c['err.signer'])
    if (who === 'pending-user') return setError(c['err.pendingUser'])
    const resp = await run({ action: 'decide', pkg, summary: summary.trim(), rationale: rationale.trim(), as: who, agent: agent.trim() || who })
    if (!resp.ok) return setError(actionError(resp))
    setDeciding(false)
    setSummary('')
    setRationale('')
    onNotice({ kind: 'ok', title: fill(c['dec.decided'], { who, summary: summary.trim() }) })
  }
  const recheck = async () => {
    setError('')
    if (!agent.trim()) return setError(c['err.operatorCheck'])
    const resp = await run({ action: 'validate', pkg, agent: agent.trim() })
    if (!resp.ok) return setError(actionError(resp))
    const result = (resp.result ?? {}) as { signoff_decision_id?: string }
    onNotice({
      kind: 'info',
      title: result.signoff_decision_id
        ? fill(c['dec.rechecked'], { id: result.signoff_decision_id })
        : c['dec.recheckedPlain'],
    })
  }

  return (
    <section className="block ld-dec" id="decisions">
      <div className="block-title">
        <strong>{c['top.decisions']}</strong>
        <span className="note">{c['dec.headerNote']}</span>
      </div>
      {card.receipts.length === 0 && (
        <div className="muted small">
          {c['dec.empty']}{card.guide.human ? c['dec.emptyHuman'] : c['dec.emptyNoHuman']}
        </div>
      )}
      <div className="receipts">
        {pending.map((r) => (
          <div key={r.decision_id} className={'receipt pending' + (r.stale ? ' stale' : '')}>
            {fill(c['dec.pending'], { summary: r.summary || tr('common.none', lang) })}
            {r.stale && <span className="receipt-flags">{c['dec.stale']}</span>}
            <span className="receipt-btns">
              {r.stale
                ? <button className="tf-btn mini primary" disabled={busy} onClick={recheck}>{c['dec.recheckNew']}</button>
                : <button className="tf-btn mini" disabled={busy}
                  onClick={() => { setApproving(r.decision_id); setApproveNote(''); setError('') }}>{c['action.approve']}</button>}
              <button className="tf-btn mini danger" disabled={busy}
                onClick={() => { setRejecting(r.decision_id); setReason(''); setError('') }}>{c['action.reject']}</button>
            </span>
            {approving === r.decision_id && (
              <div className="inline-form">
                <label>{c['dec.approveNoteLabel']}
                  <input value={approveNote}
                    placeholder={c['dec.approveNotePlaceholder']}
                    onChange={(e) => setApproveNote(e.target.value)} />
                </label>
                <div className="form-hint">{c['dec.approveHint']}</div>
                <div className="form-btns">
                  <button className="tf-btn mini primary" disabled={busy} onClick={() => approve(r)}>{c['dec.confirmApprove']}</button>
                  <button className="tf-btn mini" onClick={() => setApproving(null)}>{c['action.cancel']}</button>
                </div>
              </div>
            )}
            {rejecting === r.decision_id && (
              <div className="inline-form">
                <label>{c['dec.rejectReasonLabel']}
                  <input value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
                <div className="form-btns">
                  <button className="tf-btn mini danger" disabled={busy} onClick={() => reject(r)}>{c['dec.confirmReject']}</button>
                  <button className="tf-btn mini" onClick={() => setRejecting(null)}>{c['action.cancel']}</button>
                </div>
              </div>
            )}
          </div>
        ))}
        {shown.map((r) => (
          <div key={r.decision_id} className={'receipt signed' + (r.stale ? ' stale' : '')}>
            <span className="receipt-at">{fmtTime(r.at)}</span>
            <span className="receipt-by">{r.by}</span>
            {receiptAction(r, lang)}
            {r.outcome && (r.note
              ? <span className="receipt-note">
                  {fill(c['dec.noteLine'], { label: r.outcome === '驳回' ? c['dec.reasonWord'] : c['dec.noteWord'], note: r.note })}
                </span>
              : <span className="receipt-flags">{r.outcome === '驳回' ? c['dec.noReason'] : c['dec.noNote']}</span>)}
            {r.stale && (
              <>
                {/* 已经有更新的有效签字时，过期的回执只留痕，不再催重签 */}
                <span className="receipt-flags">{hasValidSign ? c['dec.changed'] : c['dec.changedResign']}</span>
                {!hasValidSign && (
                  <span className="receipt-btns">
                    <button className="tf-btn mini" disabled={busy} onClick={recheck}>{c['dec.recheck']}</button>
                  </span>
                )}
              </>
            )}
          </div>
        ))}
      </div>
      {/* 批准 / 驳回 / 记决定失败的原因：回执列表下面，离出错的那一行最近 */}
      {error && <div className="form-error" style={{ marginTop: 6 }}>{error}</div>}
      {signed.length > 4 && (
        <button className="tf-link muted" style={{ marginTop: 6 }} onClick={() => setMore((v) => !v)}>
          {more ? c['dec.hideOlder'] : fill(c['dec.showOlder'], { n: signed.length - 4 })}
        </button>
      )}

      {!deciding && (
        <div style={{ marginTop: 10 }}>
          <button className="tf-btn mini" onClick={() => { setSummary(''); setRationale(''); setError(''); setDeciding(true) }}>
            {c['dec.recordSigned']}
          </button>
        </div>
      )}
      {deciding && (
        <div className="inline-form">
          <label>{c['dec.summaryLabel']}
            <input value={summary} maxLength={80} placeholder={c['dec.summaryPlaceholder']} onChange={(e) => setSummary(e.target.value)} />
          </label>
          <label>{c['dec.rationaleLabel']}
            <textarea rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </label>
          <label>{c['dec.signLabel']}
            <input value={signer} placeholder={agent.trim() || c['dec.signPlaceholder']} onChange={(e) => setSigner(e.target.value)} />
          </label>
          <div className="form-hint">{c['dec.signHint']}</div>
          <div className="form-btns">
            <button className="tf-btn primary mini" disabled={busy} onClick={decide}>{c['dec.recordBtn']}</button>
            <button className="tf-btn mini" onClick={() => setDeciding(false)}>{c['action.cancel']}</button>
          </div>
        </div>
      )}
    </section>
  )
}

function Detail({ pkg }: { pkg: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['package', pkg], queryFn: () => api.package(pkg) })
  const { data: guide } = useQuery({ queryKey: ['guide'], queryFn: api.guide })
  const { state } = useWork()
  const [lang] = useLang()
  const ui = COPY[lang]
  const [agent] = useOperator()
  const { run, busy } = useAction()
  const nav = useNavigate()
  const [panel, setPanel] = useState<Panel>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [formError, setFormError] = useState('')
  // 提请决定
  const [summary, setSummary] = useState('')
  const [rationale, setRationale] = useState('')
  // 作废并重做：先预览影响范围，再确认
  const [reviseReason, setReviseReason] = useState('')
  const [preview, setPreview] = useState<string[] | null>(null)
  const [brief, setBrief] = useState('')
  // 平台内部运行：派给本层 agent，作业完成后平台自己核对
  const [autoDispatch, setAutoDispatch] = useState(true)
  const [jobId, setJobId] = useState('')
  const [runtimeMsg, setRuntimeMsg] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null)
  const [decisionsOpen, setDecisionsOpen] = useState(false)
  const [artifactOpen, setArtifactOpen] = useState('')
  const { data: runtime } = useQuery({ queryKey: ['runtime'], queryFn: api.runtime })
  const { data: jobsData } = useQuery({
    queryKey: ['jobs'], queryFn: api.jobs, refetchInterval: 5000,
  })
  const { data: job } = useQuery({
    queryKey: ['job', jobId],
    queryFn: () => api.job(jobId),
    enabled: !!jobId,
    refetchInterval: jobId ? 2000 : false,
  })

  useEffect(() => {
    setPanel(null); setNotice(null); setFormError(''); setPreview(null); setBrief('')
    setJobId(''); setRuntimeMsg(null); setArtifactOpen('')
  }, [pkg])

  // 离开页面再回来时，jobId 是组件局部状态；从后台作业列表里接回这一包最近的作业。
  useEffect(() => {
    if (jobId || !jobsData) return
    const j = jobsData.jobs.find((x) => x.package_id === pkg)
    if (j) setJobId(j.job_id)
  }, [jobsData, pkg, jobId])

  if (isLoading) return <PageLoad />
  if (error || !data) return <PageErr error={error ?? new Error(ui['err.layerData'])} />

  const c = data.card
  const g = c.guide
  const iface = c.interface
  const invalidated = c.state.lifecycle === 'invalidated' || c.state.lifecycle === 'superseded' || c.state.word === '已作废'
  const truth = guide?.truth ?? {
    observed: truthLabel('observed', lang),
    deduced: truthLabel('deduced', lang),
    assumed: truthLabel('assumed', lang),
  }
  const frames: Record<string, string> = {
    F0: frameLabel('F0', lang),
    F1: frameLabel('F1', lang),
    F2: frameLabel('F2', lang),
    F3: frameLabel('F3', lang),
  }
  const ev = new Map(c.evidence.map((e) => [e.id, e]))
  const taskTitle = state?.tasks.find((t) => t.task_id === c.task_id)?.title ?? ''
  const taskPkgs = new Map<string, { layer: string; state: StateWord }>()
  for (const grp of Object.values(state?.layers ?? {})) {
    for (const p of grp.packages) taskPkgs.set(p.package_id, { layer: p.card.layer, state: p.state })
  }
  const signoffDraft = () => {
    const q = String(c.interface.question || c.title || '').trim()
    const g = String(c.interface.gives?.[0]?.text || '').trim()
    return fill(ui['dec.signDraft'], { layer: `${c.layer} ${layerName(c.layer, lang)}`, text: g || q }).slice(0, 80)
  }
  const open = (p: Panel) => {
    setNotice(null); setFormError(''); setPreview(null)
    // 补记决定是「结果之后」的动作：打开时用本层已产出的接口卡预填一句话
    if (p === 'propose' && !summary.trim()) setSummary(signoffDraft())
    setPanel(p)
  }
  const needAgent = () => {
    if (agent.trim()) return true
    setFormError(ui['err.operatorWrite'])
    return false
  }

  const onDispatch = async () => {
    setRuntimeMsg(null)
    setNotice(null)
    if (!needAgent()) return
    if (!runtime?.config.configured) {
      return setRuntimeMsg({ kind: 'err', text: ui['rt.msgNotConfigured'] })
    }
    const who = c.guide.agent?.name ?? c.layer
    if (!window.confirm(fill(ui['rt.confirmDispatch'], { who }))) return
    const resp = await run({ action: 'dispatch', pkg, auto: autoDispatch, agent: agent.trim() })
    if (!resp.ok) return setRuntimeMsg({ kind: 'err', text: actionError(resp) })
    const j = resp.result as unknown as JobInfo
    setJobId(j.job_id)
    setRuntimeMsg({ kind: 'info', text: fill(ui['rt.dispatched'], { job: j.job_id }) })
  }

  const onStop = async () => {
    if (!jobId) return
    setRuntimeMsg(null)
    if (!agent.trim()) return setRuntimeMsg({ kind: 'err', text: ui['rt.operatorRequired'] })
    const resp = await run({ action: 'stop_job', job: jobId, agent: agent.trim() })
    if (!resp.ok) return setRuntimeMsg({ kind: 'err', text: actionError(resp) })
    setRuntimeMsg({ kind: 'info', text: ui['rt.stopRequested'] })
  }

  const onRedo = async () => {
    setFormError('')
    setNotice(null)
    if (!agent.trim()) return setFormError(ui['err.operatorRedo'])
    if (!window.confirm(ui['confirm.redo'])) return
    const resp = await run({ action: 'redo_layer', pkg, agent: agent.trim() })
    if (!resp.ok) return setFormError(actionError(resp))
    nav(layerHref(String(resp.result?.package_id ?? '')))
  }

  const onCheck = async () => {
    open(null)
    if (!needAgent()) return
    const resp = await run({ action: 'validate', pkg, agent: agent.trim() })
    if (!resp.ok) return setNotice({ kind: 'err', title: actionError(resp) })
    const v = String(resp.result?.verdict ?? '')
    const rep = resp.result?.report as Partial<GateReport> | undefined
    const base = verdictText(v, lang)
    let { kind, title } = base
    if (v === 'pass') {
      // 核对通过 ≠ 可以交给下游：还有事等人决定时要说清楚
      const fresh = await api.package(pkg).catch(() => null)
      const pend = fresh?.card.receipts.filter((r) => r.pending).length ?? 0
      if (pend) {
        kind = 'info'
        title = fill(ui['notice.checkPending'], { n: pend })
      }
    }
    setNotice({
      kind, title,
      report: rep ? { ...rep, blocks: rep.blocks ?? [], warns: rep.warns ?? [] } as GateReport : undefined,
    })
  }

  const onReport = async () => {
    if (!needAgent()) return
    const resp = await run({ action: 'layer_report', pkg, agent: agent.trim() })
    if (!resp.ok) return setNotice({ kind: 'err', title: actionError(resp) })
    const path = String(resp.result?.path ?? '')
    const contract = String(resp.result?.contract_path ?? '')
    setNotice({
      kind: 'ok',
      title: fill(ui['notice.report'], {
        layer: c.layer.slice(1),
        label: reportLabel,
        path: path ? fill(ui['notice.reportPath'], { path }) : '',
        contract: contract ? fill(ui['notice.reportContract'], { path: contract }) : '',
      }),
    })
  }

  const onPropose = async () => {
    setFormError('')
    if (!summary.trim()) return setFormError(ui['err.summary'])
    if (!needAgent()) return
    const text = summary.trim()
    const resp = await run({ action: 'propose', pkg, summary: text, rationale: rationale.trim(), agent: agent.trim() })
    if (!resp.ok) return setFormError(actionError(resp))
    setPanel(null); setSummary(''); setRationale('')
    setNotice({ kind: 'ok', title: fill(ui['notice.proposed'], { text }) })
  }

  const onPreview = async () => {
    setFormError('')
    if (!reviseReason.trim()) return setFormError(ui['err.reviseReason'])
    if (!needAgent()) return
    const resp = await run({ action: 'revise', pkg, reason: reviseReason.trim(), dry_run: true, agent: agent.trim() })
    if (!resp.ok) return setFormError(actionError(resp))
    setPreview(strList(resp.result?.affected))
  }
  const onRevise = async () => {
    if (preview === null) return
    if (!window.confirm(fill(ui['confirm.revise'], { n: preview.length }))) return
    const why = reviseReason.trim()
    const resp = await run({ action: 'revise', pkg, reason: why, agent: agent.trim() })
    if (!resp.ok) return setFormError(actionError(resp))
    const n = strList(resp.result?.affected).length
    setPanel(null); setReviseReason(''); setPreview(null)
    setNotice({ kind: 'ok', title: fill(ui['notice.revised'], { n, reason: why }) })
  }

  const onArchiveBrief = async () => {
    setNotice(null)
    if (!agent.trim()) { setFormError(ui['err.operatorArchive']); return }
    const resp = await run({ action: 'brief_out', pkg, by: agent.trim(), agent: agent.trim() })
    if (!resp.ok) { setFormError(actionError(resp)); return }
    setFormError('')
    setNotice({ kind: 'ok', title: fill(ui['notice.archived'], { sha: String(resp.result?.sha256 ?? '') }) })
  }

  const onBrief = async () => {
    if (panel === 'brief') { setPanel(null); return }
    open('brief')
    const resp = await api.action({ action: 'ask', pkg })
    if (resp.ok && typeof resp.result?.brief === 'string') setBrief(resp.result.brief)
    else setFormError(resp.ok ? ui['err.noBrief'] : actionError(resp))
  }

  const takes = iface.takes ?? []
  const upstream = takes.length
    ? takes.map((t) => ({
        id: t.from,
        layer: taskPkgs.get(t.from)?.layer ?? '',
        text: t.statement ?? '',
      }))
    : c.parents.map((id) => ({ id, layer: taskPkgs.get(id)?.layer ?? '', text: '' }))
  const lastRun = c.runs[c.runs.length - 1]
  const tests = c.evidence.filter((e) => e.kind === 'test')
  const arts = c.evidence.filter((e) => e.kind === 'artifact')
  const gives = iface.gives ?? []
  const giveGroups = (() => {
    const order = ['root_cause', 'measurement', 'exclusion', 'scope', 'decision', 'other'] as const
    const m = new Map<string, { key: typeof order[number]; items: typeof gives }>()
    for (const g of gives) {
      const k = giveKind(g)
      if (!m.has(k)) m.set(k, { key: k, items: [] })
      m.get(k)!.items.push(g)
    }
    return order.filter((k) => m.has(k)).map((k) => m.get(k)!)
  })()
  const REPORT_META: Record<string, { labelKey: string; file: string }> = {
    L2: { labelKey: 'report.L2', file: 'L2-attribution-report' },
    L3: { labelKey: 'report.L3', file: 'L3-solution-report' },
    L4: { labelKey: 'report.L4', file: 'L4-contract-report' },
    L5: { labelKey: 'report.L5', file: 'L5-rtl-report' },
    L6: { labelKey: 'report.L6', file: 'L6-integration-report' },
    L7: { labelKey: 'report.L7', file: 'L7-experiment-report' },
    L8: { labelKey: 'report.L8', file: 'L8-conclusion-report' },
  }
  const reportMeta = REPORT_META[c.layer]
  const reportLabel = reportMeta ? ui[reportMeta.labelKey] : ui['report.default']
  const reportFile = reportMeta?.file ?? ''
  const isContractLayer = c.layer === 'L4'
  const pendingCount = c.receipts.filter((r) => r.pending).length
  const applicableChecks = c.checks.filter((ch) => ch.ok !== null)
  const passedChecks = applicableChecks.filter((ch) => ch.ok).length
  const checkWord = c.checked_at
    ? (c.state.verdict === 'pass' ? ui['checks.wordPass'] : c.state.verdict === 'needs_decision' ? ui['checks.wordNeedsSign'] : ui['checks.wordFail'])
    : ui['checks.wordNone']
  const nextInputs = (iface.open ?? []).filter((q) => q.ask !== 'human')
  const humanInputs = (iface.open ?? []).filter((q) => q.ask === 'human')
  const citedIds = new Set<string>()
  for (const give of gives) for (const id of give.evidence ?? []) citedIds.add(id)
  const withEvidence = gives.filter((g) => (g.evidence ?? []).length > 0)
  const withoutEvidence = gives.filter((g) => (g.evidence ?? []).length === 0)
  const uncitedArts = arts.filter((a) => !citedIds.has(a.id))
  const raw = data.raw
  const isHumanDelivery = (a: typeof arts[number]) =>
    a.role === 'layer-report' || a.artifact_type === 'report' || /\.md$/i.test(a.path || '')
  const isMachineDelivery = (a: typeof arts[number]) =>
    a.role === 'layer-contract' || a.role === 'layer-delivery-machine'
    || (a.artifact_type === 'manifest' && /(contract_manifest|-delivery\.json)/i.test(a.path || ''))
  const humanArts = arts.filter(isHumanDelivery)
  const machineArts = arts.filter(isMachineDelivery)
  const evidenceArts = arts.filter((a) => !isHumanDelivery(a) && !isMachineDelivery(a))
  const artifactRows = (items: typeof arts) => items.map((e) => (
    <div className="artifact-row" key={e.id}>
      <button type="button" className="artifact-open" onClick={() => setArtifactOpen(e.id)}
        title={ui['art.openTitle']}>
        <span className="mono artifact-path">{e.path || e.id}</span>
        <span className="artifact-open-word">{ui['art.openWord']}</span>
      </button>
      <span className="muted small">
        {artifactPurpose(e.artifact_type, e.path)} · {e.artifact_type}
        {e.hash ? ` · ${e.hash.slice(0, 12)}` : ''}
        {e.for_test?.length
          ? fill(ui['ev.supportsTests'], { ids: e.for_test.join(listSep(lang)) })
          : e.cited === false ? ui['ev.uncited'] : ''}
      </span>
      {originText(e.origin, e.path) && (
        <span className={'artifact-origin' + (e.origin?.kind === 'own' ? '' : ' not-new')}>
          {fill(ui['art.origin'], { text: originText(e.origin, e.path) })}
        </span>
      )}
    </div>
  ))

  return (
    <div className="ld">
      <div className="ld-top">
        <Link className="back" to={flowHref(c.task_id, c.iteration_id)}>‹ {ui['back.flow']}</Link>
        <div className="head-actions">
          {invalidated ? (
            <>
              <span className="muted small">{ui['top.invalidatedNote']}</span>
              <button className="tf-btn primary" disabled={busy} onClick={onRedo}>{ui['top.redo']}</button>
            </>
          ) : (
            <>
              <button className="tf-btn primary" disabled={busy} onClick={onCheck}>{ui['top.check']}</button>
              <button className="tf-btn" disabled={busy || c.state.word === '未开始'}
                title={c.state.word === '未开始'
                  ? ui['top.proposeDisabled']
                  : ui['top.proposeTitle']}
                onClick={() => open(panel === 'propose' ? null : 'propose')}>{ui['top.propose']}</button>
              <button className="tf-btn" onClick={() => setDecisionsOpen(true)}>
                {ui['top.decisions']}{pendingCount > 0 ? fill(ui['top.count'], { n: pendingCount }) : ''}
              </button>
              <button className="tf-btn danger" disabled={busy} onClick={() => open(panel === 'revise' ? null : 'revise')}>{ui['top.revise']}</button>
              <button className="tf-btn" onClick={onBrief}>{panel === 'brief' ? ui['top.briefHide'] : ui['top.brief']}</button>
              <button className="tf-btn" disabled={busy} onClick={onArchiveBrief}>{ui['top.archive']}</button>
            </>
          )}
        </div>
      </div>

      <header className="ld-head">
        <div className="ld-title">
          <span className="ld-layer">{c.layer} {layerName(c.layer, lang)}</span>
          <StateChip word={c.state.word} />
          <h1>{c.title}</h1>
        </div>
        <div className="ld-why">{fill(ui['meta.stateWhy'], { word: stateWordLabel(c.state.word, lang), reason: c.state.why })}</div>
        {c.state.word === '核对通过' && c.state.scope && (
          <div className="ld-scope">
            {fill(ui['meta.scope'], {
              checked: c.state.scope.checked.join(listSep(lang)),
              unchecked: c.state.scope.unchecked.join(listSep(lang)),
            })}
          </div>
        )}
        <div className="ld-meta">
          {c.iteration_label && <span>{c.iteration_label}</span>}
          {taskTitle && <span>{fill(ui['meta.task'], { title: taskTitle })}</span>}
          {c.owner && <span>{fill(ui['meta.owner'], { name: c.owner })}</span>}
          {c.context.brief
            ? <span>{fill(ui['meta.brief'], { time: fmtTime(c.context.brief.at), by: c.context.brief.by })}</span>
            : <span>{ui['meta.briefNone']}</span>}
          {c.context.pulls.length > 0 && <span>{fill(ui['meta.pulls'], { n: c.context.pulls.length })}</span>}
          {lastRun && (
            <span>
              {fill(ui['meta.lastRun'], { agent: lastRun.agent })}
              {lastRun.model ? ` · ${lastRun.model}` : ''}
              {lastRun.duration_s != null ? ` · ${lastRun.duration_s}s` : ''}
            </span>
          )}
          <span className="mono">{c.package_id}</span>
        </div>
      </header>

      {invalidated && (
        <ActionNotice kind="err">
          <strong>{ui['inv.head']}</strong>
          <div>{c.state.why}</div>
          <div style={{ marginTop: 4 }}>{ui['inv.body']}</div>
        </ActionNotice>
      )}

      {!invalidated && (
        <details className="checks-compact">
          <summary>
            {fill(ui['checks.summary'], { word: checkWord, passed: passedChecks, total: applicableChecks.length })}
            <span className="muted">
              {fill(ui['checks.last'], { time: c.checked_at ? fmtTime(c.checked_at) : ui['checks.never'] })}
            </span>
          </summary>
          <div className="checks">
            {c.checks.map((ch) => (
              <div key={ch.id} className="check">
                <span className={'check-mark ' + (ch.ok === true ? 'ok' : ch.ok === false ? 'bad' : 'na')}>{ch.mark}</span>
                <span className="check-label">{ch.label}</span>
                <span>{ch.detail}</span>
              </div>
            ))}
          </div>
        </details>
      )}

      {formError && <ActionNotice kind="err">{formError}</ActionNotice>}
      {notice && (
        <ActionNotice kind={notice.kind}>
          <div>{notice.title}</div>
          {notice.report && (notice.report.blocks.length > 0 || notice.report.warns.length > 0) && (
            <details>
              <summary>{ui['checks.details']}</summary>
              {notice.report.blocks.length > 0 && <ul>{notice.report.blocks.map((b) => <li key={b} className="why">{b}</li>)}</ul>}
              {notice.report.warns.length > 0 && <ul>{notice.report.warns.map((w) => <li key={w} className="soft">{w}</li>)}</ul>}
            </details>
          )}
        </ActionNotice>
      )}

      <div className="runtime-bar">
        <strong>{ui['rt.title']}</strong>
        {invalidated ? (
          <span className="muted small">{ui['rt.invalidated']}</span>
        ) : !runtime?.config.configured ? (
          <span className="muted small">
            {ui['rt.notConfiguredPre']}<Link to="/agents">{ui['rt.agentsLink']}</Link>{ui['rt.notConfiguredPost']}
          </span>
        ) : (
          <>
            <span className="muted small">{ui['rt.model']}<span className="mono">{runtime.config.model}</span></span>
            <span className="muted small">{ui['rt.engine']}{runtime.config.engine === 'langgraph' ? ui['rt.engineLanggraph'] : 'v1'}</span>
            <label className="cfg-inline">
              <input type="checkbox" checked={autoDispatch} onChange={(e) => setAutoDispatch(e.target.checked)} />
              {ui['rt.auto']}
            </label>
            <button className="tf-btn primary mini" disabled={busy || (!!job && !JOB_TERMINAL.has(job.status))} onClick={onDispatch}
              title={ui['rt.dispatchTitle']}>
              {ui['rt.dispatch']}
            </button>
            {job && !JOB_TERMINAL.has(job.status) && (
              <button className="tf-btn danger mini" disabled={busy} onClick={onStop}>{ui['rt.stop']}</button>
            )}
            {runtime.active_job && runtime.active_job.package_id !== pkg && (
              <span className="muted small">{fill(ui['rt.otherJob'], { id: runtime.active_job.job_id })}</span>
            )}
          </>
        )}
      </div>
      {!invalidated && c.state.word === '未开始' && (
        <div className="cfg-hint" style={{ margin: '-4px 0 10px' }}>
          {ui['rt.notStartedHint']}
        </div>
      )}
      {runtimeMsg && <ActionNotice kind={runtimeMsg.kind}>{runtimeMsg.text}</ActionNotice>}
      {job && !invalidated && (
        <div className="runtime-job">
          <div className="cfg-meta">
            <span>{ui['jobcfg.status']} <b>{jobStatusLabel(job.status, lang)}</b></span>
            {job.node && <span>{fill(ui['jobcfg.node'], { node: job.node })}</span>}
            {job.engine === 'langgraph' && <span>langgraph</span>}
            <span>{fill(ui['job.turns'], { n: job.turns })}</span>
            {job.gate_verdict && <span>{fill(ui['jobcfg.gate'], { verdict: verdictLabel(job.gate_verdict, lang) })}</span>}
            {job.signoff_decision_id && <span>{ui['jobcfg.pendingSign']} <span className="mono">{job.signoff_decision_id}</span></span>}
            {job.duration_s != null && <span>{job.duration_s}s</span>}
            <span className="mono">{job.job_id}</span>
          </div>
          <div className="cfg-hint">
            {ui['jobcfg.hint']}
          </div>
          <JobTimeline
            job={job}
            onJump={() => document.getElementById('ld-delivery')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />
          {job.error && <div className="form-error">{job.error}</div>}
        </div>
      )}

      {panel === 'propose' && (
        <div className="inline-form">
          <strong className="small">{ui['panel.proposeTitle']}</strong>
          <div className="form-hint">
            {ui['panel.proposeHint']}
          </div>
          <label>{ui['dec.summaryLabel']}
            <input value={summary} maxLength={80} placeholder={ui['dec.summaryPlaceholder']} onChange={(e) => setSummary(e.target.value)} />
          </label>
          <label>{ui['dec.rationaleLabel']}
            <textarea rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </label>
          <div className="form-btns">
            <button className="tf-btn primary mini" disabled={busy} onClick={onPropose}>{ui['panel.recordBtn']}</button>
            <button className="tf-btn mini" onClick={() => setPanel(null)}>{ui['action.cancel']}</button>
          </div>
        </div>
      )}

      {panel === 'revise' && (
        <div className="inline-form">
          <strong className="small">{ui['top.revise']}</strong>
          <div className="form-hint">{ui['panel.reviseHint']}</div>
          <label>{ui['panel.reviseReasonLabel']}
            <textarea rows={2} value={reviseReason} onChange={(e) => { setReviseReason(e.target.value); setPreview(null) }} />
          </label>
          <div className="form-btns">
            <button className="tf-btn mini" disabled={busy} onClick={onPreview}>{ui['panel.previewAction']}</button>
            <button className="tf-btn danger mini" disabled={busy || preview === null} onClick={onRevise}>
              {fill(ui['panel.confirmRevise'], { count: preview ? fill(ui['panel.reviseCount'], { n: preview.length }) : '' })}
            </button>
            <button className="tf-btn mini" onClick={() => setPanel(null)}>{ui['action.cancel']}</button>
          </div>
          {preview !== null && (
            <div className="form-hint">
              {fill(ui['panel.previewList'], { n: preview.length })}
              <div className="mono small" style={{ maxHeight: 160, overflow: 'auto' }}>{preview.join('\n')}</div>
            </div>
          )}
        </div>
      )}

      {panel === 'brief' && (
        <div className="inline-form">
          <strong className="small">{ui['panel.briefTitle']}</strong>
          <div className="form-hint">
            {ui['panel.briefHint']}
          </div>
          {brief
            ? (
              <>
                <pre className="brief">{brief}</pre>
                <div className="form-btns">
                  <button className="tf-btn mini" onClick={() => navigator.clipboard?.writeText(brief)}>{ui['action.copy']}</button>
                </div>
              </>
            )
            : <div className="form-hint">{ui['panel.briefGenerating']}</div>}
        </div>
      )}

      <div className={'ld-grid' + (invalidated ? ' invalidated' : '')}>
        {/* 目标：只留目标原话与本层问题；角色/skills/tools 在 Agent 管理里 */}
        <section className="block ld-goal">
          <div className="block-title"><strong>{ui['goal.title']}</strong><span className="note">{ui['goal.note']}</span></div>
          <div className="goal-text">{c.goal || ui['goal.empty']}</div>
          <div className="block-k">{ui['goal.question']}</div>
          <div className="qa">{iface.question || g.question}</div>
          <div className="cfg-hint" style={{ marginTop: 12 }}>
            {ui['goal.agentHintPre']}<Link to="/agents">{ui['goal.agentHintLink']}</Link>{ui['goal.agentHintPost']}
          </div>
        </section>

        {/* 交付 */}
        {/* 交付/证据：作废后不再呈现，只在原始记录里留档 */}
        {!invalidated && (
          <>
        <section className="block ld-out" id="ld-delivery">
          <div className="block-title">
            <strong>{ui['dl.title']}</strong>
            <span className="note">{ui['dl.note']}</span>
            {iface.derived && <span className="note">{ui['dl.derivedNote']}</span>}
            {reportMeta && (
              <button className="tf-btn mini" disabled={busy} onClick={onReport} style={{ marginLeft: 'auto' }}>
                {arts.some((a) => a.artifact_type === 'report' && a.path?.includes(reportFile))
                  ? fill(ui['dl.regenerate'], { label: reportLabel })
                  : fill(ui['dl.generate'], { label: reportLabel })}
              </button>
            )}
          </div>

          <div className="block-k">{ui['dl.layerDeliverables']}</div>
          <div className="qa">{g.produces || ui['dl.undefined']}</div>
          <div className="cfg-meta">{fill(ui['dl.items'], { items: g.deliverables.join(' / ') || '—' })}</div>

          <div className="block-k">{ui['dl.human']}</div>
          <div className="artifact-note">{ui['dl.humanNote']}</div>
          {humanArts.length ? artifactRows(humanArts) : <div className="muted small">{ui['dl.humanEmpty']}</div>}

          <div className="block-k">{ui['dl.machine']}</div>
          {machineArts.length ? (
            <details className="machine-delivery">
              <summary>{fill(ui['dl.machineSummary'], { n: machineArts.length })}</summary>
              {artifactRows(machineArts)}
            </details>
          ) : <div className="muted small">{ui['dl.machineEmpty']}</div>}

          <div className="block-k">{ui['dl.evidenceFiles']}</div>
          {evidenceArts.length ? artifactRows(evidenceArts) : <div className="muted small">{ui['dl.evidenceEmpty']}</div>}

          <div className="block-k">
            {ui['dl.gives']}
            <span className="note">{ui['dl.givesNote']}</span>
          </div>
          {gives.length ? (
            <>
              <div className="conclusion-summary">
                <strong>{fill(ui['dl.giveCount'], { n: gives.length })}</strong>
                {giveGroups.map((group) => (
                  <span key={group.key}>{giveKindLabel(group.key, lang)} {group.items.length}</span>
                ))}
              </div>
              {giveGroups.map((group, gi) => (
                <details className="give-group" key={group.key}
                  open={group.key === 'root_cause' || gi === 0}>
                  <summary>
                    <span className="give-group-kind">{giveKindLabel(group.key, lang)}</span>
                    <span className="muted">{fill(ui['dl.groupCount'], { n: group.items.length })}</span>
                    <span className="give-group-ids">{group.items.map((x) => x.id).join(' / ')}</span>
                  </summary>
                  {group.items.map((x) => (
                    <GiveRow key={x.id + x.text} idx={gives.indexOf(x)} g={x} ev={ev}
                      truth={truth} frames={frames} onOpenArtifact={setArtifactOpen} />
                  ))}
                </details>
              ))}
            </>
          ) : <div className="muted">{ui['dl.noGives']}</div>}

          {upstream.length > 0 && (
            <>
              <div className="block-k">
                {ui['dl.upstream']}
                <span className="note">{c.parents_derived ? ui['dl.upstreamDerived'] : ui['dl.upstreamNote']}</span>
              </div>
              {upstream.map((u) => (
                <div key={u.id} className="take">
                  <Link to={layerHref(u.id)}>{u.layer ? `${u.layer} ${layerName(u.layer, lang)}` : u.id}</Link>
                  {u.text ? fill(ui['dl.statement'], { text: u.text }) : <span className="muted">{ui['dl.upstreamNoStatement']}</span>}
                  {taskPkgs.has(u.id) && <StateChip word={taskPkgs.get(u.id)!.state} small />}
                </div>
              ))}
            </>
          )}

          {nextInputs.length > 0 && (
            <>
              <div className="block-k">{ui['dl.nextInputs']} <span className="note">{ui['dl.nextInputsNote']}</span></div>
              {nextInputs.map((q, i) => <div key={i} className="qa">· {q.question}</div>)}
            </>
          )}

          {humanInputs.length > 0 && (
            <>
              <div className="block-k">{ui['dl.humanInputs']} <span className="note">{ui['dl.humanInputsNote']}</span></div>
              {humanInputs.map((q, i) => <div key={i} className="qa">· {q.question}</div>)}
            </>
          )}

          {(iface.limits ?? []).length > 0 && (
            <>
              <div className="block-k">{ui['dl.limits']}</div>
              {iface.limits!.map((l, i) => <div key={i} className="qa">· {l}</div>)}
            </>
          )}
        </section>

        {/* 证据：只回答一件事——每条结论有没有登记在册的依据 */}
        <section className="block ld-ev">
          <div className="block-title">
            <strong>{ui['ev.title']}</strong>
            <span className="note">{isContractLayer ? ui['ev.noteContract'] : ui['ev.note']}</span>
          </div>
          <div className="ev-why">
            {isContractLayer ? ui['ev.whyContract'] : ui['ev.why']}
          </div>
          {gives.length === 0 && <div className="muted small">{ui['ev.empty']}</div>}
          {gives.length > 0 && (
            <div className="ev-summary">
              {isContractLayer
                ? fill(ui['ev.summaryContract'], {
                    withEv: withEvidence.length,
                    total: gives.length,
                    takes: takes.length,
                    artifacts: machineArts.length,
                  })
                : fill(ui['ev.summary'], { withEv: withEvidence.length, total: gives.length })}
            </div>
          )}
          {isContractLayer && takes.length > 0 && (
            <div className="ev-takes">
              <div className="block-k" style={{ marginTop: 6 }}>{ui['ev.contractBasis']}</div>
              {takes.map((take, i) => (
                <div key={`${take.from}-${i}`} className="ev-line">
                  <Link to={layerHref(take.from)}>{take.from}</Link>{fill(ui['dl.statement'], { text: take.statement })}
                </div>
              ))}
            </div>
          )}
          {withoutEvidence.length > 0 && !isContractLayer && (
            <div className="ev-missing">
              {fill(ui['ev.missing'], { ids: withoutEvidence.map((x) => x.id).join(listSep(lang)) })}
            </div>
          )}
          {isContractLayer && withoutEvidence.length > 0 && (
            <div className="muted small">{ui['ev.contractNoArt']}</div>
          )}
          {c.criteria.length > 0
            && (c.layer === 'L7' || c.layer === 'L8' || c.criteria.some((r) => r.tests.length > 0 || r.waived)) && (
            <div className="ev-criteria">
              <div className="block-k">{ui['ev.criteria']}</div>
              <div className="ev-why">
                {ui['ev.criteriaWhy']}
              </div>
              {c.criteria.map((r) => (
                <div className="ev-crit" key={r.from_pkg + r.id}>
                  <div className="ev-crit-head">
                    <Link to={layerHref(r.from_pkg)}>{r.from_layer}</Link>
                    <span className="mono">{r.id}</span>
                  </div>
                  <div className="ev-crit-text">{r.text}</div>
                  <div className="ev-crit-tests">
                    {r.waived
                      ? <span className="muted">{fill(ui['ev.waived'], { reason: r.waived })}</span>
                      : r.tests.length > 0
                        ? fill(ui['ev.sameIdTests'], {
                            tests: r.tests
                              .map((x) => fill(ui['ev.testEntry'], { title: x.title, verdict: verdictLabel(x.verdict, lang) }))
                              .join(listSep(lang)),
                          })
                        : <span className="ev-missing">{ui['ev.sameIdNone']}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
          {gives.map((give, i) => {
            if ((give.evidence ?? []).length === 0) return null
            return (
            <div className="ev-give" key={give.id}>
              <div className="ev-give-head">
                {fill(ui['ev.conclusion'], { n: i + 1 })} <span className="mono">{give.id}</span>
                <span className="muted small">{giveKindLabel(giveKind(give), lang)}</span>
              </div>
              {(give.evidence ?? []).map((id) => {
                const e = ev.get(id)
                if (!e) return <div className="ev-missing" key={id}>{fill(ui['ev.notRegistered'], { id })}</div>
                if (e.kind === 'test') {
                  return (
                    <div className="ev-line" key={id}>
                      {e.package_ref ? fill(ui['ev.from'], { pkg: pkgShort(e.package_ref) }) : ''}
                      {fill(ui['ev.testLine'], {
                        title: e.title,
                        verdict: verdictLabel(e.verdict, lang),
                        strength: e.strength ?? '—',
                      })}{comparisonFlag(e)}
                      {e.for_statement && e.for_statement.length > 0
                        ? fill(ui['ev.supports'], { ids: e.for_statement.join(listSep(lang)) })
                        : ''}
                    </div>
                  )
                }
                return (
                  <div className="ev-line ev-line-art" key={id}>
                    <span className="ev-arrow">{ui['ev.basis']}</span>
                    <button type="button" className="ev-art-open" onClick={() => setArtifactOpen(id)}
                      title={ui['ev.openArtifactTitle']}>
                      {fill(ui['ev.artifact'], { name: '' })}<span className="mono">{baseName(e.path) || e.id}</span>
                    </button>
                    <span className="muted">
                      {artifactPurpose(e.artifact_type, e.path)} · {e.path || e.id}
                      {e.hash ? ` · ${e.hash.slice(0, 12)}` : ''}
                    </span>
                    {e.origin?.kind && e.origin.kind !== 'own' && (
                      <span className="ev-origin">{originText(e.origin, e.path)}</span>
                    )}
                    {e.for_test?.length
                      ? <span className="muted">{fill(ui['ev.supportsTests'], { ids: e.for_test.join(listSep(lang)) })}</span>
                      : e.cited === false ? <span className="ev-missing">{ui['ev.uncited']}</span> : null}
                  </div>
                )
              })}
            </div>
            )
          })}
          {tests.length > 0 && (
            <div className="ev-tests">
              <div className="block-k">{ui['ev.testCompareTitle']}</div>
              {tests.map((e) => (
                <div className="ev-line ev-line-test" key={e.id}>
                  <div>
                    {e.package_ref ? fill(ui['ev.from'], { pkg: pkgShort(e.package_ref) }) : ''}
                    {fill(ui['ev.testLine'], {
                      title: e.title,
                      verdict: verdictLabel(e.verdict, lang),
                      strength: e.strength ?? '—',
                    })}
                    {e.for_statement && e.for_statement.length > 0
                      ? fill(ui['ev.supports'], { ids: e.for_statement.join(listSep(lang)) })
                      : ui['ev.notCited']}
                  </div>
                  <div className="ev-compare">{comparisonText(e)}</div>
                </div>
              ))}
            </div>
          )}
          {uncitedArts.length > 0 && (
            <details className="ev-more">
              <summary>{fill(ui['ev.uncitedArts'], { n: uncitedArts.length })}</summary>
              {uncitedArts.map((e) => (
                <div className="ev-line" key={e.id}>
                  {fill(ui['ev.artifact'], { name: '' })}<span className="mono">{e.path || e.id}</span>
                  {e.hash ? ` · ${e.hash.slice(0, 12)}` : ''}
                </div>
              ))}
            </details>
          )}
          {c.reproduce_command && (
            <>
              <div className="block-k">{ui['ev.reproduce']}</div>
              <div className="ev-cmd">{c.reproduce_command}</div>
            </>
          )}
        </section>
          </>
        )}
      </div>

      {/* 原始记录：默认折叠 */}
      <details className="raw">
        <summary>{ui['raw.summary']}</summary>
        <div className="raw-cols">
          <div>
            <h4>payload</h4>
            <pre>{JSON.stringify(raw.payload, null, 2)}</pre>
          </div>
          <div>
            <h4>{ui['raw.interface']}</h4>
            <pre>{raw.interface ? JSON.stringify(raw.interface, null, 2) : ui['raw.noInterface']}</pre>
          </div>
          <div>
            <h4>{ui['raw.artifacts']}</h4>
            <pre>{JSON.stringify({ artifacts: raw.artifacts, decision_refs: raw.decision_refs, provenance: raw.provenance }, null, 2)}</pre>
          </div>
          <div>
            <h4>{ui['raw.gate']}</h4>
            <pre>{c.gate_report || ui['raw.neverChecked']}{'\n\n'}{fill(ui['raw.verdict'], { verdict: c.state.verdict })}{'\n'}{fill(ui['raw.lifecycle'], { lifecycle: c.state.lifecycle })}</pre>
          </div>
        </div>
      </details>

      {decisionsOpen && !invalidated && (
        <div className="modal-mask" onClick={() => setDecisionsOpen(false)}>
          <div className="cfg-viewer decision-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tf-head">
              <h2>{ui['top.decisions']}</h2>
              <button className="tf-close" onClick={() => setDecisionsOpen(false)}>{ui['action.close']}</button>
            </div>
            <DecisionWindow pkg={pkg} card={c} onNotice={setNotice} />
          </div>
        </div>
      )}

      {artifactOpen && (
        <ArtifactViewer
          pkg={pkg}
          artifactId={artifactOpen}
          onClose={() => setArtifactOpen('')}
          onSaved={(msg) => setNotice({ kind: 'ok', title: msg })}
        />
      )}
    </div>
  )
}

/** 流程里还没开始的框：先看这一层的说明，点一下生成本层的层包 */
function NewLayer() {
  const [params] = useSearchParams()
  const iterationId = params.get('iteration') ?? ''
  const layer = params.get('layer') ?? ''
  const work = useWork()
  const [lang] = useLang()
  const c = COPY[lang]
  const [agent] = useOperator()
  const { run, busy } = useAction()
  const nav = useNavigate()
  const { data: guide } = useQuery({ queryKey: ['guide'], queryFn: api.guide })
  const [error, setError] = useState('')

  const task = work.state?.tasks.find((t) => t.iterations.some((i) => i.iteration_id === iterationId))
  const it = task?.iterations.find((i) => i.iteration_id === iterationId)
  const existing = it?.nodes.find((n) => n.layer === layer)?.own[0]
  useEffect(() => {
    // 这一层已经有包了：直接去那里
    if (existing) nav(layerHref(existing), { replace: true })
  }, [existing, nav])
  const g = guide?.layers.find((l) => l.layer === layer)

  if (work.isLoading) return <PageLoad />
  if (work.error) return <PageErr error={work.error} />
  if (existing) return <PageLoad />
  if (!task || !it || !g) {
    return (
      <div className="ld">
        <Link className="back" to={flowHref(task?.task_id, iterationId)}>‹ {c['back.flow']}</Link>
        <div className="notice err" style={{ marginTop: 12 }}>{c['new.badIteration']}</div>
      </div>
    )
  }

  const create = async () => {
    setError('')
    if (!agent.trim()) return setError(c['err.operatorCreate'])
    const resp = await run({ action: 'new_pkg', iteration: iterationId, layer, agent: agent.trim() })
    if (!resp.ok) return setError(actionError(resp))
    nav(layerHref(String(resp.result?.package_id ?? '')))
  }

  return (
    <div className="ld">
      <div className="ld-top">
        <Link className="back" to={flowHref(task.task_id, iterationId)}>‹ {c['back.flow']}</Link>
        <div className="head-actions">
          <button className="tf-btn primary" disabled={busy} onClick={create}>{c['new.create']}</button>
        </div>
      </div>
      <header className="ld-head">
        <div className="ld-title">
          <span className="ld-layer">{g.layer} {layerName(g.layer, lang)}</span>
          <span className="state-chip" style={{ color: '#9a9aab', borderColor: '#9a9aab' }}>{stateWordLabel('未开始', lang)}</span>
        </div>
        <div className="ld-why">{fill(c['new.noPackage'], { label: it.label })}</div>
        <div className="ld-meta"><span>{it.label}</span><span>{fill(c['meta.task'], { title: task.title })}</span></div>
      </header>
      {error && <ActionNotice kind="err">{error}</ActionNotice>}
      <div className="ld-grid" style={{ gridTemplateAreas: '"goal"' }}>
        <section className="block ld-goal">
          <div className="block-title"><strong>{c['goal.title']}</strong><span className="note">{c['goal.note']}</span></div>
          <div className="goal-text">{task.goal.statement}</div>
          <div className="block-k">{c['goal.question']}</div>
          <div className="qa">{g.question}</div>
          <div className="block-k">{c['goal.produces']}</div>
          <div className="qa">{g.produces}</div>
          <div className="cfg-meta">{fill(c['dl.items'], { items: g.deliverables.join(' / ') || '—' })}</div>
          <div className="cfg-hint" style={{ marginTop: 12 }}>
            {c['goal.newAgentHintPre']}<Link to="/agents">{c['goal.agentHintLink']}</Link>{c['goal.newAgentHintPost']}
          </div>
        </section>
      </div>
    </div>
  )
}

export default function LayerDetail() {
  const { pkg = '' } = useParams()
  return pkg === 'new' ? <NewLayer /> : <Detail pkg={pkg} />
}
