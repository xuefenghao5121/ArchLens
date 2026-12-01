import type { EvidenceLine, Give, GiveKind } from '../../types'
import { getLang } from '../../i18n'

/** 测试结果的人读说法 */
export const VERDICT_WORD: Record<string, string> = {
  pass: '通过', fail: '未通过', unresolved: '不确定', not_applicable: '不适用',
}
const VERDICT_WORD_EN: Record<string, string> = {
  pass: 'pass', fail: 'fail', unresolved: 'unresolved', not_applicable: 'n/a',
}
export const verdictWord = (v?: string) => {
  const en = getLang() === 'en'
  return (en ? VERDICT_WORD_EN : VERDICT_WORD)[v ?? ''] ?? v ?? '—'
}

export const GIVE_KIND_LABEL: Record<GiveKind, string> = {
  root_cause: '根因/机制',
  measurement: '实测证据',
  exclusion: '排除项',
  scope: '适用边界',
  decision: '决定/建议',
  other: '其他结论',
}
const GIVE_KIND_LABEL_EN: Record<GiveKind, string> = {
  root_cause: 'root cause / mechanism',
  measurement: 'measured evidence',
  exclusion: 'exclusion',
  scope: 'scope',
  decision: 'decision / recommendation',
  other: 'other',
}
export function giveKindLabel(kind: GiveKind, lang: 'zh' | 'en' = getLang()): string {
  return (lang === 'en' ? GIVE_KIND_LABEL_EN : GIVE_KIND_LABEL)[kind] ?? kind
}

/** 结论类型：优先用接口卡 kind；旧包/未标注时按文字推断，便于分组展示。 */
export function giveKind(g: Give): GiveKind {
  if (g.kind && g.kind in GIVE_KIND_LABEL) return g.kind
  const t = g.text || ''
  if (/根因|原因|机制|判定|缺陷|根因定位/.test(t)) return 'root_cause'
  if (/替代解释|不是来自|非来自|^排除|排除项/.test(t)) return 'exclusion'
  if (/实测|对拍|验证|通过|结果|EQUIV|差异|测量/.test(t)) return 'measurement'
  if (/边界|范围|限于|其它输入|其他输入|适用/.test(t)) return 'scope'
  if (/决定|建议|选择|方案|推荐/.test(t)) return 'decision'
  return 'other'
}
const basename = (p?: string) => (p ? p.split('/').pop() ?? p : '')
/** 包号只显示层号，避免在结论行里铺一长串 PKG-... */
export const pkgShort = (p?: string) => (p ? p.replace(/^PKG-(L\d+)-.*$/, '$1') : '')

/** 交付来源的人读一句话。与后端 origin_text 同一措辞；pathShown 是页面上已显示过的路径，相同就不再重复。 */
export function originText(o: EvidenceLine['origin'], pathShown?: string): string {
  if (!o?.kind) return ''
  if (o.note) return o.note
  const en = getLang() === 'en'
  const at = o.at ?? ''
  const path = o.path ?? ''
  const where = !at ? ''
    : (en
      ? (!path || path === pathShown) ? ` (content registered at ${at})` : ` (content registered as ${path} at ${at})`
      : (!path || path === pathShown) ? `（该内容 ${at} 已登记）` : `（该内容 ${at} 已登记为 ${path}）`)
  if (o.kind === 'own') return en ? `First registered during this layer${where}` : `本层工作期间首次登记的内容${where}`
  const head = (en ? {
    upstream: 'Same content as the registered upstream file',
    input: 'Same content as the input file',
    preexisting: 'Registered before this package existed',
  } : {
    upstream: '与上游登记的文件内容相同', input: '与输入文件内容相同',
    preexisting: '本包建立前就已登记的内容',
  })[o.kind]
  return en ? `${head}${where} — this layer produced no new content` : `${head}${where}——本层没有产生新的内容`
}

/** 一条测试比的是什么，写成一句话。没记录就如实说没记录。 */
export function comparisonText(e: EvidenceLine): string {
  const c = e.comparison
  const en = getLang() === 'en'
  let s: string
  if (c && (c.under_test || c.reference)) {
    s = en
      ? `Compare "${c.under_test || '(under-test not recorded)'}" with "${c.reference || '(reference not recorded)'}"`
      : `拿「${c.under_test || '（未写被测对象）'}」和「${c.reference || '（未写参照）'}」比`
    if (c.stimulus) s += en ? `, stimulus: ${c.stimulus}` : `，激励：${c.stimulus}`
  } else {
    s = en ? 'No comparison recorded (what is compared with what)' : '比较对象没有记录（拿什么和什么比）'
  }
  s += e.control ? (en ? `; control: ${e.control}` : `；对照组：${e.control}`) : (en ? '; control: not recorded' : '；对照组：未记录')
  if (e.intervention) s += en ? `; intervention: ${e.intervention}` : `；干预：${e.intervention}`
  return s
}

