import { useState } from 'react'
import type { AiProvider } from '../types/desktop'
import { useLang } from './lang'
import type { Tutor } from './useTutor'

/** Where the tutor thinks: on this computer, with Claude, or with any OpenAI-compatible service. */
export default function AiSettings({ tutor, onClose }: { tutor: Tutor; onClose(): void }) {
  const { t } = useLang(), settings = tutor.settings!, [provider, setProvider] = useState<AiProvider>(settings.provider), [key, setKey] = useState(''), [url, setUrl] = useState(settings.baseUrl), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false)
  const cloud = provider !== 'ollama', saved = provider !== 'ollama' && settings.keys[provider], local = provider === 'openai' && /^http:/.test(url), moved = provider === 'openai' && url.trim().replace(/\/+$/, '') !== settings.baseUrl
  const apply = async (update: Parameters<Tutor['configure']>[0], close = true) => {
    setBusy(true)
    setProblem('')
    try { await tutor.configure(update); setKey(''); if (close) onClose() } catch { setProblem(t('Не удалось сохранить. Адрес должен начинаться с https://.', 'Could not save. The address must start with https://.')) } finally { setBusy(false) }
  }
  const option = (id: AiProvider, name: string, note: string) => <label className={`provider ${provider === id ? 'is-chosen' : ''}`}><input type="radio" name="provider" checked={provider === id} onChange={() => setProvider(id)} /><span><b>{name}</b>{note}</span></label>
  return <div className="veil" role="dialog" aria-modal="true" aria-labelledby="ai-title" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
    <form className="welcome ai-settings" onSubmit={e => { e.preventDefault(); void apply({ provider, ...(provider === 'openai' ? { baseUrl: url } : {}), ...(cloud && key.trim() ? { key: { provider, value: key } } : {}) }) }}>
      <h1 id="ai-title">{t('Кто отвечает на вопросы?', 'Who answers your questions?')}</h1>
      <div className="providers">
        {option('ollama', t('Модель на этом компьютере', 'A model on this computer'), t('Ollama. Бесплатно, без интернета, код никуда не уходит.', 'Ollama. Free, offline, your code stays here.'))}
        {option('claude', 'Claude', t('Сильнее в сложных задачах. Нужен ключ Anthropic API, оплата по тарифу.', 'Stronger on hard tasks. Needs an Anthropic API key, billed by usage.'))}
        {option('openai', t('Другой API', 'Another API'), t('OpenAI, OpenRouter, LM Studio и любые совместимые с OpenAI.', 'OpenAI, OpenRouter, LM Studio and anything OpenAI-compatible.'))}
      </div>
      {provider === 'ollama' && <label className="think"><input type="checkbox" checked={settings.autoStart} onChange={e => void apply({ autoStart: e.target.checked }, false)} />{t('Запускать Ollama вместе с программой', 'Start Ollama together with the app')}</label>}
      {provider === 'openai' && <label className="stack">{t('Адрес API', 'API address')}<input value={url} onChange={e => setUrl(e.target.value)} spellCheck={false} placeholder="https://api.openai.com/v1" /></label>}
      {cloud && !local && <label className="stack">{t('Ключ API', 'API key')}<input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={saved && !moved ? t('Ключ сохранён. Введите новый, чтобы заменить', 'A key is saved. Enter a new one to replace it') : provider === 'claude' ? 'sk-ant-…' : 'sk-…'} /></label>}
      {cloud && <p className="fine">{local ? t('Сервер на этом компьютере: код никуда не уходит, ключ не нужен.', 'A server on this computer: your code stays here and no key is needed.')
        : <>{provider === 'claude' ? t('Ключ создаётся на platform.claude.com. ', 'Create a key at platform.claude.com. ') : ''}{t('Вопросы, код и тесты проекта будут уходить этому сервису. ', 'Your questions, code and tests will be sent to this service. ')}{settings.secure ? t('Ключ хранится на этом компьютере в зашифрованном виде.', 'The key is stored encrypted on this computer.') : t('Зашифровать ключ здесь нельзя, поэтому он забудется при закрытии программы.', 'The key cannot be encrypted here, so it is forgotten when the app closes.')}</>}</p>}
      {problem && <p className="verdict bad">{problem}</p>}
      <div className="row"><button className="primary" disabled={busy || (cloud && !local && !key.trim() && (!saved || moved))}>{busy ? t('Проверяю…', 'Checking…') : t('Сохранить', 'Save')}</button><button type="button" onClick={onClose}>{t('Отмена', 'Cancel')}</button>
        {saved && <button type="button" className="link danger" onClick={() => void apply({ provider: 'ollama', key: { provider, value: null } })}>{t('Забыть ключ', 'Forget the key')}</button>}</div>
    </form>
  </div>
}
