import { describe, expect, it } from 'vitest'
import { CANCEL_SLIDE_DISTANCE, shouldCancelHold } from '../src/components/chatInput/useVoiceInput.js'

describe('语音上滑取消判定', () => {
  it('上滑超过阈值进入取消态', () => {
    expect(shouldCancelHold(500, 500 - CANCEL_SLIDE_DISTANCE - 1)).toBe(true)
  })

  it('上滑未超过阈值不取消', () => {
    expect(shouldCancelHold(500, 500 - CANCEL_SLIDE_DISTANCE + 1)).toBe(false)
    expect(shouldCancelHold(500, 490)).toBe(false)
  })

  it('下滑永不取消', () => {
    expect(shouldCancelHold(500, 600)).toBe(false)
    expect(shouldCancelHold(500, 500)).toBe(false)
  })
})
