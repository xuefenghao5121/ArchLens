import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { BenchmarkCase, BenchmarkInfo } from '../../types'
import { useLang } from '../../i18n'
import { COPY, fill } from '../../i18n/configPages'
import { PageErr, PageLoad } from '../shared/ui'
import './benchmarks.css'

/** Benchmark：每份 benchmark 是什么、agent 看什么、怎么判、哪些案例已经被看过。
 *  这一版只登记与展示——判分材料目前 agent 仍可读取，页面上如实写着。 */
export default function BenchmarksPage() {
  const [lang] = useLang()
  const c = COPY[lang]
  const { data, isError, error } = useQuery({ queryKey: ['benchmarks'], queryFn: api.benchmarks })
  const [picked, setPicked] = useState<string>('')
  const [seen, setSeen] = useState<'all' | 'unseen' | 'seen'>('all')
  const [disc, setDisc] = useState('all')
  const detailQ = useQuery({
    queryKey: ['benchmark', picked],
    queryFn: () => api.benchmark(picked),
    enabled: !!picked,
  })

  if (isError) return <PageErr error={error} />
  if (!data) return <PageLoad />

  const name = (b: BenchmarkInfo) => b.name

  return (
    <div className="bmp">
      <div className="page-head">
        <div>
          <h1>Benchmark</h1>
          <p className="page-sub">{c['bmp.lede']}</p>
        </div>
      </div>

      {data.length === 0 && <div className="muted small">{c['bmp.empty']}<code>wf bench-import --descriptor</code>{c['bmp.emptyTail']}</div>}

      <div className="bmp-grid">
        {data.map((b) => (
          <button key={name(b)} type="button" className={'bmp-card' + (picked === name(b) ? ' on' : '')}
            onClick={() => setPicked(name(b))}>
            <h3>
              <span className="mono">{b.name}</span>
              {b.superseded_by && <span className="cfg-badge">{fill(c['bmp.superseded'], { id: b.superseded_by })}</span>}
            </h3>
            <div className="bmp-badges">
              <span className={'bmp-form ' + b.form}>{b.form === 'undeclared' ? c['bmp.form.undeclared'] : formLabel(b.form, c)}</span>
              {b.language && <span className="cfg-badge">{langLabel(b.language, c)}</span>}
              {b.oracle && <span className="cfg-badge">{b.oracle}</span>}
            </div>
            <div className="cfg-meta">
              {b.kind && <span>{b.kind}</span>}
            </div>
            <div className="cfg-meta">
              {!!b.cases_count && <span>{fill(c['bmp.count.cases'], { n: b.cases_count })}</span>}
              {!!b.exposed_count && <span>{fill(c['bmp.count.seen'], { n: b.exposed_count })}</span>}
              {!!b.hidden_count && <span>{fill(c['bmp.count.hidden'], { n: b.hidden_count })}</span>}
              {!!b.unclassified_count && <span className="warn">{fill(c['bmp.count.unclassified'], { n: b.unclassified_count })}</span>}
            </div>
            {b.form === 'undeclared'
              ? <div className="bmp-complete"><span className="bmp-check bad">{c['bmp.noDescriptorBadge']}</span></div>
              : <div className="bmp-complete">
                <Check ok={b.has_build} label={c['bmp.check.build']} />
                <Check ok={b.has_run} label={c['bmp.check.run']} />
                <Check ok={!!b.oracle} label={c['bmp.check.oracle']} />
                <Check ok={b.has_metrics} label={c['bmp.check.metrics']} />
              </div>}
          </button>
        ))}
      </div>

      {picked && (
        detailQ.isError ? <PageErr error={detailQ.error} />
          : !detailQ.data ? <PageLoad text={c['bmp.detailLoading']} />
            : <BenchmarkDetailView d={detailQ.data} seen={seen} setSeen={setSeen} disc={disc} setDisc={setDisc} />
      )}
    </div>
  )
}

function Check({ ok, label }: { ok?: boolean | null; label: string }) {
  const [lang] = useLang()
  const c = COPY[lang]
  if (ok == null) return <span className="bmp-check na">{fill(c['bmp.check.notRequired'], { label })}</span>
  return <span className={'bmp-check ' + (ok ? 'ok' : 'bad')}>{ok ? '✓' : '✗'} {label}</span>
}

function formLabel(f: string, c: Record<string, string>) {
  return c[`bmp.form.${f}`] || f
}
function langLabel(l: string, c: Record<string, string>) {
  return c[`bmp.lang.${l}`] || l
}
function discLabel(l: string, c: Record<string, string>) {
  return c[`bmp.disc.${l}`] || l
}

