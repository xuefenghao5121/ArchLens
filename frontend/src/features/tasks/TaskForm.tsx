import { useState } from 'react'
import type { ReactNode } from 'react'
import type { BenchmarkDetail } from '../../types'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { humanSize } from '../../status'
import { useLang, type Lang } from '../../i18n'
import { COPY, fill } from '../../i18n/dashboardFlow'
import { actionError, useAction } from '../shared/useAction'
import { useOperator } from './useOperator'
import './tasks.css'

const formLabel = (f: string, lang: Lang) => COPY[lang][`form.${f}`] ?? f
const langLabel = (l: string, lang: Lang) => COPY[lang][`lang.${l}`] ?? l
const discLabel = (l: string, lang: Lang) => COPY[lang][`disc.${l}`] ?? l

/** 新建任务：标题 + 目标 + benchmark + 流程模板（+ 章程署名，选填）。
 *  没有成功判据：怎样算完成只由流程模板决定——本轮每个框都核对通过。 */
export default function TaskForm({ onClose, onCreated }: {
  onClose: () => void
  onCreated: (taskId: string, iterationId: string | null) => void
}) {
  const [lang] = useLang()
  const c = COPY[lang]
  const [agent, setAgent] = useOperator()
  const { run, busy } = useAction()
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [template, setTemplate] = useState('')
  const [signer, setSigner] = useState('')
  const [workLang, setWorkLang] = useState<'zh' | 'en'>(lang === 'en' ? 'en' : 'zh')
  const [formError, setFormError] = useState('')
  // 目标写成了过程要求时：任务照建，但先把提醒摆出来，让人决定继续还是改
  const [created, setCreated] = useState<{ taskId: string; iterationId: string | null; warnings: string[] } | null>(null)
  // 「导入 benchmark」子表单：名字、种类、本机路径（每行一个，文件或目录）
  const [showImport, setShowImport] = useState(false)
  const [bName, setBName] = useState('')
  const [bKind, setBKind] = useState('')
  const [bPaths, setBPaths] = useState('')
  const [importError, setImportError] = useState('')
  const [importOk, setImportOk] = useState('')
  const [bDescriptor, setBDescriptor] = useState('')
  const [bCheck, setBCheck] = useState<{ ok: boolean; errors: string[]; warnings: string[]; counts: Record<string, number>; case_summary?: { count: number; seen: number } } | null>(null)
  // 题集：选中后按需读取案例清单；默认选「没看过且判分区分度已证实」的
  const [details, setDetails] = useState<Record<string, BenchmarkDetail>>({})
  const [caseSel, setCaseSel] = useState<Record<string, string[]>>({})
  const [compat, setCompat] = useState<{ warnings: string[]; rows: { name: string; cases_selected: number; inputs_selected: number | null; hidden_selected: number | null; cases_seen: number }[] } | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)

  const { data: benchmarks = [], error: bmError } = useQuery({ queryKey: ['benchmarks'], queryFn: api.benchmarks })
  const { data: tpl, error: tplError } = useQuery({ queryKey: ['templates'], queryFn: api.templates })
  const templates = tpl?.templates ?? []
  const templateId = template || tpl?.default || ''
  const current = templates.find((t) => t.id === templateId)
  // 不走层的模板（仅 benchmark）没有层包可建
  const hasLayers = !!current && current.layers.length > 0

  const defaultCases = (d: BenchmarkDetail) => {
    const unseenProven = d.cases.filter((c) => !c.exposure?.seen && c.scoring?.discrimination === 'proven')
    const unseen = d.cases.filter((c) => !c.exposure?.seen)
    const pick = (unseenProven.length ? unseenProven : unseen).map((c) => c.id)
    return pick
  }

  const toggleBench = async (name: string, on: boolean) => {
    setFormError('')
    setCompat(null)
    setPicked((p) => (on ? [...p, name] : p.filter((x) => x !== name)))
    if (!on) {
      setCaseSel((s) => { const n = { ...s }; delete n[name]; return n })
      return
    }
    const d = details[name] ?? await api.benchmark(name).catch((e: Error) => {
      setFormError(fill(c['tf.caseListFailed'], { name, error: e.message }))
      return null
    })
    if (!d) return
    setDetails((s) => ({ ...s, [name]: d }))
    const ids = defaultCases(d)
    setCaseSel((s) => ({ ...s, [name]: ids }))
  }

  const setCases = (name: string, ids: string[]) => {
    setCompat(null)
    setCaseSel((s) => ({ ...s, [name]: ids }))
  }

  const runCompat = async () => {
    setFormError('')
    if (!picked.length) return setFormError(c['tf.pickBenchmarkFirst'])
    if (!templateId) return setFormError(c['tf.pickTemplateFirst'])
    setPreviewBusy(true)
    const resp = await api.benchCompat(picked, templateId, caseSel)
    setPreviewBusy(false)
    if (!resp.ok) return setFormError(actionError(resp))
    const result = resp.result as {
      warnings?: string[]
      benchmarks?: { name: string; cases_selected: number; inputs_selected: number | null; hidden_selected: number | null; cases_seen: number }[]
    }
    setCompat({ warnings: result.warnings ?? [], rows: result.benchmarks ?? [] })
  }

  const submitImport = async () => {
    setImportError('')
    setImportOk('')
    const name = bName.trim()
    const descriptor = bDescriptor.trim()
    const paths = bPaths.split('\n').map((s) => s.trim()).filter(Boolean)
    if (!descriptor && (!name || !paths.length)) { setImportError(c['tf.importNeeds']); return }
    if (!agent.trim()) { setImportError(c['tf.importNeedsAgent']); return }
    const resp = await run({ action: 'bench_import', descriptor: descriptor || undefined,
      name: name || undefined, kind: bKind.trim(), paths: paths.length ? paths : undefined, agent: agent.trim() })
    if (!resp.ok) { setImportError(actionError(resp)); return }
    setImportOk(fill(c['tf.imported'], { name }))
    setPicked((p) => (p.includes(name) ? p : [...p, name]))
    setBPaths('')
  }

  const checkImport = async () => {
    setImportError(''); setImportOk(''); setBCheck(null)
    const descriptor = bDescriptor.trim()
    if (!descriptor) return setImportError(c['tf.descriptorFirst'])
    const resp = await api.benchCheck(descriptor)
    if (!resp.ok) return setImportError(actionError(resp))
    setBCheck(resp.result as typeof bCheck)
  }

  const submit = async () => {
    setFormError('')
    if (!title.trim()) return setFormError(c['tf.titleRequired'])
    if (!goal.trim()) return setFormError(c['tf.goalRequired'])
    if (!picked.length) return setFormError(c['tf.benchmarkRequired'])
    if (!current) return setFormError(c['tf.templateRequired'])
    if (!agent.trim()) return setFormError(c['tf.agentRequired'])
    const resp = await run({
      action: 'task_new', title: title.trim(), goal: goal.trim(), benchmarks: picked, template: current.id,
      cases: Object.fromEntries(picked.filter((n) => (caseSel[n] ?? []).length).map((n) => [n, caseSel[n]])),
      create: hasLayers, as: signer.trim() || undefined, agent: agent.trim(),
      lang: workLang,
    })
    if (!resp.ok) return setFormError(actionError(resp))
    const r = resp.result ?? {}
    const its = (r.iterations as { iteration_id: string }[] | undefined) ?? []
    const warns = (r.warnings as string[] | undefined) ?? []
    if (warns.length) {
      setCreated({ taskId: String(r.task_id), iterationId: its[0]?.iteration_id ?? null, warnings: warns })
      return
    }
    onCreated(String(r.task_id), its[0]?.iteration_id ?? null)
  }

  return (
    <div className="modal-mask" onClick={onClose}>
      {/* 点遮罩关闭，点表单内部不关 */}
      <div className="task-form" onClick={(e) => e.stopPropagation()}>
        <div className="tf-head">
          <h2>{c['common.newTask']}</h2>
          <button className="tf-close" onClick={onClose}>{c['common.close']}</button>
        </div>
        <p className="tf-sub">
          {c['tf.sub']}
        </p>

        <label className="tf-row">
          <span>{c['tf.titleLabel']}</span>
          <input value={title} placeholder={c['tf.titlePlaceholder']} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="tf-row tf-block">
          <span>{c['tf.goalLabel']}</span>
          <textarea rows={3} value={goal} placeholder={c['tf.goalPlaceholder']} onChange={(e) => setGoal(e.target.value)} />
        </label>

        <div className="tf-bench">
          <div className="tf-bench-head">
            <strong>benchmark</strong>
            <button className="tf-link" onClick={() => setShowImport((v) => !v)}>
              {showImport ? c['tf.collapseImport'] : c['tf.importBenchmark']}
            </button>
          </div>
          {bmError && <div className="tf-hint">{fill(c['tf.bmListFailed'], { error: (bmError as Error).message })}</div>}
          {benchmarks.length === 0 && !bmError && <div className="tf-hint">{c['tf.noBenchmarks']}</div>}
          {benchmarks.map((b) => {
            const d = details[b.name]
            const ids = caseSel[b.name] ?? []
            const sel = d ? d.cases.filter((c) => ids.includes(c.id)) : []
            const inputs = sel.length ? sel.reduce((n, c) => n + (c.inputs?.length ?? 0), 0) : (d?.classification.counts.inputs ?? b.inputs_count ?? null)
            const hidden = sel.length ? sel.reduce((n, c) => n + (c.hidden?.length ?? 0), 0) : (d?.classification.counts.hidden ?? b.hidden_count ?? null)
            return (
              <div key={b.name} className="tf-bench-item">
                <label className="tf-check">
                  <input type="checkbox" checked={picked.includes(b.name)}
                    onChange={(e) => toggleBench(b.name, e.target.checked)} />
                  <span className="tf-bench-name">{b.name}</span>
                  {b.kind && <span className="tf-bench-kind">{b.kind}</span>}
                  <span className="tf-bench-art">
                    {b.artifact_refs.map((a) => (a.file_count != null ? fill(c['tf.caseSetFiles'], { n: a.file_count }) : humanSize(a.size))).join(c['common.listSep'])}
                  </span>
                </label>
                {picked.includes(b.name) && (
                  <div className="tf-bench-know">
                    <span className={'bmp-form ' + b.form}>{formLabel(b.form, lang)}</span>
                    {b.language && <span className="cfg-badge">{langLabel(b.language, lang)}</span>}
                    {!!b.cases_count && <span className="muted">{fill(c['tf.bmSeen'], { n: b.cases_count, seen: b.exposed_count ?? 0 })}</span>}
                    {inputs != null && <span className="muted">{fill(c['tf.inputsVisible'], { n: inputs })}</span>}
                    {hidden != null && <span className="warn">{fill(c['tf.hiddenWarn'], { n: hidden })}</span>}
                    {b.form === 'undeclared' && <span className="warn">{c['tf.noDescriptor']}</span>}
                  </div>
                )}
                {picked.includes(b.name) && d && d.cases.length > 0 && (
                  <div className="tf-cases">
                    <div className="tf-cases-head">
                      <span>{fill(c['tf.casesSelected'], { n: ids.length, total: d.cases.length })}</span>
                      <button type="button" className="tf-link" onClick={() => setCases(b.name, defaultCases(d))}>{c['tf.selectUnseenProven']}</button>
                      <button type="button" className="tf-link" onClick={() => setCases(b.name, d.cases.filter((c) => !c.exposure?.seen).map((c) => c.id))}>{c['tf.selectUnseen']}</button>
                      <button type="button" className="tf-link muted" onClick={() => setCases(b.name, [])}>{c['tf.clear']}</button>
                    </div>
                    <details>
                      <summary>{c['tf.perCase']}</summary>
                      <div className="tf-case-list">
                        {d.cases.slice(0, 300).map((cs) => (
                          <label key={cs.id} className="tf-case">
                            <input type="checkbox" checked={ids.includes(cs.id)}
                              onChange={(e) => setCases(b.name, e.target.checked ? [...ids, cs.id] : ids.filter((x) => x !== cs.id))} />
                            <span className="mono">{cs.id}</span>
                            {cs.difficulty && <span className="muted">{cs.difficulty}</span>}
                            <span className={cs.scoring?.discrimination === 'proven' ? 'ok' : 'muted'}>{discLabel(cs.scoring?.discrimination || 'unknown', lang)}</span>
                            {cs.exposure?.seen && <span className="warn">{c['tf.caseSeen']}</span>}
                            {cs.defect && <span className="bad">{c['tf.caseDefect']}</span>}
                          </label>
                        ))}
                      </div>
                    </details>
                  </div>
                )}
              </div>
            )
          })}
          {showImport && (
            <div className="tf-import">
              <div className="tf-grid">
                <label>{c['tf.importName']}
                  <input value={bName} placeholder={c['tf.importNamePlaceholder']} onChange={(e) => setBName(e.target.value)} />
                </label>
                <label>{c['tf.importKind']}
                  <input value={bKind} placeholder={c['tf.importKindPlaceholder']} onChange={(e) => setBKind(e.target.value)} />
                </label>
              </div>
              <label>{c['tf.descriptorLabel']}
                <input value={bDescriptor} placeholder="platform/benchmarks/cvdp/benchmark.json"
                  onChange={(e) => { setBDescriptor(e.target.value); setBCheck(null) }} />
              </label>
              <div className="tf-foot" style={{ justifyContent: 'flex-start' }}>
                <button type="button" className="tf-btn mini" disabled={!bDescriptor.trim()} onClick={checkImport}>{c['tf.checkDescriptor']}</button>
              </div>
              {bCheck && (
                <div className="tf-import">
                  <div className={bCheck.ok ? 'tf-hint' : 'form-error'}>
                    {bCheck.ok
                      ? fill(c['tf.checkOk'], { inputs: bCheck.counts.inputs ?? 0, hidden: bCheck.counts.hidden ?? 0, unclassified: bCheck.counts.unclassified ?? 0 })
                      : fill(c['tf.checkFailed'], { errors: bCheck.errors.slice(0, 3).join(c['common.errorSep']) })}
                  </div>
                  {bCheck.case_summary && <div className="tf-hint">{fill(c['tf.checkCaseSummary'], { n: bCheck.case_summary.count, seen: bCheck.case_summary.seen })}</div>}
                  {bCheck.warnings.map((x) => <div key={x} className="tf-hint warn">{x}</div>)}
                </div>
              )}
              <label>{c['tf.pathsLabel']}
                <textarea rows={2} value={bPaths} placeholder={'benchmarks/cvdp-data/agentic_packets\nfs/user/vp_int4_attn.S'} onChange={(e) => setBPaths(e.target.value)} />
              </label>
              <div className="tf-foot">
                <button className="tf-btn" disabled={busy} onClick={submitImport}>{busy ? c['tf.importing'] : c['tf.import']}</button>
              </div>
              {importError && <div className="form-error">{importError}</div>}
              {importOk && <div className="form-hint">{fill(c['tf.autoChecked'], { name: importOk })}</div>}
            </div>
          )}
        </div>

        <div className="tf-compat">
          <button type="button" className="tf-btn mini" disabled={previewBusy || !picked.length || !templateId} onClick={runCompat}>
            {previewBusy ? c['tf.checking'] : c['tf.compatButton']}
          </button>
          {compat && (
            <div className="tf-compat-out">
              {compat.rows.map((r) => (
                <div key={r.name} className="muted small">
                  {fill(c['tf.compatRow'], {
                    name: r.name, cases: r.cases_selected, seen: r.cases_seen,
                    inputs: r.inputs_selected ?? '—', hidden: r.hidden_selected ?? '—',
                  })}
                </div>
              ))}
              {compat.warnings.length === 0
                ? <div className="tf-hint">{c['tf.compatOk']}</div>
                : compat.warnings.map((x) => <div key={x} className="tf-hint warn">{x}</div>)}
            </div>
          )}
        </div>

        <label className="tf-row">
          <span>{c['tf.templateLabel']}</span>
          <select value={templateId} disabled={!templates.length} onChange={(e) => setTemplate(e.target.value)}>
            {!templates.length && <option value="">{c['tf.reading']}</option>}
            {templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <div className="tf-help">
          {tplError
            ? fill(c['tf.tplListFailed'], { error: (tplError as Error).message })
            : current
              ? (hasLayers
                  ? fill(c['tf.tplWillCreate'], { n: current.layers.length })
                  : c['tf.tplNoLayers'])
              : ''}
        </div>

        <div className="tf-grid" style={{ marginTop: 8 }}>
          <label>{c['tf.operator']}
            <input value={agent} placeholder={c['tf.operatorPlaceholder']} onChange={(e) => setAgent(e.target.value)} />
          </label>
          <label>{c['tf.signerLabel']}
            <input value={signer} placeholder={agent.trim() ? fill(c['tf.signerPlaceholderWithAgent'], { agent: agent.trim() }) : c['tf.signerPlaceholder']} onChange={(e) => setSigner(e.target.value)} />
          </label>
          <label title={c['tf.workLangHint']}>{c['tf.workLang']}
            <select value={workLang} onChange={(e) => setWorkLang(e.target.value === 'en' ? 'en' : 'zh')}>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </label>
        </div>

        {formError && <div className="form-error">{formError}</div>}
        {created && (
          <div className="tf-import">
            <strong className="small">{fill(c['tf.createdTitle'], { taskId: created.taskId })}</strong>
            {created.warnings.map((x) => <div key={x} className="tf-hint">{x}</div>)}
            <div className="tf-hint">
              {c['tf.createdBody']}
            </div>
            <div className="tf-foot">
              <button className="tf-btn primary" onClick={() => onCreated(created.taskId, created.iterationId)}>{c['tf.continueAnyway']}</button>
            </div>
          </div>
        )}

        <div className="tf-foot">
          <button className="tf-btn primary" disabled={busy} onClick={submit}>
            {busy ? c['common.submitting'] : c['tf.submit']}
          </button>
          <button className="tf-btn" onClick={onClose}>{c['common.cancel']}</button>
        </div>
      </div>
    </div>
  )
}

