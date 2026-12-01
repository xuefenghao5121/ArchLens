import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { TemplateInfo, TemplateNode } from '../../types'
import { useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/configPages'
import { actionError, useAction } from '../shared/useAction'
import { useOperator } from '../tasks/useOperator'
import { ActionNotice, PageErr, PageLoad } from '../shared/ui'
import './config.css'

type NodeDraft = { component: string; alias: string; repeat: boolean }
type TemplateDraft = {
  id: string
  label: string
  description: string
  nodes: NodeDraft[]
  overrides: Record<string, string>
  isNew: boolean
  usedTasks: number
}

function draftOf(t: TemplateInfo, c: Record<string, string>, isNew = false, idSuffix = ''): TemplateDraft {
  const overrides: Record<string, string> = {}
  for (const [alias, ov] of Object.entries(t.gate_overrides ?? {})) {
    overrides[alias] = (ov.required_fields ?? []).join(', ')
  }
  return {
    id: isNew ? `${t.id}${idSuffix}` : t.id,
    label: isNew ? `${t.label}${c['tpl.copySuffix']}` : t.label,
    description: t.description,
    nodes: (t.nodes ?? []).map((n) => ({
      component: n.component, alias: isNew ? `${n.alias}2` : n.alias, repeat: n.repeat === 'per_case',
    })),
    overrides: isNew ? {} : overrides,
    isNew,
    usedTasks: isNew ? 0 : (t.used_by?.tasks ?? 0),
  }
}

/** 编排配置：流程模板的可视化编辑（节点顺序、别名、逐例标记、门禁覆盖）。 */
export default function TemplatesPage() {
  const [lang] = useLang()
  const c = COPY[lang]
  const { data, isError, error } = useQuery({ queryKey: ['templates'], queryFn: api.templates })
  const [operator] = useOperator()
  const { run, busy } = useAction()
  const [draft, setDraft] = useState<TemplateDraft | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  if (isError) return <PageErr error={error} />
  if (!data) return <PageLoad />

  const components = data.components ?? []
  const componentLabel = (id: string) => {
    const comp = components.find((x) => x.id === id)
    return comp ? `${id} ${comp.name}` : id
  }

  const openNew = () => {
    setMsg(null)
    setDraft({ id: '', label: '', description: '', nodes: [{ component: 'L1', alias: 'l1', repeat: false }], overrides: {}, isNew: true, usedTasks: 0 })
  }

  const setNode = (i: number, patch: Partial<NodeDraft>) => {
    setDraft((d) => {
      if (!d) return d
      const old = d.nodes[i]
      const nodes = d.nodes.map((n, k) => (k === i ? { ...n, ...patch } : n))
      const overrides = { ...d.overrides }
      if (patch.alias != null && old.alias !== patch.alias && overrides[old.alias] != null) {
        overrides[patch.alias] = overrides[old.alias]
        delete overrides[old.alias]
      }
      if (patch.repeat) {
        for (let k = 0; k < nodes.length; k++) if (k !== i) nodes[k] = { ...nodes[k], repeat: false }
      }
      return { ...d, nodes, overrides }
    })
  }

  const move = (i: number, delta: number) => {
    setDraft((d) => {
      if (!d) return d
      const j = i + delta
      if (j < 0 || j >= d.nodes.length) return d
      const nodes = [...d.nodes]
      ;[nodes[i], nodes[j]] = [nodes[j], nodes[i]]
      return { ...d, nodes }
    })
  }

  const save = async () => {
    setMsg(null)
    if (!draft) return
    if (!draft.id.trim() || !draft.label.trim() || !draft.description.trim()) {
      return setMsg({ kind: 'err', text: c['tpl.errRequired'] })
    }
    if (!operator.trim()) return setMsg({ kind: 'err', text: c['tpl.errOperator'] })
    const aliases = draft.nodes.map((n) => n.alias.trim()).filter(Boolean)
    if (new Set(aliases).size !== aliases.length) return setMsg({ kind: 'err', text: c['tpl.errAlias'] })
    const nodes: TemplateNode[] = draft.nodes.map((n) => (
      n.repeat ? { component: n.component, alias: n.alias.trim(), repeat: 'per_case' } : { component: n.component, alias: n.alias.trim() }
    ))
    const gate_overrides: Record<string, { required_fields: string[] }> = {}
    for (const [alias, text] of Object.entries(draft.overrides)) {
      const fields = text.split(',').map((s) => s.trim()).filter(Boolean)
      if (fields.length && aliases.includes(alias)) gate_overrides[alias] = { required_fields: fields }
    }
    const resp = await run({
      action: 'template_save', id: draft.id.trim(), label: draft.label.trim(),
      description: draft.description.trim(), nodes, gate_overrides,
      create: draft.isNew, base_sha: data.sha, agent: operator.trim(),
    })
    if (!resp.ok) return setMsg({ kind: 'err', text: actionError(resp) })
    const saved = draft
    setDraft(null)
    setMsg({
      kind: 'ok',
      text: saved.isNew
        ? fill(c['tpl.savedNew'], { id: saved.id.trim() })
        : fill(c['tpl.savedEdit'], { id: saved.id }),
    })
  }

  return (
    <div>
      <div className="page-head">
        <h1>{c['tpl.title']}</h1>
        <div className="head-actions">
          <span className="muted small">{c['tpl.sub']}</span>
          <button className="tf-btn primary" onClick={openNew}>{c['tpl.new']}</button>
        </div>
      </div>
      <p className="cfg-lede">
        {c['tpl.lede1']}<code>per_case</code>{c['tpl.lede2']}<code>case_1..N</code>{c['tpl.lede3']}
        <code>agent.md</code>{c['tpl.lede4']}
      </p>
      {msg && <ActionNotice kind={msg.kind}>{msg.text}</ActionNotice>}
      {data.errors && data.errors.length > 0 && (
        <ActionNotice kind="err">
          <strong>{c['tpl.errors']}</strong>
          <ul>{data.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </ActionNotice>
      )}
      <div className="cfg-grid">
        {data.templates.map((t) => (
          <div className="cfg-card" key={t.id}>
            <h3>
              {t.label}
              {t.id === data.default && <span className="cfg-badge">{c['tpl.default']}</span>}
            </h3>
            <div className="cfg-meta"><span className="mono">{t.id}</span><span>{t.description}</span></div>
            <div className="cfg-tags">
              {t.nodes && t.nodes.length > 0
                ? t.nodes.map((n, i) => (
                  <span className="tag" key={`${n.alias}-${i}`} title={componentLabel(n.component)}>
                    {n.component}{n.repeat ? ' ×N' : ''}·{n.alias}
                  </span>
                ))
                : <span className="muted small">{c['tpl.noLayers']}</span>}
            </div>
            <div className="cfg-meta" style={{ marginTop: 8 }}>
              <span>{fill(c['tpl.usedBy'], { n: t.used_by?.tasks ?? 0 })}</span>
            </div>
            <div className="cfg-entry-btns">
              <button className="tf-btn mini" onClick={() => { setMsg(null); setDraft(draftOf(t, c)) }}>{c['tpl.edit']}</button>
              <button className="tf-btn mini" onClick={() => { setMsg(null); setDraft(draftOf(t, c, true, '_copy')) }}>{c['tpl.copy']}</button>
            </div>
          </div>
        ))}
      </div>

      {draft && (
        <div className="modal-mask" onClick={() => setDraft(null)}>
          <div className="task-form" style={{ width: 880 }} onClick={(e) => e.stopPropagation()}>
            <div className="tf-head">
              <h2>{draft.isNew ? c['tpl.new'] : fill(c['tpl.editTitle'], { id: draft.id })}</h2>
              <button className="tf-close" onClick={() => setDraft(null)}>{c['btn.close']}</button>
            </div>
            <p className="tf-sub">
              {c['tpl.modalLead']}
            </p>
            <div className="cfg-form">
              <div className="cfg-two">
                <label>{c['tpl.formId']}
                  <input className="mono" value={draft.id} disabled={!draft.isNew}
                    placeholder={c['tpl.formIdPlaceholder']} onChange={(e) => setDraft({ ...draft, id: e.target.value })} />
                </label>
                <label>{c['tpl.formLabel']}
                  <input value={draft.label} placeholder={c['tpl.formLabelPlaceholder']}
                    onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
                </label>
              </div>
              <label>{c['tpl.formDescription']}
                <input value={draft.description} placeholder={c['tpl.formDescriptionPlaceholder']}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              </label>
              {draft.usedTasks > 0 && (
                <div className="form-hint">
                  {fill(c['tpl.formInUse'], { n: draft.usedTasks })}
                </div>
              )}

              <div className="cfg-section-title" style={{ marginBottom: 4 }}>{c['tpl.formNodes']}</div>
              <div className="cfg-nodes">
                {draft.nodes.map((n, i) => (
                  <div className="cfg-node-row" key={i}>
                    <select value={n.component} onChange={(e) => setNode(i, { component: e.target.value })}>
                      {components.map((comp) => <option key={comp.id} value={comp.id}>{comp.id} {comp.name}</option>)}
                    </select>
                    <input className="mono" value={n.alias} placeholder={c['tpl.formAliasPlaceholder']}
                      onChange={(e) => setNode(i, { alias: e.target.value })} />
                    <label className="cfg-inline">
                      <input type="checkbox" checked={n.repeat}
                        onChange={(e) => setNode(i, { repeat: e.target.checked })} />
                      {c['tpl.formPerCase']}
                    </label>
                    <div className="cfg-node-actions">
                      <button className="tf-btn mini" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                      <button className="tf-btn mini" disabled={i === draft.nodes.length - 1} onClick={() => move(i, 1)}>↓</button>
                      <button className="tf-btn mini danger" onClick={() => setDraft({
                        ...draft, nodes: draft.nodes.filter((_, k) => k !== i),
                      })}>×</button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="tf-foot" style={{ justifyContent: 'flex-start' }}>
                <button className="tf-btn mini" onClick={() => setDraft({
                  ...draft,
                  nodes: [...draft.nodes, { component: 'L1', alias: `n${draft.nodes.length + 1}`, repeat: false }],
                })}>{c['tpl.formAddNode']}</button>
                <span className="cfg-hint">{c['tpl.formPerCaseHint']}</span>
              </div>

              {draft.nodes.some((n) => n.alias.trim()) && (
                <>
                  <div className="cfg-section-title" style={{ marginBottom: 4 }}>{c['tpl.formGates']}</div>
                  <div className="cfg-hint">{c['tpl.formGatesHint']}</div>
                  <div className="cfg-nodes">
                    {draft.nodes.filter((n) => n.alias.trim()).map((n) => (
                      <div className="cfg-override-row" key={n.alias}>
                        <span className="mono">{n.alias}</span>
                        <input value={draft.overrides[n.alias] ?? ''} placeholder={c['tpl.formGatePlaceholder']}
                          onChange={(e) => setDraft({ ...draft, overrides: { ...draft.overrides, [n.alias]: e.target.value } })} />
                      </div>
                    ))}
                  </div>
                </>
              )}

              <div className="form-btns">
                <button className="tf-btn primary" disabled={busy} onClick={save}>{busy ? c['btn.saving'] : c['tpl.save']}</button>
                <button className="tf-btn" onClick={() => setDraft(null)}>{c['btn.cancel']}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
