import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { t as tr, useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/configPages'
import './evolution.css'

const STATUS_COLOR: Record<string, string> = {
  champion: '#34d399', challenger: '#fbbf24', rejected: '#f87171',
  draft: '#9a9aab', evaluating: '#22d3ee', superseded: '#64748b', rolled_back: '#fb923c',
}

/** Champion/Challenger 指标并排对比（两边都是对象时逐项列，否则原样展示） */
function MetricsView({ champion, challenger }: {
  champion: Record<string, unknown> | null
  challenger: Record<string, unknown> | null
}) {
  const [lang] = useLang()
  const c = COPY[lang]
  if (!champion && !challenger) return null
  const keys = [...new Set([...Object.keys(champion ?? {}), ...Object.keys(challenger ?? {})])]
  const cell = (v: unknown) => (v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))
  return keys.length > 0 ? (
    <table className="evo-table">
      <thead><tr><th>{c['evo.metricCol']}</th><th>Champion</th><th>Challenger</th></tr></thead>
      <tbody>
        {keys.map((k) => (
          <tr key={k}>
            <td>{k}</td>
            <td>{cell((champion ?? {})[k])}</td>
            <td>{cell((challenger ?? {})[k])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : (
    <div className="evo-metrics mono">Champion: {JSON.stringify(champion)} · Challenger: {JSON.stringify(challenger)}</div>
  )
}

export default function Evolution() {
  const [lang] = useLang()
  const c = COPY[lang]
  const { data, isLoading, error } = useQuery({
    queryKey: ['evo-state'],
    queryFn: () => api.evoState(),
  })

  if (isLoading) return <div className="page-load">{tr('common.loading', lang)}</div>
  if (error) return <div className="page-err">{tr('common.loadFailed', lang).replace('{error}', (error as Error).message)}</div>
  if (!data) return null

  const s = data.summary
  const lineage = data.lineage ?? []

  return (
    <div className="evo">
      <h1>{c['evo.title']}</h1>
      <p className="evo-sub">{c['evo.sub']}</p>

      <div className="metrics">
        <div className="metric"><div className="m-k">{c['evo.metricTotal']}</div><div className="m-v">{s.total}</div></div>
        <div className="metric"><div className="m-k">Champion</div><div className="m-v" style={{ color: '#34d399' }}>{s.champions}</div></div>
        <div className="metric"><div className="m-k">Challenger</div><div className="m-v" style={{ color: '#fbbf24' }}>{s.challengers}</div></div>
        <div className="metric"><div className="m-k">Rejected</div><div className="m-v" style={{ color: '#f87171' }}>{s.rejected}</div></div>
        <div className="metric"><div className="m-k">{c['evo.metricRolledBack']}</div><div className="m-v" style={{ color: '#fb923c' }}>{s.rolled_back ?? 0}</div></div>
      </div>

      <div className="evo-list">
        {data.evolutions.length === 0 && (
          <div className="page-load">{c['evo.emptyLead']}<code>wf evo-new</code>{c['evo.emptyTail']}</div>
        )}
        {data.evolutions.map((e) => {
          // 谱系：本候选取代了谁 / 被谁取代
          const replaces = lineage.filter((x) => x.from === e.candidate_id).map((x) => x.to)
          const replacedBy = lineage.filter((x) => x.to === e.candidate_id).map((x) => x.from)
          return (
            <div key={e.candidate_id} className="evo-card" style={{ borderLeftColor: STATUS_COLOR[e.status] ?? '#9a9aab' }}>
              <div className="evo-head">
                <span className="evo-status" style={{ color: STATUS_COLOR[e.status] ?? '#9a9aab' }}>{e.status}</span>
                <span className="mono">{e.candidate_id}</span>
                <span className="evo-comp">[{e.target_component}]</span>
                <span className="evo-type">{e.change_type}</span>
                {e.eval_verdict && <span className="evo-type">{fill(c['evo.eval'], { verdict: e.eval_verdict })}</span>}
              </div>
              <div className="evo-change">{e.change_set}</div>
              {e.expected_benefit && <div className="evo-benefit">{fill(c['evo.benefit'], { benefit: e.expected_benefit })}</div>}
              <MetricsView champion={e.champion_metrics} challenger={e.challenger_metrics} />
              {(replaces.length > 0 || replacedBy.length > 0) && (
                <div className="evo-lineage">
                  {replaces.length > 0 && <div>{fill(c['evo.replaces'], { list: replaces.join(c['list.sep']) })}</div>}
                  {replacedBy.length > 0 && <div>{fill(c['evo.replacedBy'], { list: replacedBy.join(c['list.sep']) })}{e.status === 'champion' ? c['evo.restored'] : ''}</div>}
                </div>
              )}
              {e.status === 'challenger' && (
                <div className="evo-cmd">{c['evo.promote']}<code>wf evo-promote --candidate {e.candidate_id}</code></div>
              )}
              {e.status === 'draft' || e.status === 'evaluating' ? (
                <div className="evo-cmd">{c['evo.evalFirst']}<code>wf evo-eval --candidate {e.candidate_id} --verdict promote --champion '…' --challenger '…'</code></div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
