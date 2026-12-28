// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import { appendFile, copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

await copyFile('LICENSE', 'dist/LICENSE.txt')
// ECharts references a separate D3 license in its LICENSE file. Vite collects only the top-level text.
for (const name of ['NOTICE', 'licenses/LICENSE-d3']) {
  const notice = await readFile('node_modules/echarts/' + name, 'utf8')
  await appendFile('dist/THIRD-PARTY.txt', '\n## echarts/' + name + '\n\n' + notice + '\n')
}

// 只压缩带内容哈希的 JS 和 CSS。
for (const name of await readdir('dist/assets')) {
  if (!/-[\w-]{8}\.(js|css)$/.test(name)) continue
  const path = 'dist/assets/' + name
  await writeFile(path + '.gz', gzipSync(await readFile(path), { level: 9 }))
}
