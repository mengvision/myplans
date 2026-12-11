import {
  coerceStatus,
  isCategory,
  type PageInfo,
  type Task,
} from './domain'

export const databasePageId = 'members'

const STORAGE_KEY = 'anye.tasks.v2'
const LEGACY_KEY = 'anye.tasks.v1'

export const pages: PageInfo[] = [
  {
    id: databasePageId,
    kind: 'database',
    title: '会员改版',
    section: '收藏',
    description: '点进去是一页，正文用 Markdown。',
  },
  {
    id: 'principles',
    kind: 'doc',
    title: '设计原则',
    section: '页面',
    markdown: `## 同一份数据

看板、表格和打开后的这一页，改的是同一条。

## 正文用 Markdown

可以直接写标题、列表、任务清单、表格、引用和代码。

## 文字先于颜色

状态和逾期都带着文字。颜色只帮着扫读。`,
  },
  {
    id: 'meeting',
    kind: 'doc',
    title: '本周例会',
    section: '页面',
    markdown: `11月24日 · 周宁记

## 决定

- 会员改版默认按状态分组，表格用来扫日期和负责人。
- 价格说明等法务书面意见之后再上线。
- 灰度开关由陈可在 11 月 26 日前补上回滚步骤。

## 还没定

续费失败后，是留在购买页，还是进入单独的恢复页。林晓周三给两版结构。

## 风险

法务审价格说明已经逾期。周宁今天催一版书面意见，确认年付优惠能不能写节省金额。`,
  },
]

