import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useStateQuery } from '../features/shared/useAction'
import { useOperator } from '../features/tasks/useOperator'
import { t, useLang } from '../i18n'
import './app.css'

const NAV = [
  { to: '/', key: 'nav.dashboard', match: (p: string) => p === '/' || p.startsWith('/decisions') },
  { to: '/flow', key: 'nav.flow', match: (p: string) => p.startsWith('/flow') || p.startsWith('/layer') || p.startsWith('/layers') },
  { to: '/evidence', key: 'nav.evidence', match: (p: string) => p.startsWith('/evidence') },
  { to: '/evolution', key: 'nav.evolution', match: (p: string) => p.startsWith('/evolution') },
  { to: '/agents', key: 'nav.agents', match: (p: string) => p.startsWith('/agents') },
  { to: '/shelf', key: 'nav.shelf', match: (p: string) => p.startsWith('/shelf') },
  { to: '/templates', key: 'nav.templates', match: (p: string) => p.startsWith('/templates') },
]

export default function AppShell() {
  const location = useLocation()
  const [lang, setLang] = useLang()
  const tr = (key: string) => t(key, lang)
  // 顶栏环境徽章据实显示：服务端不设 WF_ROOT 时连的就是真实 store，不能再写死 sandbox
  const { data, isError } = useStateQuery()
  const { data: runtime } = useQuery({
    queryKey: ['runtime'], queryFn: api.runtime, refetchInterval: 5000,
  })
  const [agent, setAgent] = useOperator()
  const isolated = data?.store_isolated === true
  const badge = !data
    ? (isError ? tr('badge.down') : tr('badge.connecting'))
    : (isolated ? tr('badge.isolated') : tr('badge.real'))

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-dot" /> OKComputer
          <div className="brand-sub">{tr('brand.sub')}</div>
        </div>
        <nav className="nav">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={'nav-item' + (n.match(location.pathname) ? ' active' : '')}
            >
              {tr(n.key)}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot" title={data?.store_root}>
          <span className="env-dot" /> {data ? tr('sidebar.store').replace('{root}', data.store_root ?? '') : tr('sidebar.backend')}
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <span className="topbar-title">{tr('topbar.title')}</span>
          {/* 操作人 / 署名：写操作全部记名；批准、记决定、封板都以它署名 */}
          <label className="topbar-agent" title={tr('topbar.operatorHint')}>
            {tr('topbar.operator')}
            <input
              value={agent}
              placeholder={tr('topbar.operatorPlaceholder')}
              onChange={(e) => setAgent(e.target.value)}
              spellCheck={false}
            />
          </label>
          <label className="topbar-agent" title={tr('lang.label')}>
            {tr('lang.label')}
            <select value={lang} onChange={(e) => setLang(e.target.value === 'en' ? 'en' : 'zh')}>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </label>
          <span
            className={'topbar-env' + (data && !isolated ? ' real' : '')}
            title={data ? data.store_root : undefined}
          >
            {badge}
          </span>
          {runtime?.active_job && (
            <Link
              className="topbar-job"
              to={`/layer/${encodeURIComponent(runtime.active_job.package_id)}`}
              title="platform job"
            >
              {tr('job.running')} · {runtime.active_job.layer}
            </Link>
          )}
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
