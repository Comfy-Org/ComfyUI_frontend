# Scripts Directory Documentation

This directory contains TypeScript code inherited from the legacy ComfyUI JavaScript frontend project. The code has been migrated from JavaScript to TypeScript while maintaining compatibility with the original functionality.

When implementing new features, prefer using the new Vue3 system over the legacy scripts.

## Key Components

### ComfyApi (api.ts)

Main API client class that handles communication with the ComfyUI backend. Provides methods for:

- Queue management
- Model operations
- Extension handling
- WebSocket communication
- User data management

### ComfyApp (app.ts)

Core application class that manages:

- Graph manipulation
- Node management
- Canvas interactions
- Extension system
- Workflow state

Its public instance surface is the `ComfyApp` interface in `@/types/comfy`.
First-party code reads the singleton with `useApp()` from
`@/scripts/appInstance` instead of importing `app` from `@/scripts/app`, so
tests can supply their own app. The `comfy/no-app-singleton-import` lint rule
enforces this. `App.vue` imports `@/scripts/app` only for its side effect,
which constructs the app at boot. Clipspace state lives in `clipspace.ts`; the
`ComfyApp.clipspace*` statics delegate to it for custom-node compatibility.

### UI Components (ui/)

Collection of reusable UI components including:

- Buttons and button groups
- Popups and dialogs
- Draggable lists
- Image previews
- Menu system
- Settings dialog

## Integration with Vite

All TypeScript exports are shimmed through Vite configuration to maintain compatibility with the legacy JavaScript codebase. The shimming logic can be found in `build/plugins/comfyAPIPlugin.ts`.

## Legacy Compatibility

This codebase maintains compatibility with the original [ComfyUI Legacy Frontend](https://github.com/Comfy-Org/ComfyUI_legacy_frontend) while providing TypeScript type safety and modern development features.

For users wanting to fall back to the legacy frontend, use the command line argument:

```bash
--front-end-version Comfy-Org/ComfyUI_legacy_frontend@latest
```
