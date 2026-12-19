/**
 * Centralized test selectors for browser tests.
 * Use data-testid attributes for stable selectors.
 */

export const TestIds = {
  app: {
    loadingOverlay: 'app-loading-overlay'
  },
  agent: {
    conversationScroll: 'agent-conversation-scroll',
    activityTrace: 'agent-activity-trace',
    thinkingShortened: 'agent-thinking-shortened'
  },
  sidebar: {
    toolbar: 'side-toolbar',
    topGroup: 'sidebar-top-group',
    nodeLibrary: 'node-library-tree',
    nodeLibraryBookmarks: 'node-library-bookmark-tree',
    nodeLibrarySearch: 'node-library-search',
    nodePreviewCard: 'node-preview-card',
    nodePreviewInputs: 'node-preview-inputs',
    nodePreviewBody: 'node-preview-body',
    workflows: 'workflows-sidebar',
    workflowsRefreshButton: 'workflows-refresh-button',
    closeButton: 'sidebar-close-button',
    modeToggle: 'mode-toggle',
    tabButton: (tabId: string) => `${tabId}-tab-button`
  },
  tree: {
    itemPreview: 'tree-item-preview',
    leafCount: 'tree-leaf-count'
  },
  canvas: {
    main: 'graph-canvas',
    contextMenu: 'canvas-context-menu',
    toggleMinimapButton: 'toggle-minimap-button',
    closeMinimapButton: 'close-minimap-button',
    minimapContainer: 'minimap-container',
    minimapCanvas: 'minimap-canvas',
    minimapViewport: 'minimap-viewport',
    minimapInteractionOverlay: 'minimap-interaction-overlay',
    toggleLinkVisibilityButton: 'toggle-link-visibility-button',
    zoomControlsButton: 'zoom-controls-button',
    zoomInAction: 'zoom-in-action',
    zoomOutAction: 'zoom-out-action',
    zoomToFitAction: 'zoom-to-fit-action',
    zoomPercentageInput: 'zoom-percentage-input'
  },
  dialogs: {
    creditsLockedNotice: 'credits-locked-notice',
    settings: 'settings-dialog',
    settingsContainer: 'settings-container',
    settingsTabAbout: 'settings-tab-about',
    errorOverlay: 'error-overlay',
    errorOverlaySeeErrors: 'error-overlay-see-errors',
    errorOverlayDismiss: 'error-overlay-dismiss',
    errorOverlayMessages: 'error-overlay-messages',
    errorOverlayDownloadAll: 'error-overlay-download-all-models',
    runtimeErrorPanel: 'runtime-error-panel',
    missingNodeCard: 'missing-node-card',
    missingNodePackExpand: 'missing-node-pack-expand',
    missingNodePackCount: 'missing-node-pack-count',
    errorCardFindOnGithub: 'error-card-find-on-github',
    errorCardCopy: 'error-card-copy',
    errorDialog: 'error-dialog',
    errorDialogShowReport: 'error-dialog-show-report',
    errorDialogContactSupport: 'error-dialog-contact-support',
    errorDialogCopyReport: 'error-dialog-copy-report',
    errorDialogFindIssues: 'error-dialog-find-issues',
    about: 'about-panel',
    whatsNewSection: 'whats-new-section',
    errorGroupDisplayMessage: 'error-group-display-message',
    missingNodePacksGroup: 'error-group-missing-node',
    missingModelsGroup: 'error-group-missing-model',
    missingModelExpand: 'missing-model-expand',
    missingModelImport: 'missing-model-import',
    missingModelImportableRows: 'missing-model-importable-rows',
    missingModelLocate: 'missing-model-locate',
    missingModelUseReplacement: 'missing-model-use-replacement',
    missingModelReferenceCount: 'missing-model-reference-count',
    missingModelUnsupportedSection:
      'missing-model-import-not-supported-section',
    missingModelGatedAccess: 'missing-model-gated-access',
    missingModelGatedHint: 'missing-model-gated-hint',
    missingModelDownload: 'missing-model-download',
    missingModelActions: 'missing-model-actions',
    missingModelDownloadAll: 'missing-model-download-all',
    missingModelRefresh: 'missing-model-header-refresh',
    missingMediaGroup: 'error-group-missing-media',
    swapNodesGroup: 'error-group-swap-nodes',
    deprecatedNodesGroup: 'deprecated-nodes-group',
    swapNodeGroupCount: 'swap-node-group-count',
    missingMediaRow: 'missing-media-row',
    missingMediaLocateButton: 'missing-media-locate-button',
    publishTabPanel: 'publish-tab-panel',
    apiSignin: 'api-signin-dialog',
    updatePassword: 'update-password-dialog',
    cloudNotification: 'cloud-notification-dialog',
    openSharedWorkflow: 'open-shared-workflow-dialog',
    openSharedWorkflowTitle: 'open-shared-workflow-title',
    openSharedWorkflowAssets: 'open-shared-workflow-assets',
    openSharedWorkflowErrorClose: 'open-shared-workflow-error-close',
    openSharedWorkflowCancel: 'open-shared-workflow-cancel',
    openSharedWorkflowOpenWithoutImporting:
      'open-shared-workflow-open-without-importing',
    openSharedWorkflowConfirm: 'open-shared-workflow-confirm'
  },
  keybindings: {
    presetMenu: 'keybinding-preset-menu'
  },
  nodeTemplates: {
    manageDialog: 'manage-node-templates-dialog'
  },
  topbar: {
    queueButton: 'queue-button',
    queueButtonIcon: 'queue-button-icon',
    queueModeMenuTrigger: 'queue-mode-menu-trigger',
    saveButton: 'save-workflow-button',
    subscribeButton: 'topbar-subscribe-button',
    subscribeToRunButton: 'subscribe-to-run-button',
    loginButton: 'login-button',
    loginButtonPopover: 'login-button-popover',
    loginButtonPopoverLearnMore: 'login-button-popover-learn-more',
    workflowTabs: 'topbar-workflow-tabs',
    workflowTabStrip: 'workflow-tab-strip',
    workflowTab: 'workflow-tab',
    workflowTabStatus: 'workflow-tab-status',
    closeWorkflowButton: 'close-workflow-button',
    workflowDirtyIndicator: 'workflow-dirty-indicator',
    integratedTabBarActions: 'integrated-tab-bar-actions',
    actionBarButtons: 'action-bar-buttons',
    actionBarCard: 'action-bar-card',
    topMenuActions: 'top-menu-actionbars',
    cloudButton: 'cloud-button',
    freeTierQuota: 'free-tier-quota',
    freeTierMaxDuration: 'free-tier-max-duration',
    queueInlineProgress: 'queue-inline-progress',
    queueInlineProgressNodeFill: 'queue-inline-progress-node-fill'
  },
  partnerNodes: {
    signInToRunButton: 'partner-sign-in-to-run-button',
    runGateCaption: 'partner-run-gate-caption',
    educationCard: 'partner-nodes-education-card',
    educationCardDismiss: 'partner-nodes-education-dismiss'
  },
  nodeLibrary: {
    bookmarksSection: 'node-library-bookmarks-section'
  },
  propertiesPanel: {
    root: 'properties-panel',
    errorsTab: 'panel-tab-errors',
    tabIcon: 'panel-tab-icon',
    selectionContextStrip: 'selection-context-strip',
    errorsSummaryHero: 'errors-summary-hero',
    errorsSummaryFilters: 'errors-summary-filters',
    blockedLastRunIndicator: 'blocked-last-run-indicator'
  },
  assets: {
    browserModal: 'asset-browser-modal',
    card: 'asset-card',
    videoPreview: 'media-asset-video'
  },
  toast: {
    panel: 'toast-panel'
  },
  subgraphEditor: {
    hiddenSection: 'subgraph-editor-hidden-section',
    iconEye: 'icon-eye',
    iconLink: 'icon-link',
    nodeName: 'subgraph-widget-node-name',
    shownSection: 'subgraph-editor-shown-section',
    toggle: 'subgraph-editor-toggle',
    widgetActionsMenuButton: 'widget-actions-menu-button',
    widgetItem: 'subgraph-widget-item',
    widgetLabel: 'subgraph-widget-label',
    widgetToggle: 'subgraph-widget-toggle'
  },
  subgraphIo: {
    inputPanel: 'subgraph-input-values',
    outputPanel: 'subgraph-output-ports',
    inputPort: 'subgraph-input-port',
    outputPort: 'subgraph-output-port',
    addInput: 'subgraph-add-input',
    addOutput: 'subgraph-add-output'
  },
  node: {
    titleInput: 'node-title-input',
    pinIndicator: 'node-pin-indicator',
    innerWrapper: 'node-inner-wrapper',
    mainImage: 'main-image',
    slotConnectionDot: 'slot-connection-dot',
    imageGrid: 'image-grid',
    progressFill: 'node-progress-fill'
  },
  selectionResize: {
    handle: 'selection-resize-handle',
    mark: 'selection-resize-handle-mark'
  },
  selectionToolbox: {
    root: 'selection-toolbox',
    colorPickerCurrentColor: 'color-picker-current-color',
    colorBlue: 'blue',
    colorRed: 'red'
  },
  helpCenter: {
    button: 'help-center-button',
    popup: 'help-center-popup',
    backdrop: 'help-center-backdrop',
    menuItem: (key: string) => `help-menu-item-${key}`,
    releaseItem: (version: string) => `help-release-item-${version}`
  },
  widgets: {
    container: 'node-widgets',
    widget: 'node-widget',
    legacyCanvas: 'legacy-widget-canvas',
    legacyHitArea: 'legacy-widget-hit-area',
    numberRow: 'widget-number-row',
    layoutFieldLabel: 'widget-layout-field-label',
    rowHitArea: 'widget-row-hit-area',
    switchTrack: 'switch-track',
    formDropdownMenu: 'form-dropdown-menu',
    decrement: 'decrement',
    increment: 'increment',
    valueControl: 'value-control',
    subgraphEnterButton: 'subgraph-enter-button',
    selectDefaultSearchInput: 'widget-select-default-search-input',
    selectDefaultViewport: 'widget-select-default-viewport'
  },
  linear: {
    centerPanel: 'linear-center-panel',
    mobile: 'linear-mobile',
    mobileNavigation: 'linear-mobile-navigation',
    mobileWorkflows: 'linear-mobile-workflows',
    outputInfo: 'linear-output-info',
    runButton: 'linear-run-button',
    validationWarning: 'linear-validation-warning',
    viewErrorsInGraph: 'linear-view-errors',
    widgetContainer: 'linear-widgets'
  },
  builder: {
    footerNav: 'builder-footer-nav',
    saveButton: 'builder-save-button',
    saveAsButton: 'builder-save-as-button',
    saveGroup: 'builder-save-group',
    saveAsChevron: 'builder-save-as-chevron',
    ioItem: 'builder-io-item',
    ioItemTitle: 'builder-io-item-title',
    ioItemSubtitle: 'builder-io-item-subtitle',
    widgetActionsMenu: 'widget-actions-menu',
    opensAs: 'builder-opens-as',
    widgetItem: 'builder-widget-item',
    widgetLabel: 'builder-widget-label',
    outputPlaceholder: 'builder-output-placeholder',
    connectOutputPopover: 'builder-connect-output-popover',
    connectOutputSwitch: 'builder-connect-output-switch',
    emptyWorkflowDialog: 'builder-empty-workflow-dialog',
    emptyWorkflowBack: 'builder-empty-workflow-back',
    emptyWorkflowLoadTemplate: 'builder-empty-workflow-load-template'
  },
  outputHistory: {
    outputs: 'linear-outputs',
    welcome: 'linear-welcome',
    outputInfo: 'linear-output-info',
    activeQueue: 'linear-job',
    queueBadge: 'linear-job-badge',
    inProgressItem: 'linear-in-progress-item',
    historyItem: 'linear-history-item',
    skeleton: 'linear-skeleton',
    latentPreview: 'linear-latent-preview',
    imageOutput: 'linear-image-output',
    videoOutput: 'linear-video-output',
    cancelRun: 'linear-cancel-run',
    headerProgressBar: 'linear-header-progress-bar',
    itemProgressBar: 'linear-item-progress-bar',
    progressOverall: 'linear-progress-overall',
    progressNode: 'linear-progress-node'
  },
  appMode: {
    widgetItem: 'app-mode-widget-item',
    widgetDescription: 'app-mode-widget-description',
    welcome: 'linear-welcome',
    emptyWorkflow: 'linear-welcome-empty-workflow',
    buildApp: 'linear-welcome-build-app',
    backToWorkflow: 'linear-welcome-back-to-workflow',
    loadTemplate: 'linear-welcome-load-template',
    arrangePreview: 'linear-arrange-preview',
    arrangeNoOutputs: 'linear-arrange-no-outputs',
    arrangeSwitchToOutputs: 'linear-arrange-switch-to-outputs',
    vueNodeSwitchPopup: 'linear-vue-node-switch-popup',
    vueNodeSwitchDismiss: 'linear-vue-node-switch-dismiss',
    vueNodeSwitchDontShowAgain: 'linear-vue-node-switch-dont-show-again'
  },
  breadcrumb: {
    subgraph: 'subgraph-breadcrumb',
    back: 'subgraph-breadcrumb-back',
    item: (key: string) => `subgraph-breadcrumb-item-${key}`,
    blueprintTag: 'subgraph-breadcrumb-blueprint-tag',
    missingNodesIcon: 'subgraph-breadcrumb-missing-nodes-icon',
    renameInput: 'subgraph-breadcrumb-rename-input',
    menu: (key: string) => `subgraph-breadcrumb-menu-${key}`
  },
  workflowActions: {
    viewModeToggle: 'view-mode-toggle'
  },
  newTabStart: {
    root: 'new-tab-start',
    chips: 'new-tab-start-chips',
    search: 'new-tab-start-search',
    results: 'new-tab-start-results',
    emptyWorkflow: 'new-tab-start-empty-workflow',
    recentList: 'new-tab-start-recent-list'
  },
  templates: {
    content: 'template-workflows-content',
    detail: 'template-workflow-detail',
    workflowCard: (id: string) => `template-workflow-${id}`
  },
  user: {
    currentUserButton: 'current-user-button',
    currentUserIndicator: 'current-user-indicator',
    currentUserPopover: 'current-user-popover'
  },
  queue: {
    jobHistorySidebar: 'job-history-sidebar',
    progressOverlay: 'queue-progress-overlay',
    progressNodeFill: 'queue-progress-node-fill',
    overlayToggle: 'queue-overlay-toggle',
    jobDetailsPopover: 'queue-job-details-popover',
    jobAssetsList: 'job-assets-list',
    notificationBanner: 'queue-notification-banner'
  },
  errors: {
    imageLoadError: 'error-loading-image',
    videoLoadError: 'error-loading-video'
  },
  publish: {
    dialog: 'publish-dialog',
    savePrompt: 'publish-save-prompt',
    describeStep: 'publish-describe-step',
    finishStep: 'publish-finish-step',
    footer: 'publish-footer',
    profilePrompt: 'publish-profile-prompt',
    nav: 'publish-nav',
    gateFlow: 'publish-gate-flow',
    nameInput: 'publish-name-input',
    tagsInput: 'publish-tags-input'
  },
  loading: {
    overlay: 'loading-overlay'
  },
  load3d: {
    categoryMenu: 'load3d-category-menu',
    gizmoModeMenu: 'gizmo-mode-menu',
    recordingDuration: 'load3d-recording-duration'
  },
  load3dViewer: {
    sidebar: 'load3d-viewer-sidebar'
  },
  terminal: {
    root: 'terminal-root',
    host: 'terminal-host',
    copyButton: 'terminal-copy-button',
    errorMessage: 'terminal-error-message',
    loadingSpinner: 'terminal-loading-spinner'
  },
  imageCompare: {
    viewport: 'image-compare-viewport',
    empty: 'image-compare-empty',
    batchNav: 'batch-nav',
    beforeBatch: 'before-batch',
    afterBatch: 'after-batch',
    batchCounter: 'batch-counter',
    batchNext: 'batch-next',
    batchPrev: 'batch-prev'
  },
  searchBoxV2: {
    resultItem: 'result-item',
    filterOption: 'filter-option',
    typeFilterPopover: 'type-filter-popover',
    filterChip: 'filter-chip',
    chipDelete: 'chip-delete',
    noResults: 'no-results',
    nodeIdBadge: 'node-id-badge',
    sidebarToggle: 'toggle-category-sidebar',
    sidebarBackdrop: 'sidebar-backdrop',
    filterChipsScroll: 'filter-chips-scroll',
    category: (id: string) => `category-${id}`,
    rootCategory: (id: string) => `search-category-${id}`,
    typeFilter: (key: 'input' | 'output') => `search-filter-${key}`
  }
} as const
