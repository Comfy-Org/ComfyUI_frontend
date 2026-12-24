import '@/assets/css/style.css'
import { createApp } from 'vue'

import { i18n } from '@/i18n'
import { IS_PUBLIC_PROTOTYPE } from '@/prototypes/des1417/protoMode'

import PrototypeShell from './PrototypeShell.vue'
import PublicPrototype from './PublicPrototype.vue'

document.getElementById('splash-loader')?.remove()
document.title = 'Claude Code and ComfyUI (prototype)'
createApp(IS_PUBLIC_PROTOTYPE ? PublicPrototype : PrototypeShell)
  .use(i18n)
  .mount('#vue-app')
