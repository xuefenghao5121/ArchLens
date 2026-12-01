import type { ReactNode } from 'react'
import { ITER_STATUS_META, iterStatusLabel, iterationTitle, taskStatusLabel } from '../../status'
import { useLang } from '../../i18n'
import { COPY, fill, iterationLabel } from '../../i18n/dashboardFlow'
import type { Work } from './useWork'
import './tasks.css'

interface Props {
  work: Work
  // 是否显示迭代选择
  iteration?: boolean
  right?: ReactNode
}

/** 任务 → 迭代 两级选择器。各页共用，选择落在 URL 参数上。 */
export default function WorkPicker({ work, iteration = true, right }: Props) {
  const [lang] = useLang()
  const c = COPY[lang]
  const it = work.iteration
  const its = work.task?.iterations ?? []
  return (
    <div className="wp">
      <label>
        {c['wp.task']}
        <select value={work.task?.task_id ?? ''} onChange={(e) => work.setTask(e.target.value)}>
          {!work.tasks.length && <option value="">{c['wp.noTasks']}</option>}
          {work.tasks.map((t) => (
            <option key={t.task_id} value={t.task_id}>
              {fill(c['wp.taskOption'], { title: t.title, status: taskStatusLabel(t.status, lang) })}
            </option>
          ))}
        </select>
      </label>
      {iteration && (
        <label>
          {c['wp.iteration']}
          <select
            value={it?.iteration_id ?? ''}
            onChange={(e) => work.setIteration(e.target.value)}
            disabled={!its.length}
          >
            {!its.length && <option value="">{c['wp.noIterations']}</option>}
            {its.map((i) => (
              <option key={i.iteration_id} value={i.iteration_id}>
                {fill(c['wp.iterationOption'], { label: iterationLabel(i.label, lang), status: iterStatusLabel(i.status, lang) })}{iterationTitle(i) ? ` · ${iterationTitle(i)}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {it && (
        <span
          className="wp-status"
          style={{ color: ITER_STATUS_META[it.status].color, borderColor: ITER_STATUS_META[it.status].color }}
        >
          {iterationLabel(it.label, lang)} · {iterStatusLabel(it.status, lang)}
        </span>
      )}
      {right}
    </div>
  )
}
