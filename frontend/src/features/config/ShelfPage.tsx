import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { SkillShelfEntry, ToolPackEntry } from '../../types'
import { useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/configPages'
import { actionError, useAction } from '../shared/useAction'
import { useOperator } from '../tasks/useOperator'
import { ActionNotice, PageErr, PageLoad } from '../shared/ui'
import './config.css'

type ToolDraft = { name: string; what: string; commands: string; ref: string }

/** 货架：skills 只读（方法论投影），tools 可新建 / 编辑 / 删除（未被引用时）。 */
export default function ShelfPage() {
  const [lang] = useLang()
  const c = COPY[lang]
  const [tab, setTab] = useState<'skills' | 'tools'>('skills')
  const skillsQ = useQuery({ queryKey: ['skills'], queryFn: api.skills })
  const toolsQ = useQuery({ queryKey: ['tools'], queryFn: api.tools })
  const [operator] = useOperator()
  const { run, busy } = useAction()
  const [skillView, setSkillView] = useState<SkillShelfEntry | null>(null)
  const [toolDraft, setToolDraft] = useState<ToolDraft | null>(null)
  const [editingName, setEditingName] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  if (skillsQ.isError) return <PageErr error={skillsQ.error} />
  if (toolsQ.isError) return <PageErr error={toolsQ.error} />
  if (!skillsQ.data || !toolsQ.data) return <PageLoad />

  const skills = skillsQ.data.skills
  const tools = toolsQ.data.packs

  const openTool = (t?: ToolPackEntry) => {
    setMsg(null)
    setEditingName(t ? t.name : null)
    setToolDraft(t
      ? { name: t.name, what: t.what, commands: t.commands.join('\n'), ref: t.ref }
      : { name: '', what: '', commands: '', ref: '' })
  }

  const saveTool = async () => {
    setMsg(null)
    if (!toolDraft) return
    if (!operator.trim()) return setMsg({ kind: 'err', text: c['shelf.needOperatorSave'] })
    if (!toolDraft.name.trim() || !toolDraft.what.trim()) return setMsg({ kind: 'err', text: c['shelf.errName'] })
    const commands = toolDraft.commands.split('\n').map((s) => s.trim()).filter(Boolean)
    const resp = await run({
      action: 'toolpack_save', name: toolDraft.name.trim(), what: toolDraft.what.trim(),
      commands, ref: toolDraft.ref.trim(), agent: operator.trim(), base_sha: toolsQ.data?.sha,
    })
    if (!resp.ok) return setMsg({ kind: 'err', text: actionError(resp) })
    setToolDraft(null)
    setEditingName(null)
    setMsg({ kind: 'ok', text: fill(c['shelf.saved'], { name: toolDraft.name.trim() }) })
  }

  const deleteTool = async (t: ToolPackEntry) => {
    setMsg(null)
    if (!operator.trim()) return setMsg({ kind: 'err', text: c['shelf.needOperator'] })
    if (t.used_by.length) return setMsg({ kind: 'err', text: fill(c['shelf.inUse'], { name: t.name }) })
    if (!window.confirm(fill(c['shelf.confirmDelete'], { name: t.name }))) return
    const resp = await run({
      action: 'toolpack_delete', name: t.name, agent: operator.trim(), base_sha: toolsQ.data?.sha,
    })
    if (!resp.ok) return setMsg({ kind: 'err', text: actionError(resp) })
    setMsg({ kind: 'ok', text: fill(c['shelf.deleted'], { name: t.name }) })
  }

  return (
    <div>
      <div className="page-head">
        <h1>{c['shelf.title']}</h1>
        <div className="head-actions">
          <div className="cfg-tabs">
            <button className={'cfg-tab' + (tab === 'skills' ? ' active' : '')} onClick={() => setTab('skills')}>{fill(c['shelf.tabSkills'], { n: skills.length })}</button>
            <button className={'cfg-tab' + (tab === 'tools' ? ' active' : '')} onClick={() => setTab('tools')}>{fill(c['shelf.tabTools'], { n: tools.length })}</button>
          </div>
          {tab === 'tools' && <button className="tf-btn primary" onClick={() => openTool()}>{c['shelf.newTool']}</button>}
        </div>
      </div>

      {msg && <ActionNotice kind={msg.kind}>{msg.text}</ActionNotice>}

      {tab === 'skills' && (
        <>
          <p className="cfg-lede">
            {c['shelf.ledeSkills1']}<code>platform/methodology/*.md</code>{c['shelf.ledeSkills2']}<code>.agents/skills/*/SKILL.md</code>{c['shelf.ledeSkills3']}
            <code>python3 platform/tools/bind_hosts.py</code>{c['shelf.ledeSkills4']}
          </p>
          {skillsQ.data.errors.length > 0 && (
            <ActionNotice kind="err"><ul>{skillsQ.data.errors.map((e) => <li key={e}>{e}</li>)}</ul></ActionNotice>
          )}
          <div className="cfg-grid">
            {skills.map((s) => (
              <button type="button" className="cfg-card cfg-card-btn" key={s.name} onClick={() => setSkillView(s)}>
                <h3>
                  <span className="mono">{s.name}</span>
                  <span className={'cfg-badge' + (s.generated ? ' gen' : '')}>{s.generated ? c['shelf.generated'] : c['shelf.handwritten']}</span>
                </h3>
                <div className="cfg-meta">{s.what || c['shelf.noDescription']}</div>
                <div className="cfg-tags">
                  {s.used_by.length
                    ? s.used_by.map((u) => <span className="tag" key={u.target}>{u.layer || u.target}</span>)
                    : <span className="muted small">{c['shelf.unusedByAgent']}</span>}
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'tools' && (
        <>
          <p className="cfg-lede">
            {c['shelf.ledeTools1']}<code>tools</code>{c['shelf.ledeTools2']}
          </p>
          {toolsQ.data.errors.length > 0 && (
            <ActionNotice kind="err"><ul>{toolsQ.data.errors.map((e) => <li key={e}>{e}</li>)}</ul></ActionNotice>
          )}
          <div className="cfg-grid">
            {tools.map((t) => (
              <div className="cfg-card" key={t.name}>
                <h3><span className="mono">{t.name}</span></h3>
                <div className="cfg-meta">{t.what}</div>
                <div className="cfg-tags">
                  {t.used_by.length
                    ? t.used_by.map((u) => <span className="tag" key={u.target}>{u.layer || u.target}</span>)
                    : <span className="muted small">{c['shelf.unused']}</span>}
                </div>
                {t.commands.length > 0 && (
                  <div className="cfg-code">{t.commands.map((cmd) => <div key={cmd} className="mono small">{cmd}</div>)}</div>
                )}
                {t.ref && <div className="cfg-code mono small">ref: {t.ref}</div>}
                <div className="cfg-entry-btns">
                  <button className="tf-btn mini" onClick={() => openTool(t)}>{c['shelf.edit']}</button>
                  <button className="tf-btn mini danger" disabled={busy || t.used_by.length > 0}
                    title={t.used_by.length ? c['shelf.deleteInUse'] : c['shelf.deleteTitle']}
                    onClick={() => deleteTool(t)}>{c['shelf.delete']}</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {skillView && (
        <div className="modal-mask" onClick={() => setSkillView(null)}>
          <div className="cfg-viewer" onClick={(e) => e.stopPropagation()}>
            <div className="tf-head">
              <h2>{skillView.name}</h2>
              <button className="tf-close" onClick={() => setSkillView(null)}>{c['btn.close']}</button>
            </div>
            <div className="cfg-tags" style={{ marginBottom: 8 }}>
              <span className={'cfg-badge' + (skillView.generated ? ' gen' : '')}>{skillView.generated ? c['shelf.generated'] : c['shelf.handwritten']}</span>
              {skillView.used_by.map((u) => <span className="tag" key={u.target}>{u.name || u.target}</span>)}
            </div>
            <p className="cfg-lede" style={{ margin: '0 0 10px' }}>{skillView.description}</p>
            <div className="cfg-hint">
              {skillView.generated
                ? <>{c['shelf.sourcePrefix']}<code>{skillView.source}</code>{c['shelf.sourceMid']}<code>python3 platform/tools/bind_hosts.py</code>{c['shelf.readOnly']}</>
                : <>{c['shelf.handwrittenPrefix']}<code>.agents/skills/{skillView.dir}/SKILL.md</code>{c['shelf.handwrittenTail']}</>}
            </div>
            <pre className="cfg-pre" style={{ marginTop: 10 }}>{skillView.body}</pre>
          </div>
        </div>
      )}

      {toolDraft && (
        <div className="modal-mask" onClick={() => setToolDraft(null)}>
          <div className="task-form" onClick={(e) => e.stopPropagation()}>
            <div className="tf-head">
              <h2>{editingName ? fill(c['shelf.editTool'], { name: editingName }) : c['shelf.newTool']}</h2>
              <button className="tf-close" onClick={() => setToolDraft(null)}>{c['btn.close']}</button>
            </div>
            <p className="tf-sub">{c['shelf.modalLead']}</p>
            <div className="cfg-form">
              <div className="cfg-two">
                <label>{c['shelf.formName']}
                  <input className="mono" value={toolDraft.name} disabled={!!editingName}
                    placeholder={c['shelf.formNamePlaceholder']} onChange={(e) => setToolDraft({ ...toolDraft, name: e.target.value })} />
                </label>
                <label>{c['shelf.formPurpose']}
                  <input value={toolDraft.what} placeholder={c['shelf.formPurposePlaceholder']}
                    onChange={(e) => setToolDraft({ ...toolDraft, what: e.target.value })} />
                </label>
              </div>
              <label>{c['shelf.formCommands']}
                <textarea className="mono" rows={4} value={toolDraft.commands}
                  placeholder={'python3 platform/tools/wf.py guide'}
                  onChange={(e) => setToolDraft({ ...toolDraft, commands: e.target.value })} />
              </label>
              <label>{c['shelf.formRef']}
                <input value={toolDraft.ref} placeholder={c['shelf.formRefPlaceholder']}
                  onChange={(e) => setToolDraft({ ...toolDraft, ref: e.target.value })} />
              </label>
              <div className="form-btns">
                <button className="tf-btn primary" disabled={busy} onClick={saveTool}>{busy ? c['btn.saving'] : c['shelf.save']}</button>
                <button className="tf-btn" onClick={() => setToolDraft(null)}>{c['btn.cancel']}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
