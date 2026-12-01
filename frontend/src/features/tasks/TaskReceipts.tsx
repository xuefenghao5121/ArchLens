import { useState } from 'react'
import { fmtTime, receiptAction } from '../../status'
import type { TaskReceipt } from '../../types'
import { t as tr, useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/dashboardFlow'
import { actionError, useAction } from '../shared/useAction'
import { useOperator } from './useOperator'

/** 任务级的决定回执：章程、开某一轮、结束某一轮、封板——谁 · 何时 · 决定了什么。
 *  待人决定的事项可以直接批准或驳回（署名 = 操作人）。 */
export default function TaskReceipts({ receipts }: { receipts: TaskReceipt[] }) {
  const [lang] = useLang()
  const c = COPY[lang]
  const [agent] = useOperator()
  const { run, busy } = useAction()
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [approving, setApproving] = useState<string | null>(null)
  const [approveNote, setApproveNote] = useState('')
  const [error, setError] = useState('')

  const approve = async (r: TaskReceipt) => {
    setError('')
    if (!agent.trim()) return setError(c['rc.needAgentApprove'])
    if (!approveNote.trim()) return setError(c['rc.approveNoteRequired'])
    const resp = await run({ action: 'approve', dec: r.decision_id, as: agent.trim(), agent: agent.trim(), note: approveNote.trim() })
    if (!resp.ok) setError(actionError(resp))
    else { setApproving(null); setApproveNote('') }
  }
  const reject = async (r: TaskReceipt) => {
    setError('')
    if (!reason.trim()) return setError(c['rc.rejectReasonRequired'])
    if (!agent.trim()) return setError(c['rc.needAgentReject'])
    const resp = await run({ action: 'reject', dec: r.decision_id, reason: reason.trim(), as: agent.trim(), agent: agent.trim() })
    if (!resp.ok) setError(actionError(resp))
    else { setRejecting(null); setReason('') }
  }

  if (!receipts.length) return <div className="muted small">{c['rc.noRecord']}</div>
  // 一句话结论常常已经以「开迭代 2：」开头：这时不再重复写类别
  const kindOf = (r: TaskReceipt) => (r.kind && !r.summary.startsWith(r.kind) ? `${r.kind} · ` : '')
  return (
    <div className="receipts">
      {receipts.map((r) => (
        <div key={r.decision_id} className={'receipt ' + (r.pending ? 'pending' : 'signed')}>
          {r.pending ? (
            <>
              <span className="receipt-kind">{kindOf(r)}</span>{fill(c['rc.pending'], { summary: r.summary || tr('common.none', lang) })}
              <span className="receipt-btns">
                <button className="tf-btn mini" disabled={busy}
                  onClick={() => { setApproving(r.decision_id); setApproveNote(''); setError('') }}>{c['rc.approve']}</button>
                <button className="tf-btn mini danger" disabled={busy} onClick={() => { setRejecting(r.decision_id); setReason(''); setError('') }}>{c['rc.reject']}</button>
              </span>
              {approving === r.decision_id && (
                <div className="inline-form">
                  <label>{c['rc.approveNoteLabel']}
                    <input value={approveNote} placeholder={c['rc.approveNotePlaceholder']}
                      onChange={(e) => setApproveNote(e.target.value)} />
                  </label>
                  <div className="form-btns">
                    <button className="tf-btn mini primary" disabled={busy} onClick={() => approve(r)}>{c['rc.confirmApprove']}</button>
                    <button className="tf-btn mini" onClick={() => setApproving(null)}>{c['common.cancel']}</button>
                  </div>
                </div>
              )}
              {rejecting === r.decision_id && (
                <div className="inline-form">
                  <label>{c['rc.rejectReasonLabel']}
                    <input value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                  <div className="form-btns">
                    <button className="tf-btn mini danger" disabled={busy} onClick={() => reject(r)}>{c['rc.confirmReject']}</button>
                    <button className="tf-btn mini" onClick={() => setRejecting(null)}>{c['common.cancel']}</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <span className="receipt-at">{fmtTime(r.at)}</span>
              <span className="receipt-by">{r.by}</span>
              {kindOf(r)}{receiptAction(r, lang)}
              {r.outcome && (r.note
                ? <span className="receipt-note">{r.outcome === '驳回' ? c['rc.reasonPrefix'] : c['rc.notePrefix']}{r.note}</span>
                : <span className="receipt-flags">{r.outcome === '驳回' ? c['rc.noReason'] : c['rc.noNote']}</span>)}
            </>
          )}
        </div>
      ))}
      {error && <div className="form-error">{error}</div>}
    </div>
  )
}
