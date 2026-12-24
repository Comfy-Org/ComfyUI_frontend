import '@/assets/css/style.css'
import { createApp } from 'vue'

import { i18n } from '@/i18n'

import PrototypeShell from './PrototypeShell.vue'

document.getElementById('splash-loader')?.remove()
document.title = 'Claude Code and ComfyUI (prototype)'
createApp(PrototypeShell).use(i18n).mount('#vue-app')
