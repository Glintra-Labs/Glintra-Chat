import { parseChatboxMd } from './chatboxMd.js'
import { parseGenericJson } from './genericJson.js'
import type { ImportedDoc } from './importDoc.js'

/**
 * 文本导入解析 Worker：>5MB 的文件在后台线程解析，不阻塞主线程。
 * BackupError 的 key / params 是纯数据，可结构化克隆回主线程。
 */
self.onmessage = (event: MessageEvent<{ text: string; kind: 'md' | 'json' }>) => {
  try {
    const doc: ImportedDoc =
      event.data.kind === 'json'
        ? parseGenericJson(event.data.text)
        : parseChatboxMd(event.data.text)
    self.postMessage({ ok: true, doc })
  } catch (error) {
    self.postMessage({
      ok: false,
      error:
        error instanceof Error
          ? {
              name: error.name,
              message: error.message,
              ...('key' in error ? { key: error.key } : {}),
              ...('params' in error ? { params: error.params } : {}),
            }
          : { name: 'Error', message: String(error) },
    })
  }
}
