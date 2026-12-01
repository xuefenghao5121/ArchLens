import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/configPages'
import { actionError, useAction } from '../shared/useAction'
import { useOperator } from '../tasks/useOperator'
import { ActionNotice, PageErr, PageLoad } from '../shared/ui'
import './config.css'

/** 运行时配置：平台自己调模型执行层 agent。密钥只落在本机 platform/runtime/config.json（0600）。 */
function RuntimeCard() {
  const [lang] = useLang()
  const c = COPY[lang]
  const { data, isError, error } = useQuery({ queryKey: ['runtime'], queryFn: api.runtime })
  const [operator] = useOperator()
  const { run, busy } = useAction()
  const [form, setForm] = useState({ base_url: '', model: '', api_key: '', api_key_env: 'RUNTIME_API_KEY', max_turns: '40', engine: 'v1' })
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (!data) return
    setForm((f) => ({
      ...f, base_url: data.config.base_url, model: data.config.model,
      api_key_env: data.config.api_key_env, max_turns: String(data.config.max_turns),
      engine: data.config.engine || 'v1',
    }))
  }, [data])

  if (isError) return <div className="cfg-section"><div className="form-error">{fill(c['agents.runtime.readFailed'], { error: (error as Error).message })}</div></div>
  if (!data) return <div className="cfg-section"><span className="muted small">{c['agents.runtime.reading']}</span></div>

  const save = async () => {
    setMsg(null)
    if (!operator.trim()) return setMsg({ kind: 'err', text: c['agents.runtime.needOperator'] })
    if (!form.base_url.trim() || !form.model.trim()) return setMsg({ kind: 'err', text: c['agents.runtime.required'] })
    const resp = await run({
      action: 'runtime_config', base_url: form.base_url.trim(), model: form.model.trim(),
      api_key: form.api_key.trim() || undefined, api_key_env: form.api_key_env.trim(),
      max_turns: Number(form.max_turns) || 40, engine: form.engine, agent: operator.trim(),
    })
    if (!resp.ok) return setMsg({ kind: 'err', text: actionError(resp) })
    setForm((f) => ({ ...f, api_key: '' }))
    setMsg({ kind: 'ok', text: c['agents.runtime.saved'] })
  }

  return (
    <div className="cfg-section">
      <div className="cfg-section-title">
        {c['agents.runtime.title']}
        <span className={'cfg-badge' + (data.config.configured ? ' gen' : '')}>
          {data.config.configured ? c['agents.runtime.configured'] : c['agents.runtime.notConfigured']}
        </span>
        <span className="muted small">{c['agents.runtime.hint']}</span>
      </div>
      <div className="cfg-meta">
        {data.config.configured
          ? <>{c['agents.runtime.model']}<span className="mono">{data.config.model}</span>{c['agents.runtime.api']}<span className="mono">{data.config.base_url}</span>{c['agents.runtime.key']}{data.config.has_key ? c['agents.runtime.keySaved'] : c['agents.runtime.keyEnv']}</>
          : <>{c['agents.runtime.unconfigured']}</>}
        {data.active_job && (
          <span>{c['agents.runtime.running']}<Link to={`/layer/${encodeURIComponent(data.active_job.package_id)}`}>{data.active_job.job_id}{fill(c['agents.runtime.job'], { id: data.active_job.package_id })}</Link></span>
        )}
      </div>
      <details open={!data.config.configured}>
        <summary className="cfg-hint">{c['agents.runtime.formTitle']}</summary>
        <div className="cfg-form" style={{ marginTop: 8 }}>
          <div className="cfg-two">
            <label>{c['agents.form.baseUrl']}
              <input className="mono" value={form.base_url} placeholder="https://api.deepseek.com/v1"
                onChange={(e) => setForm({ ...form, base_url: e.target.value })} />
            </label>
            <label>{c['agents.form.model']}
              <input className="mono" value={form.model} placeholder={c['agents.form.modelPlaceholder']}
                onChange={(e) => setForm({ ...form, model: e.target.value })} />
            </label>
          </div>
          <div className="cfg-two">
            <label>{c['agents.form.apiKey']}
              <input className="mono" type="password" value={form.api_key}
                placeholder={data.config.has_key ? c['agents.form.apiKeySavedPlaceholder'] : 'sk-…'}
                onChange={(e) => setForm({ ...form, api_key: e.target.value })} />
            </label>
            <label>{c['agents.form.keyEnv']}
              <input className="mono" value={form.api_key_env}
                onChange={(e) => setForm({ ...form, api_key_env: e.target.value })} />
            </label>
          </div>
          <div className="cfg-two">
            <label>{c['agents.form.engine']}
              <select value={form.engine} onChange={(e) => setForm({ ...form, engine: e.target.value })}>
                <option value="v1">{c['agents.form.engineV1']}</option>
                <option value="langgraph">{c['agents.form.engineLanggraph']}</option>
              </select>
            </label>
            <label>{c['agents.form.maxTurns']}
              <input type="number" min={1} max={200} value={form.max_turns}
                onChange={(e) => setForm({ ...form, max_turns: e.target.value })} />
            </label>
          </div>
          <div className="cfg-hint">
            {c['agents.hint.write']}<code>platform/runtime/config.json</code>{c['agents.hint.perm']}
            <code>RUNTIME_API_KEY</code>{c['agents.hint.override']}<code>platform/runtime/jobs/</code>{c['agents.hint.tail']}
          </div>
          {msg && <ActionNotice kind={msg.kind}>{msg.text}</ActionNotice>}
          <div className="form-btns">
            <button className="tf-btn primary" disabled={busy} onClick={save}>{busy ? c['btn.saving'] : c['agents.runtime.save']}</button>
          </div>
        </div>
      </details>
    </div>
  )
}

