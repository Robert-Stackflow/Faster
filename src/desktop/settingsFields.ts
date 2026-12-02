export const settingsPageOrder = ['general', 'downloads', 'network', 'bt', 'ed2k', 'advanced'] as const

export type SettingsPage = (typeof settingsPageOrder)[number]
export type SettingsField = readonly [key: string, label: string, description?: string]
type SettingsSection = { id: string; title: string; fields: readonly SettingsField[] }

export const settingsPages: Record<SettingsPage, readonly SettingsSection[]> = {
  general: [
    {
      id: 'appearance',
      title: 'preferences.appearance-section',
      fields: [
        ['locale', 'preferences.select-language'],
        ['theme', 'preferences.appearance'],
        ['taskCardMode', 'preferences.task-card-mode'],
        ['uiScale', 'preferences.ui-scale', 'preferences.ui-scale-hint'],
        ['reduceMotion', 'preferences.reduce-motion'],
        ['iecSizeUnits', 'preferences.iec-size-units', 'preferences.iec-size-units-hint'],
        ['systemTitleBar', 'preferences.system-title-bar', 'preferences.system-title-bar-hint'],
        ['hardwareRendering', 'preferences.gpu-acceleration', 'preferences.gpu-acceleration-hint'],
      ],
    },
    {
      id: 'startup',
      title: 'preferences.startup-behavior',
      fields: [
        ['openAtLogin', 'preferences.open-at-login'],
        ['autoHideWindow', 'preferences.auto-hide-window'],
        ['resumeAllWhenAppLaunched', 'preferences.auto-resume-all'],
        ['keepWindowState', 'preferences.keep-window-state'],
        ['closeBehavior', 'preferences.close-action'],
      ],
    },
    {
      id: 'tray',
      title: 'preferences.tray-and-dock',
      fields: [
        ['showTrayIcon', 'preferences.show-tray-icon', 'preferences.show-tray-icon-hint'],
        ['traySpeedometer', 'preferences.tray-speedometer'],
        ['dockBadgeSpeed', 'preferences.dock-badge-speed'],
        ['hideDockOnMinimize', 'preferences.hide-dock-on-minimize'],
        ['showProgressBar', 'preferences.show-progress-bar'],
        ['lightweightMode', 'preferences.lightweight-mode', 'preferences.lightweight-mode-hint'],
      ],
    },
    {
      id: 'notifications',
      title: 'preferences.notification-section',
      fields: [
        ['taskNotification', 'preferences.task-completed-notify'],
        ['notifyOnStart', 'preferences.notify-on-start'],
        ['notifyOnComplete', 'preferences.notify-on-complete'],
        ['notificationClickAction', 'preferences.notification-click-action'],
      ],
    },
    { id: 'backups', title: 'preferences.settings-backup', fields: [] },
  ],
  downloads: [
    {
      id: 'browser-handoff',
      title: 'preferences.extension-section',
      fields: [
        [
          'extensionDownloadBehavior',
          'preferences.extension-download-behavior',
          'preferences.settings-browser-handoff-desc',
        ],
        ['extensionTorrentAction', 'preferences.extension-torrent-action', 'preferences.extension-torrent-action-hint'],
      ],
    },
    {
      id: 'clipboard',
      title: 'preferences.settings-clipboard-section',
      fields: [
        ['clipboard.enable', 'preferences.clipboard-auto-detect', 'preferences.settings-clipboard-detection-desc'],
        ['clipboard.downloadBehavior', 'preferences.clipboard-download-behavior'],
        ['clipboard.background', 'preferences.clipboard-background', 'preferences.clipboard-background-hint'],
        [
          'clipboard.httpFilesOnly',
          'preferences.clipboard-http-files-only',
          'preferences.settings-clipboard-file-links-desc',
        ],
        ['clipboard.types', ''],
      ],
    },
    {
      id: 'location',
      title: 'preferences.download-path',
      fields: [
        ['dir', 'preferences.default-path'],
        ['rememberSaveLocation', 'preferences.remember-save-location'],
        ['fileAllocation', 'preferences.file-allocation'],
        ['fileCategoryEnabled', 'preferences.file-category-save', 'preferences.file-category-auto-archive-hint'],
        ['fileCategories', '', 'preferences.file-category-manager-hint'],
      ],
    },
    {
      id: 'transfer',
      title: 'preferences.engine-section',
      fields: [
        ['newTaskStartPaused', ''],
        ['newTaskShowDownloading', 'preferences.new-task-show-downloading'],
        ['maxConcurrentDownloads', 'preferences.max-concurrent-downloads'],
        ['streamMaxConnections', 'preferences.stream-max-connections'],
        ['maxTries', 'preferences.max-tries', 'preferences.max-tries-hint'],
        ['retryWait', 'preferences.retry-wait'],
        ['keepAwake', 'preferences.keep-awake'],
      ],
    },
    {
      id: 'bandwidth',
      title: 'preferences.settings-speed-limits-section',
      fields: [
        ['speedLimitEnabled', '', 'preferences.settings-speed-master-desc'],
        ['maxOverallDownloadLimit', ''],
        ['maxOverallUploadLimit', ''],
        ['maxDownloadLimit', ''],
        ['maxUploadLimit', ''],
        ['speedScheduleEnabled', '', 'preferences.schedule-hint'],
        ['speedScheduleFrom', 'preferences.schedule-from'],
        ['speedScheduleTo', 'preferences.schedule-to'],
        ['speedScheduleDays', 'preferences.schedule-days'],
      ],
    },
    {
      id: 'video',
      title: 'preferences.settings-video-section',
      fields: [
        ['mediaSelectBeforeDownload', 'preferences.media-select-before-download'],
        ['mediaDefaultFormat', 'preferences.media-default-format'],
      ],
    },
    {
      id: 'completion',
      title: 'preferences.settings-after-download-section',
      fields: [
        [
          'closeProgressOnComplete',
          'preferences.close-progress-on-complete',
          'preferences.settings-close-progress-desc',
        ],
        ['shutdownWhenComplete', 'preferences.shutdown-when-complete'],
        ['postDownloadProgram', 'preferences.post-download-program', 'preferences.post-download-program-hint'],
        ['postDownloadArguments', 'preferences.post-download-arguments'],
      ],
    },
    {
      id: 'sharing',
      title: 'preferences.p2p-sharing-section',
      fields: [
        ['sharingMode', 'preferences.sharing-mode'],
        ['shareRatio', 'preferences.share-ratio'],
        ['shareTime', 'preferences.share-time'],
      ],
    },
    {
      id: 'removal',
      title: 'preferences.task-actions-section',
      fields: [
        [
          'removeFilesByDefault',
          'preferences.remove-files-by-default',
          'preferences.settings-remove-files-default-desc',
        ],
        ['fileDeletionMode', 'preferences.file-deletion-mode', 'preferences.settings-deletion-mode-desc'],
        [
          'noConfirmBeforeDeleteTask',
          'preferences.no-confirm-before-delete-task',
          'preferences.settings-deletion-confirm-desc',
        ],
        ['deleteFilesWhenSkipConfirm', '', 'preferences.settings-deletion-files-desc'],
      ],
    },
    {
      id: 'retention',
      title: 'preferences.history-section',
      fields: [
        [
          'autoDeleteStaleRecords',
          'preferences.auto-delete-stale-records',
          'preferences.settings-missing-history-desc',
        ],
        ['clearCompletedOnExit', 'preferences.clear-completed-on-exit'],
        [
          'completedRecordRetentionDays',
          'preferences.completed-record-retention-custom-days',
          'preferences.settings-retention-days-desc',
        ],
      ],
    },
  ],
  network: [
    {
      id: 'proxy',
      title: 'preferences.proxy',
      fields: [
        ['proxy.mode', 'preferences.proxy-source'],
        ['proxy.server', 'preferences.proxy-server'],
        ['proxy.username', 'preferences.proxy-username'],
        ['proxy.password', 'preferences.proxy-password'],
        ['proxy.bypass', 'preferences.proxy-bypass', 'preferences.proxy-bypass-input-tips'],
        ['proxy.scope', 'preferences.proxy-scope', 'preferences.settings-proxy-scope-desc'],
      ],
    },
    {
      id: 'connection',
      title: 'preferences.connection-section',
      fields: [
        ['dnsOverHttps', 'preferences.dns-over-https', 'preferences.dns-over-https-hint'],
        ['checkCertificate', 'preferences.check-certificate', 'preferences.check-certificate-hint'],
        ['connectTimeout', 'preferences.connect-timeout'],
        ['timeout', 'preferences.timeout'],
        ['siteRules', 'preferences.site-rules', 'preferences.site-rules-hint'],
      ],
    },
    {
      id: 'request-identity',
      title: 'preferences.request-section',
      fields: [
        ['userAgent', 'preferences.mock-user-agent'],
        ['userAgentProfiles', '', 'preferences.ua-manager-description'],
        ['userAgentRules', '', 'preferences.ua-rule-order-hint'],
      ],
    },
  ],
  bt: [
    {
      id: 'torrent',
      title: 'preferences.bt-settings',
      fields: [
        ['bittorrentEnabled', 'preferences.bittorrent-enabled', 'preferences.bittorrent-enabled-hint'],
        ['magnetFileSelectionPolicy', 'preferences.magnet-file-selection'],
        [
          'btFirstLastPieceFirst',
          'preferences.bt-first-last-piece-first',
          'preferences.bt-first-last-piece-first-hint',
        ],
        ['btSequentialDownload', 'preferences.bt-sequential-download', 'preferences.bt-sequential-download-hint'],
      ],
    },
    {
      id: 'bt-protocol',
      title: 'preferences.bt-protocol-section',
      fields: [
        ['btEncryption', 'preferences.bt-encryption'],
        ['btTransport', 'preferences.bt-transport'],
        ['btMaxPeers', 'preferences.bt-max-peers'],
        ['btMaxConnections', 'preferences.bt-max-connections'],
        ['btMaxUploads', 'preferences.bt-max-uploads'],
        ['btMaxUploadsPerTorrent', 'preferences.bt-max-uploads-per-torrent'],
        ['btRateLimitOverhead', 'preferences.bt-rate-limit-overhead'],
      ],
    },
    {
      id: 'bt-endpoint',
      title: 'preferences.bt-endpoint-section',
      fields: [
        ['listenPort', 'preferences.bt-port'],
        ['btExternalIp', 'preferences.bt-external-ip', 'preferences.bt-external-ip-hint'],
        ['btExternalPort', 'preferences.bt-external-port', 'preferences.bt-external-port-hint'],
        ['enableUpnp', ''],
      ],
    },
    {
      id: 'bt-discovery',
      title: 'preferences.bt-discovery-section',
      fields: [
        ['btDhtEnabled', 'preferences.bt-dht', 'preferences.settings-bt-dht-desc'],
        ['btPeerExchangeEnabled', 'preferences.bt-peer-exchange', 'preferences.settings-bt-pex-desc'],
        ['btLocalPeerDiscoveryEnabled', 'preferences.bt-local-peer-discovery', 'preferences.settings-bt-lpd-desc'],
      ],
    },
    {
      id: 'trackers',
      title: 'preferences.bt-tracker',
      fields: [
        ['btTracker', 'preferences.bt-tracker-content', 'preferences.bt-tracker-input-tips'],
        ['btTrackerAutoSync', 'preferences.auto-sync', 'preferences.settings-list-auto-sync-desc'],
        ['btTrackerSyncIntervalHours', 'preferences.sync-frequency'],
        ['btTrackerSources', '', 'preferences.settings-tracker-sources-desc'],
      ],
    },
    {
      id: 'bt-privacy',
      title: 'preferences.bt-identity-privacy-section',
      fields: [
        ['btAnonymousMode', 'preferences.bt-anonymous-mode', 'preferences.bt-anonymous-mode-hint'],
        ['btUserAgent', 'preferences.bt-user-agent', 'preferences.bt-user-agent-hint'],
        ['btPeerIdPrefix', 'preferences.bt-peer-id-prefix'],
      ],
    },
    {
      id: 'blocklist',
      title: 'preferences.bt-peer-blocklist',
      fields: [
        ['btPeerBlocklistEnabled', 'preferences.bt-peer-blocklist-enable'],
        ['btBlocklistScope', 'preferences.bt-blocklist-scope'],
        ['btPeerBlocklistUrl', 'preferences.bt-peer-blocklist-url'],
        ['btPeerBlocklistCustomRules', 'preferences.bt-peer-blocklist-custom'],
        ['btPeerBlocklistAutoSync', 'preferences.auto-sync', 'preferences.settings-list-auto-sync-desc'],
        ['btPeerBlocklistSyncIntervalHours', 'preferences.sync-frequency'],
      ],
    },
  ],
  ed2k: [
    {
      id: 'ed2k-connection',
      title: 'preferences.connection-section',
      fields: [
        ['ed2kListenPort', 'preferences.ed2k-listen-port', 'preferences.restart-required'],
        ['ed2kUdpListenPort', 'preferences.ed2k-udp-listen-port', 'preferences.restart-required'],
        ['ed2kMaxConnections', 'preferences.ed2k-max-connections'],
        ['ed2kUploadSlots', 'preferences.ed2k-upload-slots'],
        ['ed2kPreviewPriority', 'preferences.ed2k-preview-priority', 'preferences.bt-first-last-piece-first-hint'],
      ],
    },
    {
      id: 'ed2k-servers',
      title: 'preferences.ed2k-server',
      fields: [['ed2kServer', 'preferences.ed2k-server']],
    },
    {
      id: 'ed2k-bootstrap',
      title: 'preferences.ed2k-bootstrap',
      fields: [
        ['ed2kServerMetUrl', 'preferences.ed2k-server-met-url', 'preferences.ed2k-server-met-hint'],
        ['ed2kNodesDatUrl', 'preferences.ed2k-nodes-dat-url', 'preferences.ed2k-nodes-dat-hint'],
        ['ed2kBootstrapAutoSync', 'preferences.auto-sync', 'preferences.settings-list-auto-sync-desc'],
        ['ed2kBootstrapSyncIntervalHours', 'preferences.sync-frequency'],
      ],
    },
    {
      id: 'ed2k-search',
      title: 'preferences.ed2k-search',
      fields: [['ed2kSearchTimeout', 'preferences.ed2k-search-timeout']],
    },
  ],
  advanced: [
    {
      id: 'extension',
      title: 'preferences.extension-section',
      fields: [
        ['extensionApiPort', 'preferences.extension-api-port'],
        ['extensionApiSecret', 'preferences.extension-api-secret', 'preferences.extension-api-secret-tip'],
      ],
    },
    {
      id: 'rpc',
      title: 'preferences.connection-section',
      fields: [
        ['rpcListenPort', 'preferences.rpc-listen-port', 'preferences.restart-required'],
        ['rpcSecret', 'preferences.rpc-secret', 'preferences.restart-required'],
        ['allowRemoteAccess', 'preferences.allow-remote-access', 'preferences.restart-required'],
      ],
    },
    {
      id: 'logs',
      title: 'preferences.log-section',
      fields: [['logLevel', 'preferences.log-level']],
    },
    {
      id: 'engine',
      title: 'preferences.engine-section',
      fields: [['aria2LogLevel', 'preferences.log-level', 'preferences.restart-required']],
    },
    { id: 'database', title: 'preferences.history-section', fields: [] },
  ],
}
