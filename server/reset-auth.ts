import { openTaskStore } from './store.ts'

openTaskStore().clearAuth()
console.log('登录已清除。下次打开会重新设置账号，任务还在。')
