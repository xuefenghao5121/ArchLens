import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { AgentConfigEntry } from '../../types'
import { useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/configPages'
import { actionError, useAction } from '../shared/useAction'
import { useOperator } from '../tasks/useOperator'
import { ActionNotice, EmptyState, PageErr, PageLoad } from '../shared/ui'
import HistoryPanel from './HistoryPanel'
import './config.css'

type Draft = {
  name: string
  host_name: string
  skills: string[]
  tools: string[]
  writes: string
  must_not: string
  body: string
}

function lines(text: string): string[] {
  return text.split('\n').map((s) => s.trim()).filter(Boolean)
}

function draftOf(a: AgentConfigEntry): Draft {
  return {
    name: a.name, host_name: a.host_name,
    skills: [...a.skills], tools: [...a.tools],
    writes: a.writes.join('\n'), must_not: a.must_not.join('\n'),
    body: a.body,
  }
}

/** 单个 agent 的定义：表单化 frontmatter + 正文编辑；保存前服务端整组校验；右侧版本历史。 */
export default function AgentDetail() {
  const [lang] = useLang()
  const c = COPY[lang]
  const { target = '' } = useParams()
  const [operator] = useOperator()
  const { run, busy } = useAction()
  const agentsQ = useQuery({ queryKey: ['agents'], queryFn: api.agents })
  const skillsQ = useQuery({ queryKey: ['skills'], queryFn: api.skills })
  const toolsQ = useQuery({ queryKey: ['tools'], queryFn: api.tools })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  // 保存确认：先把「会做什么」摆清楚，再写盘
  const [confirming, setConfirming] = useState(false)

  if (agentsQ.isError) return <PageErr error={agentsQ.error} />
  if (!agentsQ.data) return <PageLoad />
  const agent = agentsQ.data.agents.find((a) => a.target === target)
  if (!agent) {
    return (
      <EmptyState title={c['agent.notFound']} sub={`target=${target}`}>
        <Link className="tf-btn" to="/agents">{c['agent.back']}</Link>
      </EmptyState>
    )
  }

  const skills = skillsQ.data?.skills ?? []
  const tools = toolsQ.data?.packs ?? []
  const roleLabel = c[`agents.role.${agent.role}`] || agent.role_label || agent.role

  const toggle = (key: 'skills' | 'tools', name: string) => {
    setDraft((d) => {
      if (!d) return d
      const list = d[key]
      return { ...d, [key]: list.includes(name) ? list.filter((x) => x !== name) : [...list, name] }
    })
  }

  /** 保存前的本地检查。通过后不立刻写盘，先弹确认：写盘 + 快照 + 宿主兼容投影。 */
  const requestSave = () => {
    setMsg(null)
    if (!draft) return
    if (!draft.name.trim() || !draft.host_name.trim()) return setMsg({ kind: 'err', text: c['agent.errNames'] })
    if (!draft.skills.length) return setMsg({ kind: 'err', text: c['agent.errSkills'] })
    if (!draft.tools.length) return setMsg({ kind: 'err', text: c['agent.errTools'] })
    if (!draft.body.trim()) return setMsg({ kind: 'err', text: c['agent.errBody'] })
    if (!operator.trim()) return setMsg({ kind: 'err', text: c['agent.needOperatorSave'] })
    setConfirming(true)
  }

  const confirmSave = async () => {
    setMsg(null)
    if (!draft) return
    const meta = {
      layer: agent.layer, name: draft.name.trim(), host_name: draft.host_name.trim(),
      role: agent.role, skills: draft.skills, tools: draft.tools,
      writes: lines(draft.writes), must_not: lines(draft.must_not),
    }
    const resp = await run({
      action: 'agent_save', target, meta, body: draft.body,
      base_sha: agent.sha, agent: operator.trim(),
    })
    if (!resp.ok) {
      setConfirming(false)
      return setMsg({ kind: 'err', text: actionError(resp) })
    }
    const r = resp.result ?? {}
    const proj = (r.projection as { ok?: boolean; written?: number; error?: string } | undefined) ?? {}
    const snap = (r.snapshot as { add?: number; del?: number } | null | undefined)
    setConfirming(false)
    setDraft(null)
    setMsg({
      kind: proj.ok === false ? 'err' : 'ok',
      text: [
        fill(c['agent.savedSha'], { sha: String(r.sha ?? '').slice(0, 12) }),
        snap ? fill(c['agent.savedSnapshot'], { add: snap.add ?? 0, del: snap.del ?? 0 }) : c['agent.unchanged'],
        proj.ok === false
          ? fill(c['agent.projFail'], { error: String(proj.error ?? '') })
          : fill(c['agent.projOk'], { n: proj.written ?? 0 }),
      ].join(' '),
    })
  }

  const reproject = async () => {
    setMsg(null)
    if (!operator.trim()) return setMsg({ kind: 'err', text: c['agent.needOperator'] })
    const resp = await run({ action: 'reproject_hosts', agent: operator.trim() })
    if (!resp.ok) return setMsg({ kind: 'err', text: actionError(resp) })
    const r = resp.result ?? {}
    setMsg(r.ok === false
      ? { kind: 'err', text: fill(c['agent.reprojFail'], { error: String(r.error ?? '') }) }
      : { kind: 'ok', text: fill(c['agent.reprojOk'], { n: Number(r.written ?? 0) }) })
  }

  return (
    <div>
      <div className="page-head">
        <h1>{agent.name || agent.target}</h1>
        <div className="head-actions">
          <Link className="tf-btn" to="/agents">{c['agent.back']}</Link>
          <button className="tf-btn" disabled={busy} onClick={reproject}
            title={c['agent.reprojectTitle']}>{c['agent.reprojectOnly']}</button>
          {!draft
            ? <button className="tf-btn primary" onClick={() => { setMsg(null); setDraft(draftOf(agent)) }}>{c['agent.edit']}</button>
            : <button className="tf-btn" onClick={() => { setDraft(null); setMsg(null); setConfirming(false) }}>{c['agent.cancelEdit']}</button>}
        </div>
      </div>
      <div className="cfg-meta" style={{ marginBottom: 10 }}>
        <span className="cfg-badge">{agent.layer}</span>
        <span className="mono">{agent.file}</span>
        <span>{c['agent.hostName']}<span className="mono">{agent.host_name}</span></span>
        <span>{roleLabel}</span>
        <span className="mono">sha {agent.sha.slice(0, 12)}</span>
      </div>

      {msg && (
        <ActionNotice kind={msg.kind}>
          <span style={{ whiteSpace: 'pre-wrap' }}>{msg.text}</span>
        </ActionNotice>
      )}

      <div className="cfg-detail">
        <div>
          {draft ? (
            <div className="cfg-section">
              <div className="cfg-section-title">{c['agent.edit']} <span className="muted small">{c['agent.editHint']}</span></div>
              <div className="cfg-form">
                <div className="cfg-two">
                  <label>{c['agent.name']}
                    <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                  </label>
                  <label>{c['agent.hostNameLabel']}
                    <input className="mono" value={draft.host_name} onChange={(e) => setDraft({ ...draft, host_name: e.target.value })} />
                  </label>
                </div>
                <div className="cfg-hint">
                  {fill(c['agent.roleHint'], { role: agent.role })}
                </div>
                <div>
                  <div className="cfg-section-title" style={{ marginBottom: 6 }}>{c['agent.skillsTitle']}</div>
                  <div className="cfg-checks">
                    {skills.map((s) => (
                      <label key={s.name} title={s.what}>
                        <input type="checkbox" checked={draft.skills.includes(s.name)}
                          onChange={() => toggle('skills', s.name)} />
                        {s.name}
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="cfg-section-title" style={{ marginBottom: 6 }}>{c['agent.toolsTitle']}</div>
                  <div className="cfg-checks">
                    {tools.map((t) => (
                      <label key={t.name} title={t.what}>
                        <input type="checkbox" checked={draft.tools.includes(t.name)}
                          onChange={() => toggle('tools', t.name)} />
                        {t.name}
                      </label>
                    ))}
                  </div>
                </div>
                <label>{c['agent.writes']}
                  <textarea rows={3} value={draft.writes} onChange={(e) => setDraft({ ...draft, writes: e.target.value })} />
                </label>
                <label>{c['agent.mustNot']}
                  <textarea rows={4} value={draft.must_not} onChange={(e) => setDraft({ ...draft, must_not: e.target.value })} />
                </label>
                <label>{c['agent.body']}
                  <textarea className="mono" rows={20} value={draft.body}
                    onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
                </label>
                <div className="form-btns">
                  <button className="tf-btn primary" disabled={busy} onClick={requestSave}>{busy ? c['btn.saving'] : c['agent.saveProject']}</button>
                  <button className="tf-btn" onClick={() => { setDraft(null); setMsg(null); setConfirming(false) }}>{c['btn.cancel']}</button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="cfg-section">
                <div className="cfg-section-title">{c['agent.boundaries']}</div>
                <div className="cfg-meta" style={{ marginBottom: 6 }}>{c['agent.canWrite']}</div>
                <ul className="cfg-list">{agent.writes.map((x) => <li key={x}>{x}</li>)}</ul>
                <div className="cfg-meta" style={{ marginBottom: 6, marginTop: 10 }}>{c['agent.cannot']}</div>
                <ul className="cfg-list">{agent.must_not.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
              <div className="cfg-section">
                <div className="cfg-section-title">{c['agent.definitionBody']}</div>
                <pre className="cfg-pre">{agent.body}</pre>
              </div>
            </>
          )}
        </div>
        <HistoryPanel target={target} />
      </div>

      {confirming && (
        <div className="modal-mask" onClick={() => setConfirming(false)}>
          <div className="task-form" onClick={(e) => e.stopPropagation()}>
            <div className="tf-head">
              <h2>{c['agent.confirmTitle']}</h2>
              <button className="tf-close" onClick={() => setConfirming(false)}>{c['btn.close']}</button>
            </div>
            <p className="tf-sub">{c['agent.confirmLead']}</p>
            <ul className="cfg-list">
              <li>{c['agent.confirmWriteBack']}<span className="mono">{agent.file}</span>{c['agent.confirmWriteBackTail']}</li>
              <li>{c['agent.confirmSnapshot']}</li>
              <li>{c['agent.confirmProjection']}</li>
            </ul>
            <div className="notice info" style={{ marginTop: 10 }}>
              {c['agent.confirmNote']}
            </div>
            <div className="form-btns">
              <button className="tf-btn primary" disabled={busy} onClick={confirmSave}>
                {busy ? c['btn.saving'] : c['agent.confirmOk']}
              </button>
              <button className="tf-btn" onClick={() => setConfirming(false)}>{c['agent.confirmBack']}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
