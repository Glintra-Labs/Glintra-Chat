import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useBackHandler } from '../../services/nativeBridge.js'
import { setSessionSystemPrompt } from '../../services/chat/store.js'
import type { Session } from '../../services/chat/types.js'
import { IconEditOutline16 } from '../base/icons.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import styles from './SessionView.module.css'

/**
 * 会话人设 / 提示词：每个对话独立的 system prompt 附加内容。
 * 在会话标题栏的「人设」按钮打开，编辑并保存后，之后该对话的请求生效。
 */
export const SessionPersona = ({ session }: { session: Session }) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(session.systemPrompt ?? '')
  const hasPersona = Boolean(session.systemPrompt?.trim())

  useBackHandler(open, () => setOpen(false))

  const openDialog = () => {
    setValue(session.systemPrompt ?? '')
    setOpen(true)
  }

  const save = () => {
    setSessionSystemPrompt(session.id, value)
    setOpen(false)
    showToast({ key: value.trim() ? 'personaSaved' : 'personaCleared' })
  }

  return (
    <>
      <button
        type="button"
        className={styles.personaButton}
        aria-label={t('sessionPersona')}
        title={t('sessionPersona')}
        onClick={openDialog}
      >
        <IconEditOutline16 />
        <span className={styles.personaButtonText}>{t('sessionPersona')}</span>
        {hasPersona ? <span className={styles.personaDot} aria-hidden /> : null}
      </button>
      {open ? (
        <Modal
          title={t('sessionPersonaTitle')}
          className={styles.personaDialog}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button variant="outlined" size="m" onClick={() => setOpen(false)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" size="m" onClick={save}>
                {t('save')}
              </Button>
            </>
          }
        >
          <div className={styles.personaBody}>
            <textarea
              className={styles.personaTextarea}
              aria-label={t('sessionPersonaTitle')}
              placeholder={t('sessionPersonaPlaceholder')}
              rows={6}
              value={value}
              autoFocus
              onChange={(event) => setValue(event.target.value)}
            />
            <div className={styles.personaHint}>{t('sessionPersonaHint')}</div>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
