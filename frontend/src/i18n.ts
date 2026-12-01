import { useCallback, useSyncExternalStore } from 'react'

export type Lang = 'zh' | 'en'
export const LANG_KEY = 'okcomputer.lang'

let cached: Lang = (() => {
  try {
    const v = localStorage.getItem(LANG_KEY)
    return v === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
})()

const listeners = new Set<() => void>()

function applyDocument(lang: Lang) {
  try {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
    document.title = lang === 'en' ? 'Microarchitecture Hybrid Simulation Workbench' : '微架构混合仿真研究工作台'
  } catch {
    // SSR / test environment
  }
}

function emit() {
  try {
    const v = localStorage.getItem(LANG_KEY)
    cached = v === 'en' ? 'en' : 'zh'
  } catch {
    cached = 'zh'
  }
  applyDocument(cached)
  listeners.forEach((l) => l())
}

window.addEventListener('storage', (e) => {
  if (e.key === LANG_KEY) emit()
})

applyDocument(cached)

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useLang(): [Lang, (lang: Lang) => void] {
  const lang = useSyncExternalStore(subscribe, () => cached, () => cached)
  const setLang = useCallback((next: Lang) => {
    try {
      localStorage.setItem(LANG_KEY, next)
    } catch {
      // session-only
    }
    emit()
    // Server-rendered guide/card prose is language-specific; reload so every page refetches it.
    try {
      window.location.reload()
    } catch {
      // test environment
    }
  }, [])
  return [lang, setLang]
}

export function t(key: string, lang: Lang = cached): string {
  return MESSAGES[lang][key] ?? MESSAGES.zh[key] ?? key
}

export function getLang(): Lang {
  return cached
}

export const MESSAGES: Record<Lang, Record<string, string>> = {
  zh: {
    'nav.dashboard': '研究总览',
    'nav.flow': '流程编排',
    'nav.evidence': '证据与回溯',
    'nav.evolution': '演进中心',
    'nav.agents': 'Agent 管理',
    'nav.shelf': '技能与工具',
    'nav.templates': '编排配置',
    'brand.sub': '微架构混合仿真研究工作台',
    'topbar.title': '通用微架构混合仿真 Agent 工作流',
    'topbar.operator': '操作人',
    'topbar.operatorPlaceholder': '填你的名字',
    'topbar.operatorHint': '写操作以这个身份记入证据图与生命周期历史；批准、记决定、封板都以它署名',
    'badge.connecting': '连接中…',
    'badge.down': '后端未连接',
    'badge.isolated': '隔离副本',
    'badge.real': '真实 store',
    'sidebar.store': 'store：{root}',
    'sidebar.backend': '接 wf.py 后端',
    'job.running': '作业运行中',
    'lang.label': '语言',
    'state.未开始': '未开始',
    'state.进行中': '进行中',
    'state.待人决定': '待人决定',
    'state.未验证': '未验证',
    'state.有问题': '有问题',
    'state.核对通过': '核对通过',
    'state.已作废': '已作废',
    'state.meaning.未开始': '这一层还没有产出',
    'state.meaning.进行中': '有产出了，还没核对通过',
    'state.meaning.待人决定': '需要你签字或做决定，做完才能交给下游',
    'state.meaning.未验证': '缺验证：没有通过的测试，或核对之后内容又改过',
    'state.meaning.有问题': '核对没通过，原因写在核对回执里',
    'state.meaning.核对通过': '平台的核对项全过；不等于结论内容已被证实',
    'state.meaning.已作废': '这一层的结论作废，不再传给下游',
    'state.legend': '状态词是什么意思',
    'task.draft': '章程待批',
    'task.active': '进行中',
    'task.sealed': '已封板',
    'task.aborted': '已终止',
    'iter.draft': '待批',
    'iter.active': '进行中',
    'iter.sealed': '已结束',
    'iter.aborted': '已终止',
    'truth.observed': '实测',
    'truth.deduced': '推断',
    'truth.assumed': '拍定',
    'frame.F0': '仿真器默认参数（未校准）',
    'frame.F1': '契约拍定参数',
    'frame.F2': 'RTL 实测背书',
    'frame.F3': '解析模型推导',
    'common.loading': '加载中…',
    'common.loadFailed': '加载失败：{error}',
    'common.approved': '批准',
    'common.rejected': '驳回',
    'common.decision': '决定',
    'common.none': '（没有写一句话结论）',
  },
  en: {
    'nav.dashboard': 'Overview',
    'nav.flow': 'Flow',
    'nav.evidence': 'Evidence',
    'nav.evolution': 'Evolution',
    'nav.agents': 'Agents',
    'nav.shelf': 'Skills & Tools',
    'nav.templates': 'Templates',
    'brand.sub': 'Microarchitecture hybrid-simulation research workbench',
    'topbar.title': 'General microarchitecture hybrid-simulation agent workflow',
    'topbar.operator': 'Operator',
    'topbar.operatorPlaceholder': 'Your name',
    'topbar.operatorHint': 'Writes are attributed to this identity in the evidence graph and lifecycle history; approvals and decisions use the same signature',
    'badge.connecting': 'Connecting…',
    'badge.down': 'Backend offline',
    'badge.isolated': 'Isolated copy',
    'badge.real': 'Real store',
    'sidebar.store': 'store: {root}',
    'sidebar.backend': 'wf.py backend',
    'job.running': 'Job running',
    'lang.label': 'Language',
    'state.未开始': 'Not started',
    'state.进行中': 'Running',
    'state.待人决定': 'Needs decision',
    'state.未验证': 'Unverified',
    'state.有问题': 'Failed',
    'state.核对通过': 'Verified',
    'state.已作废': 'Invalidated',
    'state.meaning.未开始': 'This layer has no output yet',
    'state.meaning.进行中': 'Output exists but the gate has not passed',
    'state.meaning.待人决定': 'A human signature or decision is required before downstream',
    'state.meaning.未验证': 'Verification is missing: no passing test, or content changed after the gate',
    'state.meaning.有问题': 'The gate failed; see the check details',
    'state.meaning.核对通过': 'All platform checks passed; this does not prove the conclusion itself',
    'state.meaning.已作废': 'This layer\'s conclusions are invalidated and no longer flow downstream',
    'state.legend': 'What do the state words mean?',
    'task.draft': 'Charter pending',
    'task.active': 'Active',
    'task.sealed': 'Sealed',
    'task.aborted': 'Aborted',
    'iter.draft': 'Pending',
    'iter.active': 'Active',
    'iter.sealed': 'Ended',
    'iter.aborted': 'Aborted',
    'truth.observed': 'observed',
    'truth.deduced': 'deduced',
    'truth.assumed': 'assumed',
    'frame.F0': 'simulator defaults (uncalibrated)',
    'frame.F1': 'contract-assumed',
    'frame.F2': 'measured RTL',
    'frame.F3': 'analytical model',
    'common.loading': 'Loading…',
    'common.loadFailed': 'Load failed: {error}',
    'common.approved': 'approved',
    'common.rejected': 'rejected',
    'common.decision': 'decision',
    'common.none': '(no one-line conclusion)',
  },
}

export function stateLabel(word: string, lang: Lang = cached): string {
  return t(`state.${word}`, lang)
}

export function stateMeaning(word: string, lang: Lang = cached): string {
  return t(`state.meaning.${word}`, lang)
}
