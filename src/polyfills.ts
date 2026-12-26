/**
 * 旧 WebView 内核兼容 polyfill。
 *
 * 构建目标是 Chrome 87+，但部分 ES2022 内置方法要到 Chrome 92/93 才存在。
 * Android System WebView 长期不更新（部分厂商设备停在 90 左右），缺少这些方法时
 * 页面逻辑会在运行时抛 TypeError（React 没有错误边界 → 整页白屏）。
 *
 * 这里只补「语法可用但运行时缺失」的最小集合，不引入第三方 polyfill 库。
 */

type WithHasOwn = { hasOwn?: (target: object, key: PropertyKey) => boolean }

const objectWithHasOwn = Object as unknown as WithHasOwn
if (typeof objectWithHasOwn.hasOwn !== 'function') {
  // ES2022 Object.hasOwn，替代 Object.prototype.hasOwnProperty.call
  objectWithHasOwn.hasOwn = (target: object, key: PropertyKey) =>
    Object.prototype.hasOwnProperty.call(target, key)
}

type WithAt = { at?: (index: number) => unknown }

function arrayAt(this: readonly unknown[], index: number): unknown {
  const length = this.length
  const relative = index >= 0 ? index : length + index
  return relative >= 0 && relative < length ? (this as unknown[])[relative] : undefined
}

const arrayProto = Array.prototype as unknown as WithAt
if (typeof arrayProto.at !== 'function') {
  // ES2022 Array.prototype.at（Chrome 92+）
  arrayProto.at = arrayAt
}

const stringProto = String.prototype as unknown as WithAt
if (typeof stringProto.at !== 'function') {
  // ES2022 String.prototype.at（Chrome 92+）
  stringProto.at = function (this: string, index: number) {
    const length = this.length
    const relative = index >= 0 ? index : length + index
    return relative >= 0 && relative < length ? this.charAt(relative) : undefined
  }
}

export {}
