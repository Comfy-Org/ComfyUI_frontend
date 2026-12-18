# ComfyUI Extensions Documentation

## Overview

Extensions are the primary way to add functionality to ComfyUI. They can be custom nodes, custom nodes that render widgets (UIs made with javascript), ComfyUI shell UI enhancements, and more. This documentation covers everything you need to know about understanding, using, and developing extensions.

## Documentation Structure

- **[Hybrid Extension API Guide (Preview)](./ext-api-hybrid/README.md)** - Narrative developer guide, architecture diagrams, rationales, **[12 Custom Node Recipes](./ext-api-hybrid/recipes.md)**, and **[1-Page Mental Model Cheat Sheet](./ext-api-hybrid/mental-model-cheat-sheet.md)** for the Proposal H hybrid runtime (`src/platform/extApi/`)
- **[Development Guide](./development.md)** - How to develop extensions, including:
  - Extension architecture and terminology
  - How extensions load (backend vs frontend)
  - Why extensions don't work in dev server
  - Development workarounds and best practices
- **[Core Extensions Reference](./core.md)** - Detailed reference for core extensions:
  - Complete list of all core extensions
  - Extension architecture principles
  - Hook execution sequence
  - Best practices for extension development
- **[Frontend migration guides](https://docs.comfy.org/custom-nodes/js/node-id-migration)** - Node ID, link registration, widget, connection and serialization callback, node geometry, and PrimeVue removal changes, on docs.comfy.org
- **[V4-next preview](./v4-next.md)** — Pack registration, edits and [replacing monkey patches](./v4-next.md#moving-away-from-monkey-patches)
- **[V4 Node API](./node-api-v4/README.md)** - The versioned API a pack imports from `/comfy/api/v4.js`: guides, types, and converting a V2 pack
- **[Node menu compatibility](./node-menu-compatibility.md)** - Preserve extension mutations and run legacy callbacks in the Vue menu
- **[Widget Value Recipe Book](./widget-value-recipe-book.md)** - General guidance for choosing between `computed`, `watch`, direct calls, and `effectScope()` when building widget-driven reactive UI

## Quick Links

### Key Concepts

- **Extension**: Umbrella term for any code that extends ComfyUI
- **Custom Nodes**: Python backend nodes (a type of extension)
- **JavaScript Extensions**: Frontend UI enhancements
- **Core Extensions**: Built-in extensions bundled with ComfyUI

### Common Tasks

- [Developing extensions in dev mode](./development.md#development-workarounds)
- [Understanding the shim system](./development.md#how-the-shim-works)
- [Extension hooks and lifecycle](./core.md#extension-hooks)

### External Resources

- [Official JavaScript Extension Docs](https://docs.comfy.org/custom-nodes/js/javascript_overview)
- [Canvas Pointer API](https://docs.comfy.org/custom-nodes/js/canvas-pointer-api)
- [ComfyExtension TypeScript Interface](../../src/types/comfy.ts)

## Need Help?

- Check the [Development Guide](./development.md) for common issues
- Review [Core Extensions](./core.md) for examples
- Visit the [ComfyUI Discord](https://discord.com/invite/comfyorg) for community support
