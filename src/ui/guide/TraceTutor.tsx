import { useEffect, useRef, useState } from 'react'
import { explainTrace, inspectTrace, type CoreTrace, type Topic } from '../../agent/coreTutor'
import { createBackend, RECOMMENDED_MODEL } from '../../agent/llm'
import type { CoreBlock } from '../../types/netlist'
import { useLang } from '../lang'

export default function TraceTutor({frames,cursor,jump}:{
  frames:CoreTrace; cursor:number; jump(cycle:number,block:CoreBlock):void
}) {
  const {lang,t} = useLang()
  const [topic,choose] = useState<Topic>('out')
  const [question,type] = useState('')
  const [answer,setAnswer] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,warn] = useState('')
  const request = useRef<AbortController>()
  const report = inspectTrace(frames,cursor,topic,lang)
  const topics = {out:t('Почему такой OUT?','Why this OUT?'),step:t('Что на такте?','This cycle'),branch:t('Переход','Branch')}
  useEffect(() => {
    setAnswer(''); warn(''); setBusy(false)
    return () => { request.current?.abort(); request.current=undefined }
  },[frames,cursor,topic,lang])
  async function ask() {
    if(request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true); warn(''); setAnswer('')
    const timeout = setTimeout(() => { if(request.current===controller) { controller.abort(); warn('timeout') } },90000)
    try {
      const backend = createBackend()
      if(window.chipStudio && (await window.chipStudio.aiSettings()).provider!=='ollama') throw Error('Local only')
      const status = await backend.status()
      if(controller.signal.aborted) return
      if(!status.models.some(m=>m.name===RECOMMENDED_MODEL)) throw Error('Missing local model')
      const text = await explainTrace(backend,report,lang,question.trim()||topics[topic],controller.signal)
      if(!controller.signal.aborted) setAnswer(text)
    } catch (e) {
      if(!controller.signal.aborted) warn(e instanceof Error ? e.message : 'offline')
    } finally {
      clearTimeout(timeout)
      if(request.current===controller) { request.current=undefined; setBusy(false) }
    }
  }
  return <div className="trace-tutor">
    <div className="row">{(Object.keys(topics) as Topic[]).map(id=>
      <button key={id} aria-pressed={topic===id} onClick={()=>{choose(id);type('')}}>{topics[id]}</button>)}</div>
    <strong>{report.summary} · OUT = {report.out}</strong>
    <p>{report.guide}</p>
    {report.evidence.map(e=><button key={e.cycle} data-testid={'proof-'+e.cycle} onClick={()=>jump(e.cycle,e.block)}>
      {t('Такт ','Cycle ')}{e.cycle} · {e.text} ↗</button>)}
    <form onSubmit={e=>{e.preventDefault();void ask()}}>
      <input maxLength={400} aria-label={t('Вопрос для Qwen','Question for Qwen')} disabled={busy}
        placeholder={topics[topic]} value={question} onChange={e=>type(e.target.value)}/>
      {busy ? <button type="button" onClick={()=>request.current?.abort()}>{t('Стоп','Stop')}</button> :
        <button className="primary" type="submit">{t('Спросить Qwen','Ask Qwen')}</button>}
    </form>
    <small role="status">{busy?t('Qwen готовит ответ…','Qwen is answering…'):error==='Inconsistent bit count'?
      t('Ответ скрыт из-за возможной ошибки в разрядности. См. разбор выше.','Possible bit width error. Answer hidden. See the trace above.'):error?
      t('Нет ответа. Проверьте Ollama и модель qwen3.5:4b в настройках наставника. Разбор тактов доступен без модели.',
        'No answer. Check Ollama and qwen3.5:4b in tutor settings. Cycle evidence works offline.') :
      answer?t('Ответ Qwen · сверьте с тактами выше','Qwen answer · verify against the trace above'):
      t('Локальная модель получит вопрос и этот разбор.','The local model receives your question and this analysis.')}</small>
    {answer && <p>{answer}</p>}
  </div>
}
