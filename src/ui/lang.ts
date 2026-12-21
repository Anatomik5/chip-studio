import { createContext, useContext } from 'react'
import type { Lang, LocalizedText } from '../types/netlist'

export const LangContext = createContext<Lang>('ru')
/** `t('по-русски', 'in English')` for interface text, `pick(message)` for engine messages. */
export function useLang() {
  const lang = useContext(LangContext)
  return { lang, t: (ru: string, en: string) => lang === 'ru' ? ru : en, pick: (text: LocalizedText) => text[lang] }
}
/** Turns a global line number into "12" or "5 (digit.v)". */
export const WhereContext = createContext<(line: number) => string>(String)
export const useWhere = () => useContext(WhereContext)
/** Russian plural: 1 такт, 2 такта, 5 тактов. */
export const plural = (n: number, one: string, few: string, many: string) => {
  const tens = n % 100, units = n % 10
  return tens > 10 && tens < 20 ? many : units === 1 ? one : units > 1 && units < 5 ? few : many
}