/** 带理由的操作表单：开下一轮、结束 / 终止一轮、封板任务共用。
 *  onSubmit 返回错误文案 = 没通过（表单留在原地，内容保留）；返回 null = 成功（表单收起）。 */
export function ReasonForm({ title, hint, verb, signerHint, onSubmit, onCancel }: {
  title: string
  hint?: ReactNode
  verb: string
  // 署名一栏下面的说明（不同操作对署名的要求不一样）
  signerHint?: string
  onSubmit: (v: { reason: string; signer: string }) => Promise<string | null>
  onCancel: () => void
}) {
  const [agent] = useOperator()
  const [lang] = useLang()
  const c = COPY[lang]
  const [reason, setReason] = useState('')
  const [signer, setSigner] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setError('')
    if (!reason.trim()) return setError(c['rf.reasonRequired'])
    if (!agent.trim()) return setError(c['rf.agentRequired'])
    if (signer.trim() === 'pending-user') return setError(c['rf.signerRealName'])
    setBusy(true)
    try {
      const why = await onSubmit({ reason: reason.trim(), signer: signer.trim() })
      if (why) setError(why)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="inline-form">
      <strong className="small">{title}</strong>
      {hint && <div className="form-hint">{hint}</div>}
      <label>{c['rf.reason']}
        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label>{signer.trim() ? c['rf.signerFilled'] : fill(c['rf.signerDefault'], { who: agent.trim() || c['rf.operatorFallback'] })}
        <input value={signer} placeholder={agent.trim() || c['rf.signerPlaceholder']} onChange={(e) => setSigner(e.target.value)} />
      </label>
      {signerHint && <div className="form-hint">{signerHint}</div>}
      {error && <div className="form-error">{error}</div>}
      <div className="form-btns">
        <button className="tf-btn primary" disabled={busy} onClick={submit}>{busy ? c['common.submitting'] : verb}</button>
        <button className="tf-btn" onClick={onCancel}>{c['common.cancel']}</button>
      </div>
    </div>
  )
}
