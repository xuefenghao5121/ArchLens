import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { FlowNode, Frame, LayerCard, LayerPackageView, Truth } from '../../types'
import { FRAME_LABEL, TRUTH_LABEL, fmtTime, frameLabel, layerName, truthLabel } from '../../status'
import { useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/configPages'
import { GiveRow, comparisonText, originText, verdictWord } from '../shared/Give'
import { EmptyState, PageErr, PageLoad, StateChip, StateLegend } from '../shared/ui'
import { flowHref, layerHref, useWork } from '../tasks/useWork'
import WorkPicker from '../tasks/WorkPicker'
import './evidence.css'

/** 回溯：这一层的结论建立在谁的哪几条结论上 */
function Trace({ card, pkgOf }: { card: LayerCard; pkgOf: (id: string) => LayerPackageView | undefined }) {
  const [lang] = useLang()
  const c = COPY[lang]
  const name = (id: string) => {
    const p = pkgOf(id)
    return p ? `${p.card.layer} ${layerName(p.card.layer, lang)}` : id
  }
  const takes = card.interface.takes ?? []
  const ups = takes.length
    ? takes.map((t) => ({ id: t.from, text: fill(c['ev.traceOf'], { name: name(t.from), statement: t.statement }) }))
    : card.parents.map((id) => ({ id, text: name(id) }))
  if (!ups.length && !card.context.pulls.length) return null
  return (
    <div className="evb-trace">
      {ups.length > 0 && (
        <>
          <span className="ev-k">{fill(c['ev.traceUses'], { derived: !takes.length && card.parents_derived ? c['ev.traceDerived'] : '' })}</span>
          {ups.map((u) => (
            <Link key={u.id} to={layerHref(u.id)} className="evb-up">
              {u.text}
              {pkgOf(u.id) && <StateChip word={pkgOf(u.id)!.state} small />}
            </Link>
          ))}
        </>
      )}
      {card.context.pulls.length > 0 && (
        <>
          <span className="ev-k">{c['ev.traceAlso']}</span>
          {card.context.pulls.map((p) => (
            <Link key={p.pkg + p.at} to={layerHref(p.pkg)} className="evb-up" title={`${p.by} ${fmtTime(p.at)}`}>
              {p.pkg.replace(/^PKG-L\dd?-[^-]+-/, '')}
              <span className="muted small">{p.by} {fmtTime(p.at)}</span>
            </Link>
          ))}
        </>
      )}
    </div>
  )
}

function LayerBlock({ node, pkgOf, reusedOf, truth, frames, dead }: {
  node: FlowNode
  pkgOf: (id: string) => LayerPackageView | undefined
  reusedOf: (id: string) => string | undefined
  truth: Record<string, string>
  frames: Record<string, string>
  dead: LayerPackageView[]
}) {
  const [lang] = useLang()
  const c = COPY[lang]
  const pkgs = node.own.concat(node.reused).map(pkgOf).filter((p): p is LayerPackageView => !!p)
  const shown = new Set(pkgs.map((p) => p.package_id))
  const history = dead.filter((p) => !shown.has(p.package_id))
  return (
    <div className="evb">
      <div className="evb-head">
        <span className="evb-layer">{node.layer} {layerName(node.layer, lang)}</span>
        {pkgs.length > 0 && <StateChip word={pkgs.length === 1 ? pkgs[0].state : node.state} />}
        <span className="muted small">{pkgs[0]?.card.guide.question ?? ''}</span>
      </div>
      {pkgs.length === 0 && history.length === 0 && <div className="muted small">{c['ev.noPackage']}</div>}
      {history.length > 0 && (
        <div className="evb-history">
          {c['ev.history']}{history.map((p) => (
            <Link key={p.package_id} to={layerHref(p.package_id)}>
              {p.title || p.package_id}{c['ev.historyArchived']}
            </Link>
          ))}
        </div>
      )}
      {pkgs.map((p) => {
        const card = p.card
        if (p.state === '已作废') {
          return (
            <div key={p.package_id} className="evb-pkg invalidated">
              <div className="notice err">
                <strong>{c['ev.invalidated']}</strong>
                <div>{card.state.why}</div>
                <div>{c['ev.invalidatedBody']}</div>
              </div>
              <Link className="evb-more" to={layerHref(p.package_id)}>{c['ev.invalidatedMore']}</Link>
            </div>
          )
        }
        const ev = new Map(card.evidence.map((e) => [e.id, e]))
        return (
          <div key={p.package_id} className="evb-pkg">
            {pkgs.length > 1 && (
              <div className="evb-pkg-head">
                <StateChip word={p.state} small />
                <Link to={layerHref(p.package_id)}>{reusedOf(p.package_id) ? fill(c['ev.reused'], { id: reusedOf(p.package_id)! }) : ''}{p.title}</Link>
              </div>
            )}
            <Trace card={card} pkgOf={pkgOf} />
            <div className="block-k">{c['ev.blockGives']}</div>
            {card.interface.gives.length
              ? card.interface.gives.map((g, i) => <GiveRow key={g.id + g.text} idx={i} g={g} ev={ev} truth={truth} frames={frames} />)
              : <div className="muted small">{c['ev.noGives']}</div>}
            <div className="block-k">{c['ev.blockEvidence']}</div>
            {card.evidence.length === 0 && <div className="muted small">{c['ev.noEvidence']}</div>}
            {card.evidence.map((e) => (
              <div key={e.id} className="ev-line">
                {e.kind === 'test' ? (
                  <>
                    <div>
                      <span className="ev-k">{c['ev.test']}</span>{e.title}
                      <span className={'ev-' + (e.verdict === 'pass' ? 'pass' : 'fail')}> {verdictWord(e.verdict)}</span>
                      <span className="ev-k">{fill(c['ev.strength'], { s: e.strength ?? '' })}</span>
                    </div>
                    <div className="ev-k">
                      {e.executor ? `${e.executor} · ` : ''}{fmtTime(e.at)} · {e.id}
                      {e.for_statement && e.for_statement.length ? fill(c['ev.supports'], { list: e.for_statement.join(c['list.sep']) }) : ''}
                    </div>
                    <div className="ev-k ev-compare">{comparisonText(e)}</div>
                  </>
                ) : (
                  <>
                    <div><span className="ev-k">{c['ev.artifact']}</span><span className="mono">{e.id}</span> <span className="ev-k">{e.artifact_type}</span></div>
                    <div className="ev-k mono ev-path">{e.path || ''}</div>
                    {e.hash && <div className="ev-k">{fill(c['ev.hash'], { hash: e.hash })}{e.cited === false ? c['ev.notCited'] : ''}</div>}
                    {e.origin?.kind && e.origin.kind !== 'own' && (
                      <div className="ev-k ev-origin">{originText(e.origin, e.path)}</div>
                    )}
                  </>
                )}
              </div>
            ))}
            {card.reproduce_command && (
              <>
                <div className="block-k">{c['ev.blockRepro']}</div>
                <div className="ev-cmd">{card.reproduce_command}</div>
              </>
            )}
            <Link className="evb-more" to={layerHref(p.package_id)}>{c['ev.detail']}</Link>
          </div>
        )
      })}
    </div>
  )
}

export default function Evidence() {
  const [lang] = useLang()
  const c = COPY[lang]
  const work = useWork()
  const { state: data, task, iteration, pkgOf, reusedOf } = work
  const { data: guide } = useQuery({ queryKey: ['guide'], queryFn: api.guide })

  if (work.isLoading) return <PageLoad />
  if (work.error) return <PageErr error={work.error} />
  if (!data) return null

  const truth = guide?.truth ?? TRUTH_LABEL
  const frames = guide?.frames ?? FRAME_LABEL
  // 服务端给的标签随任务语言，不一定跟界面语言一致；显示统一走 status.ts 的 helper
  const truthText = Object.fromEntries((Object.keys(truth) as Truth[]).map((k) => [k, truthLabel(k, lang)]))
  const frameText = Object.fromEntries((Object.keys(frames) as Frame[]).map((k) => [k, frameLabel(k, lang)]))
  const nodes = iteration?.nodes ?? []
  // 同一轮里已作废的历史包：重做后它们不在这条链上，但要在证据页留一个明确的入口
  const deadByLayer = new Map<string, LayerPackageView[]>()
  for (const grp of Object.values(data.layers)) {
    for (const p of grp.packages) {
      if (p.state === '已作废' && p.card.iteration_id === iteration?.iteration_id) {
        deadByLayer.set(p.card.layer, [...(deadByLayer.get(p.card.layer) ?? []), p])
      }
    }
  }

  return (
    <div className="evp">
      <div className="page-head"><h1>{c['ev.title']}</h1></div>
      <WorkPicker
        work={work}
        right={<Link className="tf-link" to={flowHref(task?.task_id, iteration?.iteration_id)}>{c['ev.toFlow']}</Link>}
      />
      <p className="ev-intro">{c['ev.intro']}</p>

      {!task && <EmptyState title={c['ev.noTask']} />}
      {task && !iteration && (
        <EmptyState title={c['ev.benchOnlyTitle']} sub={c['ev.benchOnlySub']} />
      )}
      {iteration && nodes.length > 0 && (
        <div className="ev-chain">
          {nodes.map((n, i) => (
            <div key={n.layer}>
              {i > 0 && <div className="evb-down" aria-hidden>{c['ev.handoff']}</div>}
              <LayerBlock node={n} pkgOf={pkgOf} reusedOf={reusedOf} truth={truthText} frames={frameText}
                dead={deadByLayer.get(n.layer) ?? []} />
            </div>
          ))}
        </div>
      )}

      {/* 几个标记是什么意思 */}
      <div className="block" style={{ marginTop: 14 }}>
        <div className="block-title"><strong>{c['ev.legendTitle']}</strong></div>
        <dl className="legend-list">
          {Object.keys(truthText).map((k) => (
            <div key={k} className="legend-row">
              <dt><span className={`tag ${k}`}>{truthText[k]}</span></dt>
              <dd>{c[`ev.truth.${k}`] ?? ''}</dd>
            </div>
          ))}
          {Object.keys(frameText).map((k) => (
            <div key={k} className="legend-row">
              <dt><span className="tag">{k}</span></dt>
              <dd>{fill(c['ev.frameSource'], { x: frameText[k] })}</dd>
            </div>
          ))}
        </dl>
      </div>
      <StateLegend />
      <div className="dash-foot mono">
        {fill(c['ev.footerStore'], { x: data.store_isolated ? c['ev.footerIsolated'] : c['ev.footerReal'] })} · {data.store_root}
        {data.summary.hidden_packages > 0 ? fill(c['ev.footerHidden'], { n: data.summary.hidden_packages }) : ''}
      </div>
    </div>
  )
}
