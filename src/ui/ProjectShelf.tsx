import {useState} from 'react'
import {namedCopy,readRecent,type DraftProject} from './recentProjects'
import type {Studio} from './useStudio'
import {useLang} from './lang'

const key='chip-named-projects-1'
function load(){
  const raw=localStorage.getItem(key)
  const list=readRecent(raw,Infinity)
  if(raw!==null){
    const parsed=JSON.parse(raw)
    if(!Array.isArray(parsed)||parsed.length!==list.length)throw Error('Invalid project list')
  }
  return list
}

export default function ProjectShelf({studio}:{studio:Studio}){
  const {t}=useLang()
  const [list,setList]=useState(()=>{try{return load()}catch{return undefined}})
  const [title,name]=useState('')
  const [remove,confirm]=useState<string>()
  const [error,warn]=useState('')
  const {source,tests,pcf,target}=studio
  if(!list&&!source.trim())return null
  if(!source.trim()&&!list?.length)return null
  function persist(change:(latest:DraftProject[])=>DraftProject[]|undefined){
    try{
      const latest=load()
      const next=change(latest)
      if(!next){setList(latest);warn(t('Выберите другое имя.','Choose a different name.'));return}
      localStorage.setItem(key,JSON.stringify(next))
      setList(next);confirm(undefined);warn('');name('')
    }catch{warn(t('Изменения не сохранены. Проверьте свободное место или сохраните файл .chip.','Changes not saved. Check free space or save a .chip file.'))}
  }
  return <details className="start-extra project-shelf">
    <summary data-testid="project-shelf">{t('Мои проекты','My projects')} · {list?.length??0}</summary>
    <section>
      <small>{t('Копии на этом устройстве. Для переноса используйте файл .chip.','Copies on this device. Use a .chip file to move your work.')}</small>
      {!list?<p role="alert">{t('Не удалось прочитать проекты.','Could not read projects.')}</p>:<>
        {!!source.trim()&&<form className="row" onSubmit={e=>{
          e.preventDefault()
          persist(items=>namedCopy(items,{title,source,tests,pcf,target},title))
        }}>
          <input data-testid="copy-name" maxLength={70} aria-label={t('Имя копии','Copy name')} placeholder={t('Имя копии','Copy name')}
            value={title} onChange={e=>{name(e.target.value);warn('')}}/>
          <button data-testid="copy-save" disabled={!title.trim()}>{t('Сохранить копию','Save copy')}</button>
        </form>}
        {error&&<p role="alert">{error}</p>}
        {list.map(p=><div className="row" key={p.title}>
          <button data-testid="copy-open" onClick={()=>studio.open(p)}>{p.title} →</button>
          {remove===p.title?<><button onClick={()=>confirm(undefined)}>{t('Отмена','Cancel')}</button>
            <button data-testid="copy-confirm" onClick={()=>persist(items=>items.filter(item=>JSON.stringify(item)!==JSON.stringify(p)))}>
              {t('Удалить копию?','Delete copy?')}</button></>:
            <button data-testid="copy-remove" onClick={()=>confirm(p.title)}>{t('Удалить','Delete')}</button>}
        </div>)}
      </>}
    </section>
  </details>
}
