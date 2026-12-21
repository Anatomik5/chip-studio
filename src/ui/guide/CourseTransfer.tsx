import {useRef,useState} from 'react'
import {checkCourse} from '../../engine/courseProject'
import {useLang} from '../lang'
import {decodeStudy,encodeStudy,maxStudyBytes,type StudyFile} from './courseFile'

export default function CourseTransfer({names,current,restore,save}:{
  names:string[]
  current:StudyFile
  restore:(data:StudyFile)=>boolean
  save:(name:string,text:string)=>Promise<void>
}){
  const {t,pick}=useLang()
  const file=useRef<HTMLInputElement>(null)
  const [preview,set]=useState<{data:StudyFile;checks:ReturnType<typeof checkCourse>}>()
  const [previous,backup]=useState<StudyFile>()
  const [status,notify]=useState('')
  const [busy,wait]=useState(false)
  async function inspect(selected:File){
    wait(true);set(undefined);notify('')
    try{
      const data=selected.size<=maxStudyBytes&&decodeStudy(await selected.text())
      if(!data)throw Error()
      set({data,checks:checkCourse(data.course)})
    }catch{notify(t('Не удалось прочитать файл курса. Ваш проект не изменён.','Could not read the course file. Your project is unchanged.'))}
    finally{wait(false)}
  }
  function apply(data:StudyFile,undo=false){
    backup(undo?undefined:current)
    const saved=restore(data)
    notify(saved?t('Открыт проект','Opened')+' · '+data.course.name:t('Прогресс доступен только в этом окне. Сохраните файл.','Session only. Save a copy before closing.'))
    set(undefined)
  }
  return <details className="start-extra project-shelf">
    <summary data-testid="study-files">{t('Перенос курса и проверка работы','Move a course or review a submission')}</summary>
    <section>
      <small>{t('Файл содержит учебный процессор, программы четырёх глав и прогресс практикума. Проекты Verilog сохраняются отдельно.','Includes the course CPU, four chapters and practice progress. Save Verilog projects separately.')}</small>
      <div className="row">
        <button data-testid="study-save" onClick={()=>save('course.chipcourse',encodeStudy(current))}>{t('Сохранить курс','Save course')}</button>
        <input hidden ref={file} type="file" accept=".chipcourse" data-testid="study-input" onChange={e=>{
          const selected=e.target.files?.[0];e.target.value=''
          if(selected)void inspect(selected)
        }}/>
        <button disabled={busy} onClick={()=>file.current?.click()}>{t('Проверить файл','Check file')}</button>
        {previous&&<button data-testid="study-undo" onClick={()=>apply(previous,true)}>{t('Отменить перенос','Undo import')}</button>}
      </div>
      {status&&<p role="status">{status}</p>}
      {preview&&<>
        <strong data-testid="study-preview">{preview.data.course.name} · {t('Проверено на схеме','Verified on circuit')} {preview.checks.filter(c=>c.pass).length}/4</strong>
        {preview.checks.map((check,i)=><div key={check.id}><b>{check.pass?'✓':'×'} {names[i]}</b> · {pick(check.detail)}</div>)}
        <small>{t('Вы просматриваете чужой файл. Замена перезапишет ваш курс и прогресс практикума. Сначала сохраните свою копию.','Preview only. Replacing will overwrite your course and practice progress. Save your copy first.')}</small>
        <div className="row">
          <button onClick={()=>set(undefined)}>{t('Закрыть проверку','Close review')}</button>
          <button disabled={busy} data-testid="study-restore" onClick={()=>apply(preview.data)}>{t('Заменить мой курс','Replace my course')}</button>
        </div>
      </>}
    </section>
  </details>
}
