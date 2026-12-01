import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { ArtifactContent } from '../../types'
import { actionError, useAction } from '../shared/useAction'
import { artifactPurpose } from '../shared/Give'
import { useOperator } from '../tasks/useOperator'
import { useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/layerDetail'

interface SaveResult {
  changed?: boolean
  artifact_id?: string
  path?: string
  message?: string
  invalidated?: string[]
  gate?: { verdict?: string; blocks?: string[]; warns?: string[] }
}

/**
 * 工件查看 / 审核 / 编辑。
 *
 * 编辑不会覆盖共享输入：平台把修改写成 designs/<pkg>/edits/… 下的新文件，登记成新 ART，
 * 再把本包对旧 ART 的引用切到新版本。旧文件、旧 ART 和旧签字都保留，gate 会重新核对。
 */
export function ArtifactViewer({ pkg, artifactId, onClose, onSaved }: {
  pkg: string
  artifactId: string
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['artifact', pkg, artifactId],
    queryFn: () => api.artifact(pkg, artifactId),
    enabled: !!pkg && !!artifactId,
  })
  const [agent] = useOperator()
  const [lang] = useLang()
  const c = COPY[lang]
  const { run, busy } = useAction()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    if (data && !editing) setDraft(data.text ?? '')
  }, [data, editing])

  const save = async () => {
    setErr('')
    if (!agent.trim()) return setErr(c['err.operatorEdit'])
    if (!draft.trim()) return setErr(c['err.emptyContent'])
    const resp = await run({
      action: 'artifact_save', pkg, artifact: artifactId,
      content: draft, base_hash: data?.content_hash, agent: agent.trim(), by: agent.trim(),
    })
    if (!resp.ok) return setErr(actionError(resp))
    const result = (resp.result ?? {}) as SaveResult
    if (result.changed === false) {
      setEditing(false)
      onSaved(c['av.unchanged'])
      return
    }
    const gate = result.gate?.verdict
      ? fill(c['av.gate'], { verdict: COPY[lang][`verdict.${result.gate.verdict}`] ?? result.gate.verdict })
      : ''
    const down = result.invalidated?.length ? fill(c['av.down'], { n: result.invalidated.length }) : ''
    onSaved(fill(c['av.saved'], { id: result.artifact_id ?? '', gate, down }))
    onClose()
  }

  const a: ArtifactContent | undefined = data
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="artifact-modal" onClick={(e) => e.stopPropagation()}>
        <div className="artifact-head">
          <div>
            <strong>{a?.title || c['av.workTitle']}</strong>
            <span className="mono artifact-id">{artifactId}</span>
          </div>
          <button className="tf-close" onClick={onClose}>{c['action.close']}</button>
        </div>

        {isLoading && <div className="muted small">{c['av.loading']}</div>}
        {error && <div className="form-error">{String((error as Error).message)}</div>}
        {a && (
          <>
            <div className="artifact-meta">
              <span className="mono">{a.path}</span>
              <span>{artifactPurpose(a.artifact_type, a.path)} · {a.artifact_type} · {a.source} · {Math.ceil(a.size / 1024)}KB</span>
              <span className="mono">sha256 {a.content_hash.slice(0, 16)}…</span>
            </div>
            {a.stale && (
              <div className="form-error">
                {fill(c['av.stale'], {
                  registered: a.registered_hash.slice(0, 16),
                  current: a.content_hash.slice(0, 16),
                })}
              </div>
            )}
            {a.binary && <div className="cfg-hint">{c['av.binary']}</div>}
            {a.truncated && <div className="cfg-hint">{c['av.truncated']}</div>}

            {editing ? (
              <>
                <textarea
                  className="artifact-editor"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                />
                <div className="artifact-edit-hint">
                  {c['av.editHintPre']}<span className="mono">designs/{pkg}/edits/…</span>{c['av.editHintPost']}
                </div>
                {err && <div className="form-error">{err}</div>}
                <div className="artifact-actions">
                  <button className="tf-btn primary mini" disabled={busy} onClick={save}>
                    {busy ? c['av.saving'] : c['av.saveNew']}
                  </button>
                  <button className="tf-btn mini" disabled={busy} onClick={() => { setEditing(false); setDraft(a.text ?? '') }}>
                    {c['av.cancelEdit']}
                  </button>
                  <button className="tf-link muted" onClick={() => refetch()}>{c['av.reload']}</button>
                </div>
              </>
            ) : (
              <>
                <pre className="artifact-text">{a.text ?? c['av.noText']}</pre>
                <div className="artifact-actions">
                  <button className="tf-btn mini" disabled={!a.editable || a.stale} onClick={() => setEditing(true)}>
                    {c['av.edit']}
                  </button>
                  <span className="muted small">
                    {a.editable && !a.stale ? c['av.editNote'] : c['av.notEditable']}
                  </span>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