export const seedTasks: Task[] = [
  {
    id: 't1',
    title: '购买页信息架构',
    status: 'doing',
    category: 'work',
    due: '2026-11-28',
    tags: ['设计', '购买'],
    refs: [],
    body: `先把套餐、周期和发票抬头收成一屏，支付方式放到下一步。

## 待办

- [x] 画出桌面结构
- [ ] 画出手机结构
- [x] 和周宁对过价格区

## 价格区

| 方案 | 展示 |
| --- | --- |
| 月付 | 单价 |
| 年付 | 不写「最划算」 |
| 团队 | 按席位 |

> 发票入口放进摘要，不要只留在页脚。`,
  },
  {
    id: 't2',
    title: '价格方案对比表',
    status: 'doing',
    category: 'work',
    due: '2026-11-26',
    tags: ['文案'],
    refs: [],
    body: `三列：月付、年付、团队。年付先不要写「最划算」，等法务意见。

| 方案 | 怎么写 |
| --- | --- |
| 月付 | 单价 |
| 年付 | 只写周期价格 |
| 团队 | 按席位 |`,
  },
  {
    id: 't3',
    title: '续费失败后的去向',
    status: 'plan',
    category: 'work',
    due: '2026-12-04',
    tags: ['设计'],
    refs: [],
    body: '例会上没定。周三给两版：留在购买页，或单独做一个恢复页。',
  },
  {
    id: 't4',
    title: '发票抬头校验',
    status: 'doing',
    category: 'work',
    due: '2026-11-27',
    tags: ['研发'],
    refs: [],
    body: `税号按 15 到 20 位校验。个人抬头不强制填税号。

## 待办

- [x] 把规则写进接口注释
- [ ] 补错误提示文案

\`\`\`text
税号：15 到 20 位字母或数字
个人：抬头必填，税号可空
\`\`\``,
  },
  {
    id: 't5',
    title: '灰度开关和回滚',
    status: 'plan',
    category: 'work',
    due: '2026-11-26',
    tags: ['研发', '发布'],
    refs: [],
    body: `写清谁能打开、会影响哪些用户，以及怎么关回去。

## 待办

- [ ] 列出开关影响的页面
- [ ] 写回滚步骤`,
  },
  {
    id: 't6',
    title: '埋点事件表',
    status: 'plan',
    category: 'work',
    due: '2026-12-02',
    tags: ['数据'],
    refs: [],
    body: '先对齐购买成功、续费失败、发票提交这三件事的名字，再谈报表。',
  },
  {
    id: 't7',
    title: '拒付时的客服回复',
    status: 'plan',
    category: 'work',
    due: '2026-12-10',
    tags: ['文案'],
    refs: [],
    body: '三句话：原因、用户能做什么、人工入口在哪。',
  },
  {
    id: 't8',
    title: '旧购买链接跳转',
    status: 'doing',
    category: 'work',
    due: '2026-11-25',
    tags: ['研发'],
    refs: [],
    body: '/buy 要去新购买页，并带上原来的套餐参数。今天需要看一眼。',
  },
  {
    id: 't9',
    title: '可用性测试纪要',
    status: 'done',
    category: 'work',
    due: '2026-11-18',
    tags: ['研究'],
    refs: [],
    body: `五个人里有四个人没找到发票入口。放在购买页底部还不够，要进到摘要区。

## 待办

- [x] 整理五份记录
- [x] 把发票入口建议交给林晓`,
  },
  {
    id: 't10',
    title: '支付超过一秒的提示',
    status: 'doing',
    category: 'work',
    due: '2026-11-29',
    tags: ['设计'],
    refs: [],
    body: '不要只留一个转圈。一秒后说明「还在向支付渠道确认」。',
  },
  {
    id: 't11',
    title: '法务审价格说明',
    status: 'doing',
    category: 'work',
    due: '2026-11-24',
    tags: ['合规'],
    refs: [],
    body: '已经逾期。需要书面意见：年付优惠能不能写节省的金额。',
  },
  {
    id: 't12',
    title: '会员权益对照',
    status: 'done',
    category: 'work',
    due: '2026-11-15',
    tags: ['文案'],
    refs: [],
    body: '已定稿。如果权益名称再改，要回到这张表一起改。',
  },
  {
    id: 't13',
    title: '手机底部操作栏',
    status: 'plan',
    category: 'work',
    due: '2026-12-08',
    tags: ['设计'],
    refs: [],
    body: '主按钮只有一个：去支付。发票和协议收成文字链。',
  },
  {
    id: 't14',
    title: '对账差异告警',
    status: 'plan',
    category: 'work',
    due: '2026-12-06',
    tags: ['研发'],
    refs: [],
    body: '支付成功但订单没开通，超过五分钟就要告警。',
  },
  {
    id: 't15',
    title: '续费提醒邮件',
    status: 'doing',
    category: 'work',
    due: '2026-12-01',
    tags: ['文案'],
    refs: [],
    body: '提前三天发送。主题里不写「最后机会」。',
  },
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function legacyBody(value: Record<string, unknown>): string {
  const notes = typeof value.notes === 'string' ? value.notes.trim() : ''
  const lines: string[] = []
  if (notes) lines.push(notes)
  if (Array.isArray(value.subtasks)) {
    const items = value.subtasks.flatMap((item) => {
      if (!isRecord(item) || typeof item.title !== 'string') return []
      return [`- [${item.done === true ? 'x' : ' '}] ${item.title}`]
    })
    if (items.length > 0) {
      if (lines.length > 0) lines.push('')
      lines.push('## 待办', '', ...items)
    }
  }
  return lines.join('\n')
}

export function normalizeTask(value: unknown): Task | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || typeof value.title !== 'string') return null
  const status = coerceStatus(value.status)
  if (!status) return null
  if (typeof value.due !== 'string') return null
  if (!Array.isArray(value.tags) || !value.tags.every((tag) => typeof tag === 'string')) return null
  const body = typeof value.body === 'string' ? value.body : legacyBody(value)
  return {
    id: value.id,
    title: value.title,
    status,
    category: isCategory(value.category) ? value.category : 'work',
    due: value.due,
    tags: value.tags.slice(),
    body,
    refs: refList(value.refs),
  }
}

export function cloneTasks(tasks: Task[]): Task[] {
  return structuredClone(tasks)
}

function refList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
}

function readStored(key: string): Task[] | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const tasks: Task[] = []
    for (const item of parsed) {
      const task = normalizeTask(item)
      if (!task) return null
      tasks.push(task)
    }
    return tasks
  } catch {
    return null
  }
}

export function readLegacyTasks(): Task[] | null {
  return readStored(STORAGE_KEY) ?? readStored(LEGACY_KEY)
}

export function clearLegacyTasks() {
  localStorage.removeItem(STORAGE_KEY)
  localStorage.removeItem(LEGACY_KEY)
}
