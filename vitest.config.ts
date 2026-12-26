import { defineConfig } from 'vitest/config'

/**
 * 源码按 NodeNext 风格用 .js 后缀导入 TS 文件；测试运行器按同样的映射解析。
 * 别名只作用于相对导入，不干扰 node_modules 与真正以 .js 结尾的模块。
 */
export default defineConfig({
  resolve: {
    alias: [{ find: /^(\.{1,2}\/.*)\.js$/, replacement: '$1' }],
  },
  define: {
    // rspack DefinePlugin 的构建期常量，测试环境同样注入
    __API_ORIGIN__: JSON.stringify('https://api.deepseek.com'),
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/services/chat/history/chatboxMd.ts',
        'src/services/chat/history/genericJson.ts',
        'src/services/chat/history/docSession.ts',
        'src/services/chat/history/handoff.ts',
        'src/services/chat/history/importText.ts',
        'src/services/chat/history/importSimpleChat.ts',
      ],
      thresholds: {
        lines: 90,
        functions: 90,
        statements: 90,
        branches: 90,
      },
    },
  },
})