/** 结论行里的短标记：比的是什么没记录时，让人一眼看到 */
export const comparisonFlag = (e: EvidenceLine) =>
  e.comparison && (e.comparison.under_test || e.comparison.reference) ? ''
    : (getLang() === 'en' ? ' · comparison not recorded' : ' · 比的是什么没记录')

/** 工件类型的人话；文件名能更具体说明用途时优先用文件名判断。 */
export function artifactPurpose(type?: string, path?: string): string {
  const en = getLang() === 'en'
  const n = basename(path).toLowerCase()
  if (n.includes('drive') || n.includes('stimulus') || n.includes('tb_')) return en ? 'test input / directed stimulus' : '测试输入/定向激励'
  if (n.includes('base_src') || n.includes('golden')) return en ? 'observed RTL baseline' : '被观测的 RTL 基线'
  if (n.includes('issue')) return en ? 'issue record' : '问题记录'
  const map: Record<string, string> = en ? {
    rtl_source: 'RTL source observed/modified', kernel: 'source/kernel', test_artifact: 'test input / directed stimulus',
    stimulus: 'test input / directed stimulus', report: 'issue record / report', spec_doc: 'specification / documentation',
    data: 'baseline / measurement data', stats: 'statistics', log: 'run log', script: 'reproduction script',
    config: 'configuration', environment: 'environment record', binary: 'binary artifact', manifest: 'manifest', other: 'registered artifact',
  } : {
    rtl_source: '被观测/修改的 RTL 源', kernel: '源文件/内核', test_artifact: '测试输入/定向激励',
    stimulus: '测试输入/定向激励', report: '问题记录/报告', spec_doc: '规格/说明文档',
    data: '基线/测量数据', stats: '统计结果', log: '运行日志', script: '复现脚本',
    config: '配置', environment: '环境记录', binary: '二进制产物', manifest: '清单', other: '登记工件',
  }
  return map[type ?? ''] ?? (type || (en ? 'registered artifact' : '登记工件'))
}

/** 一条交给下游的结论：编号、真值、基架、正文；它引用的证据跟在后面。层详情与证据页共用。 */
export function GiveRow({ g, ev, truth, frames, idx, onOpenArtifact }: {
  g: Give
  ev: Map<string, EvidenceLine>
  truth: Record<string, string>
  frames: Record<string, string>
  idx?: number
  onOpenArtifact?: (id: string) => void
}) {
  const en = getLang() === 'en'
  return (
    <div className="give">
      <span className="give-id" title={en ? `Downstream reference ID: ${g.id}` : `下游引用编号：${g.id}`}>
        {idx != null ? (en ? `Conclusion ${idx + 1}` : `结论 ${idx + 1}`) : g.id}
        {idx != null && <span className="give-sid">{g.id}</span>}
        <span className="tags">
          <span className={`tag ${g.truth}`}>{truth[g.truth] ?? g.truth}</span>
          {g.frame && <span className="tag" title={frames[g.frame]}>{g.frame}</span>}
        </span>
      </span>
      <div className="give-text">
        {g.text}
        {g.source && <span className="give-src">{en ? ` [from ${g.source}]` : `　［摘自 ${g.source}］`}</span>}
        {g.evidence.length > 0 && (
          <div className="give-ev">
            {g.evidence.map((id) => {
              const e = ev.get(id)
              if (!e) return <span key={id} className="give-ev-item">{id}{en ? ' (not registered)' : '（不在登记册）'}</span>
              if (e.kind === 'artifact' && onOpenArtifact) {
                return (
                  <button key={id} type="button" className="give-ev-item give-ev-open"
                    title={en ? 'Open/review this artifact in the workbench' : '在工作台打开/审核这个工件'}
                    onClick={() => onOpenArtifact(id)}>
                    {en ? 'artifact' : '工件'} {basename(e.path) || id} ({artifactPurpose(e.artifact_type, e.path)})
                  </button>
                )
              }
              return (
                <span key={id} className="give-ev-item">
                  {e.kind === 'test'
                    ? (en
                      ? `${e.package_ref ? `from ${pkgShort(e.package_ref)} · ` : ''}test "${e.title}": ${verdictWord(e.verdict)} (${e.strength ?? '—'})${comparisonFlag(e)}`
                      : `${e.package_ref ? `来自 ${pkgShort(e.package_ref)} · ` : ''}测试「${e.title}」：${verdictWord(e.verdict)}（${e.strength ?? '—'}）${comparisonFlag(e)}`)
                    : (en
                      ? `artifact ${basename(e.path) || id} (${artifactPurpose(e.artifact_type, e.path)}, hash ${e.hash ?? '—'})`
                      : `工件 ${basename(e.path) || id}（${artifactPurpose(e.artifact_type, e.path)}，哈希 ${e.hash ?? '—'}）`)}
                </span>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