/** Agent 管理：每层一个定义 + 调度 agent。点进去改 frontmatter（表单）与正文。 */
export default function AgentsPage() {
  const [lang] = useLang()
  const c = COPY[lang]
  const { data, isError, error } = useQuery({ queryKey: ['agents'], queryFn: api.agents })

  if (!data && !isError) return <PageLoad />
  if (isError) return <PageErr error={error} />

  return (
    <div>
      <div className="page-head">
        <h1>{c['agents.title']}</h1>
        <span className="muted small">{c['agents.sub']}</span>
      </div>
      <RuntimeCard />
      <p className="cfg-lede">
        {c['agents.lede1']}<code>{c['agents.pathAgents']}</code>{c['agents.lede2']}
        <code>.zcode/agents/</code>{c['agents.lede3']}
      </p>
      {data.errors.length > 0 && (
        <ActionNotice kind="err">
          <strong>{c['agents.errors']}</strong>
          <ul>{data.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </ActionNotice>
      )}
      <div className="cfg-grid">
        {data.agents.map((a) => (
          <Link className="cfg-card" to={`/agents/${a.target}`} key={a.target}>
            <h3>
              <span className="cfg-badge">{a.layer}</span>
              {a.name || c['agents.unnamed']}
            </h3>
            <div className="cfg-meta">
              <span className="mono">{a.host_name}</span>
              <span>{c[`agents.role.${a.role}`] || a.role_label || a.role}</span>
            </div>
            <div className="cfg-tags">
              {a.skills.map((s) => <span className="tag" key={s}>{s}</span>)}
              {a.tools.map((t) => <span className="tag" key={t}>{t}</span>)}
            </div>
            <div className="cfg-meta" style={{ marginTop: 8 }}>
              <span>{fill(c['agents.writesCount'], { n: a.writes.length })}</span>
              <span>{fill(c['agents.mustNotCount'], { n: a.must_not.length })}</span>
              <span className="mono">{a.sha.slice(0, 10)}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