function BenchmarkDetailView({ d, seen, setSeen, disc, setDisc }: {
  d: import('../../types').BenchmarkDetail
  seen: 'all' | 'unseen' | 'seen'; setSeen: (v: 'all' | 'unseen' | 'seen') => void
  disc: string; setDisc: (v: string) => void
}) {
  const [lang] = useLang()
  const c = COPY[lang]
  const b = d.benchmark
  const cases = useMemo(() => d.cases.filter((x) => {
    const isSeen = !!(x.exposure?.seen)
    if (seen === 'seen' && !isSeen) return false
    if (seen === 'unseen' && isSeen) return false
    if (disc !== 'all' && (x.scoring?.discrimination ?? 'unknown') !== disc) return false
    return true
  }), [d.cases, seen, disc])
  const desc = d.descriptor as Record<string, unknown> | null
  return (
    <section className="bmp-detail">
      <div className="bmp-detail-head">
        <h2><span className="mono">{b.name}</span></h2>
        <div className="cfg-meta">
          {b.root && <span className="mono">{b.root}</span>}
          {b.frames?.length ? <span>{fill(c['bmp.frames'], { list: b.frames.join(' / ') })}</span> : null}
        </div>
      </div>

      {!desc ? (
        <div className="bmp-warn">
          {c['bmp.warnLead']}<code>benchmark.json</code>{c['bmp.warnMid']}<code>wf bench-check</code>{c['bmp.warnTail']}
        </div>
      ) : (
        <>
          <div className="bmp-sent">
            <div><b>{c['bmp.sec.what']}</b>{String(desc.summary || desc.title || '—')}</div>
            <div><b>{c['bmp.sec.form']}</b>{formLabel(String(desc.form || b.form), c)}{c['bmp.dash']}{formWhat(String(desc.form || b.form), c)}</div>
            <div><b>{c['bmp.sec.language']}</b>{langLabel(String(desc.language || b.language || '—'), c)}</div>
            {!!desc.oracle && typeof desc.oracle === 'object' && (
              <div><b>{c['bmp.sec.oracle']}</b>{String((desc.oracle as Record<string, unknown>).kind)}{c['bmp.dash']}{String((desc.oracle as Record<string, unknown>).spec)}</div>
            )}
            {!!desc.build && typeof desc.build === 'object' && (
              <div><b>{c['bmp.sec.build']}</b><span className="mono">{String((desc.build as Record<string, unknown>).cmd)}</span></div>
            )}
            {!!desc.run && typeof desc.run === 'object' && (
              <div><b>{c['bmp.sec.run']}</b><span className="mono">{String((desc.run as Record<string, unknown>).cmd_template)}</span></div>
            )}
          </div>

          <div className="bmp-cols">
            <div>
              <div className="block-k">{fill(c['bmp.visible'], { n: d.classification.counts.inputs ?? 0 })}</div>
              <div className="bmp-files">
                {d.classification.inputs.slice(0, 80).map((x) => (
                  <div key={String(x.path)} className="mono small">{String(x.path)}</div>
                ))}
                {(d.classification.counts.inputs ?? 0) > 80 && <div className="muted small">{fill(c['bmp.moreFiles'], { n: (d.classification.counts.inputs ?? 0) - 80 })}</div>}
              </div>
            </div>
            <div>
              <div className="block-k">{fill(c['bmp.hidden'], { n: d.classification.counts.hidden ?? 0 })}</div>
              <div className="bmp-files">
                {d.classification.hidden.slice(0, 80).map((x) => (
                  <div key={String(x.path)} className="mono small warn">{String(x.path)}</div>
                ))}
                {(d.classification.counts.hidden ?? 0) > 80 && <div className="muted small">{fill(c['bmp.moreFiles'], { n: (d.classification.counts.hidden ?? 0) - 80 })}</div>}
              </div>
            </div>
          </div>
          <div className="bmp-isolation">{d.isolation}</div>
        </>
      )}

      {d.cases.length > 0 && (
        <div className="bmp-cases">
          <div className="bmp-cases-head">
            <strong>{fill(c['bmp.cases'], { n: d.cases.length })}</strong>
            <span className="muted small">{fill(c['bmp.caseSummary'], { seen: d.case_summary.seen, defect: d.case_summary.defect })}</span>
            <span className="bmp-filters">
              <select value={seen} onChange={(e) => setSeen(e.target.value as typeof seen)}>
                <option value="all">{c['bmp.filter.all']}</option>
                <option value="unseen">{c['bmp.filter.unseen']}</option>
                <option value="seen">{c['bmp.filter.seen']}</option>
              </select>
              <select value={disc} onChange={(e) => setDisc(e.target.value)}>
                <option value="all">{c['bmp.discFilter.all']}</option>
                <option value="proven">{c['bmp.discFilter.proven']}</option>
                <option value="weak">{c['bmp.discFilter.weak']}</option>
                <option value="limited">{c['bmp.discFilter.limited']}</option>
                <option value="unknown">{c['bmp.discFilter.unknown']}</option>
              </select>
            </span>
          </div>
          <div className="bmp-table">
            <div className="bmp-tr head">
              <span>{c['bmp.th.case']}</span><span>{c['bmp.th.difficulty']}</span><span>{c['bmp.th.scoring']}</span><span>{c['bmp.th.seen']}</span><span>{c['bmp.th.files']}</span>
            </div>
            {cases.slice(0, 300).map((x) => <CaseRow key={x.id} item={x} />)}
          </div>
          {cases.length > 300 && <div className="muted small">{fill(c['bmp.truncated'], { n: cases.length })}</div>}
          {cases.length === 0 && <div className="muted small">{c['bmp.noMatches']}</div>}
        </div>
      )}
    </section>
  )
}

function CaseRow({ item }: { item: BenchmarkCase }) {
  const [lang] = useLang()
  const c = COPY[lang]
  return (
    <div className="bmp-tr">
      <span>
        <span className="mono">{item.id}</span>
        {item.defect && <span className="bmp-defect" title={item.defect}>{c['bmp.defect']}</span>}
      </span>
      <span className="muted">{item.difficulty || '—'}</span>
      <span className={(item.scoring?.discrimination === 'proven' ? 'ok' : 'muted')}>
        {discLabel(item.scoring?.discrimination || 'unknown', c)}
      </span>
      <span className={item.exposure?.seen ? 'warn' : 'muted'}>
        {item.exposure?.seen ? fill(c['bmp.seenYes'], { n: (item.exposure.why || []).length }) : c['bmp.seenNo']}
      </span>
      <span className="muted">{item.inputs?.length ?? 0} / {item.hidden?.length ?? 0}</span>
    </div>
  )
}

function formWhat(f: string, c: Record<string, string>) {
  return c[`bmp.formWhat.${f}`] || ''
}
