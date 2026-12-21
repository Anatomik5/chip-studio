import { useState } from 'react'
import { runTests } from '../agent/tools'
import { compile } from '../engine/compile'
import { findRepairs } from '../engine/repair'
import { useLang } from './lang'
import type { Studio } from './useStudio'
import type { Tutor } from './useTutor'

/** Runs the engine's fault finder, marks the guilty block and offers the fix for review. */
export function useRepair(studio: Studio, tutor: Tutor) {
  const { t } = useLang(), [searching, setSearching] = useState(false)
  const repair = async () => {
    setSearching(true)
    try {
      const source = studio.source.replace(/\r\n/g, '\n'), [found] = await findRepairs(source, studio.tests)
      if (!found) { tutor.offer(t('Перебрал небольшие правки в одной строке: ни одна не чинит все тесты. Значит, ошибка крупнее. Посмотрите на первый неверный такт или попросите наставника.', 'I tried small one-line changes: none fixes every test, so the mistake is larger. Look at the first wrong cycle, or ask the tutor.')); return }
      const nodes = studio.compiled.netlist!.nodes.filter(n => n.kind !== 'const'), exact = nodes.filter(n => n.spans.some(s => s.line === found.line && s.endLine === found.line)), around = nodes.filter(n => n.spans.some(s => s.line <= found.line && s.endLine >= found.line))
      studio.setFault({ line: found.line, before: found.before, after: found.after, nodeIds: (exact.length ? exact : around).map(n => n.id) })
      tutor.offer(t(`Нашёл строку ${studio.where(found.line)}. Было: \`${found.before}\` Стало: \`${found.after}\` С этой правкой проходят все тесты. Проверьте, что она отвечает вашему замыслу.`, `Found line ${studio.where(found.line)}. Before: \`${found.before}\` After: \`${found.after}\` Every test passes with this change. Check that it matches your intent.`),
        { source: found.source, summary: '', before: runTests(studio.compiled, studio.tests), after: runTests(compile(found.source), studio.tests) })
    } finally { setSearching(false) }
  }
  return { searching, repair }
}
