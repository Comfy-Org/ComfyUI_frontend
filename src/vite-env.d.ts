/// <reference types="vite/client" />

declare module 'virtual:icons/*' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}

declare module '~icons/*' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}

declare global {
  interface Window {
    __COMFYUI_FRONTEND_VERSION__: string
  }

  interface ImportMetaEnv {
    VITE_APP_VERSION?: string
    VITE_DEPLOYMENT_RUN_ELIGIBILITY?: string
    VITE_DEV_AGENT_PROXY_CREDENTIAL?: string
    VITE_BILLING_WEB_URL?: string
    VITE_STAGING_API_BASE_URL?: string
    VITE_STAGING_CLOUD_BASE_URL?: string
    VITE_STAGING_PLATFORM_BASE_URL?: string
    VITE_STAGING_WORKSPACE_ORIGIN?: string
    VITE_DISABLE_WORKSPACE_SIGN_IN_HANDOFF?: string
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv
  }
}

export {}
