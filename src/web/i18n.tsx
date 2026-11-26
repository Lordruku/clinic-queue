// React i18n provider, translation dictionaries (EN, zh-HK Traditional Chinese, RU), and accessible LangSwitcher.
import type { JSX, ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { intlLocale, LOCALES, localizeText, normalizeLocale, type Locale } from '@shared/i18n';

const STORAGE_KEY = 'clinicqueue_lang';

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  const q = normalizeLocale(new URLSearchParams(window.location.search).get('lang'));
  if (q) return q;
  try {
    const saved = normalizeLocale(window.localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch { /* ignore storage restrictions */ }
  return 'en';
}

export interface UiDictionary {
  appTitle: string;
  langLabel: string;
  connected: string;
  offline: string;
  loading: string;
  back: string;
  home: string;
  mainMenu: string;
  signIn: string;
  signingIn: string;
  signOut: string;
  username: string;
  password: string;
  signInError: string;
  changeTempPw: string;
  currentTempPw: string;
  newPwMin8: string;
  confirmNewPw: string;
  pwMismatch: string;
  updatePw: string;
  emptyReasons: string;
  etaLessThanMin: string;
  etaApproxMin: (m: number) => string;
  ageSec: (s: number) => string;
  ageMinSec: (m: number, s: number) => string;
  ageHrMin: (h: number, m: number) => string;
  // Hub Landing
  hubTitle: string;
  hubSub: string;
  hubPanels: {
    kiosk: [string, string];
    operator: [string, string];
    display: [string, string];
    admin: [string, string];
    desk: [string, string];
  };
  // Kiosk
  kioskOffline: string;
  kioskIssuing: string;
  kioskGetTicket: string;
  kioskPrintPrinting: string;
  kioskPrintError: string;
  kioskPrintDone: string;
  kioskPrintErrorSub: string;
  kioskPrintDoneSub: string;
  kioskYourTicket: string;
  kioskReturnIn: (s: number) => string;
  kioskPosInQueue: string;
  kioskEstWait: string;
  kioskNowCalling: string;
  kioskWindowLabel: string;
  kioskNoShow: string;
  kioskDone: string;
  kioskCancelled: string;
  kioskReprint: string;
  kioskFinishBtn: string;
  kioskNetworkErr: string;
  // Display
  displayTitle: string;
  displayNotConfigured: string;
  displayStale: (time: string) => string;
  displayEnableAudioFs: string;
  displayFullscreen: string;
  displayStyleLabel: string;
  displayStyles: Record<string, string>;
  displayInQueue: string;
  displayCalling: string;
  displayServing: string;
  displayWindowFree: string;
  displayWindow: string;
  displayProceedTo: (win: string) => string;
  displayServingMin: (m: number) => string;
  displayServingNow: string;
  displayPleaseWait: string;
  displayGetReady: string;
  displayNextUp: string;
  displayNextBadge: string;
  displayNthInLine: (n: number) => string;
  displayNoQueue: string;
  displayApproachFree: string;
  displayQueueHeading: string;
  displayLegendPos: string;
  displayLegendTicket: string;
  displayMoreCount: (n: number) => string;
  displayNoMore: string;
  displayWaitingHeading: string;
  displayWaitingShort: string;
  displayNobody: string;
  displayPrepareForWindow: (win: string) => string;
  displayLaterForWindow: (win: string) => string;
  displaySpeech: (ticket: string, win: string, repeat: boolean) => string;
  // Operator
  opWindowBadge: (num: string, name?: string | null) => string;
  opSync: string;
  opNoWindow: string;
  opWsOffline: string;
  opRefresh: string;
  opContOnTitle: string;
  opContOffTitle: string;
  opContOnSub: string;
  opContOffSub: string;
  opPauseAuto: string;
  opEnableCont: string;
  opUnclaimed: string;
  opClaimWindow: (num?: string) => string;
  opTakenOtherTab: string;
  opTakenOtherTabDesc: (name: string) => string;
  opTakeOver: string;
  opOccupiedBy: (name: string) => string;
  opOccupiedDesc: string;
  opAdminOverride: string;
  opActiveTicket: string;
  opInSystem: string;
  opNoShowIn: (s: number) => string;
  opStartService: string;
  opRecall: string;
  opMarkNoShow: string;
  opCompleteCallNext: string;
  opCompleteCallNextSecondary: string;
  opCompleteBreak: string;
  opCompleteVisit: string;
  opReadyNext: string;
  opCallNext: string;
  opWsUnlockHint: string;
  opMyQueue: string;
  opAllQueue: string;
  opQueueEmpty: string;
  opCallBtn: string;
  opVip: string;
  opBypassPrompt: (num: string) => string;
  opCols: [string, string, string, string, string, string, string, string];
  opStatsTitle: string;
  opStatsErr: string;
  opStatsLoading: string;
  opWaitingCount: string;
  opLongestWait: string;
  opServedToday: string;
  opAvgService: string;
  opNoShows: string;
  opServiceBreakdown: string;
  opNoCompletedYet: string;
  statuses: Record<'waiting' | 'called' | 'serving' | 'done' | 'no_show' | 'cancelled', string>;
  // Desk
  deskTitle: string;
  deskNoPermission: string;
  deskIssueHeading: string;
  deskPriorityBoost: string;
  deskAutoPrint: string;
  deskLoadingReasons: string;
  deskLastTicket: string;
  deskNoneYet: string;
  deskPrintStatus: string;
  deskMockHint: string;
  deskPrintBtn: string;
  deskRetryPrint: string;
  printStatuses: Record<string, string>;
  // Admin
  adminTitle: string;
  adminOnly: string;
  adminSections: Record<'queue' | 'reasons' | 'services' | 'windows' | 'users' | 'settings' | 'stats' | 'audit', string>;
  adminLiveQueue: string;
  adminNoActive: string;
  adminCancelPrompt: string;
  adminCancel: string;
  adminRemovePriority: string;
  adminSetPriority: string;
  adminRequeue: string;
  adminTreeHeading: string;
  adminAddCat: string;
  adminAddAction: string;
  adminCatTag: string;
  adminDisabledTag: string;
  adminTreeEmpty: string;
  adminSelectNodeHint: string;
  adminSave: string;
  adminSaving: string;
  adminSaved: string;
  adminDelete: string;
  adminPreviewLabel: string;
  adminServicesHeading: string;
  adminNewService: string;
  adminWindowsHeading: string;
  adminDisplayStyle: string;
  adminShowStyleSwitcher: string;
  adminStyleSwitcherHint: string;
  adminNewWindow: string;
  adminPinnedWindows: (n: number) => string;
  adminUsersHeading: string;
  adminNewUser: string;
  adminResetPw: string;
  adminDisable: string;
  adminEnable: string;
  adminEdit: string;
  adminSettingsHeading: string;
  adminReceiptTemplate: string;
  adminReceiptPreview: string;
  adminCalibrationBtn: string;
  adminAdvancedJson: string;
  adminSaveSettings: string;
  adminStatsHeading: string;
  adminFrom: string;
  adminTo: string;
  adminNoData: string;
  adminAuditHeading: string;
  adminRefresh: string;
  adminFaviconHeading: string;
  adminUploadApply: string;
  adminResetDefault: string;
  adminActionsCol: string;
  adminServiceCols: [string, string, string, string, string];
  adminWindowCols: [string, string, string, string, string];
  adminUserCols: [string, string, string, string, string, string];
  adminStatsCols: [string, string, string, string, string, string, string, string];
  adminAuditCols: [string, string, string, string];
  adminExportCsv: string;
  adminWinEditTitle: string;
  adminWinNewTitle: string;
  adminWinNumLabel: string;
  adminWinNameLabel: string;
  adminClearName: string;
  adminAutoPrintKiosk: string;
  adminPrintMethod: string;
  adminPrintDriver: string;
  adminPrintFlags: Record<'showService' | 'showReason' | 'showDateTime' | 'showPosition' | 'showEta', string>;
  adminLayoutLegend: string;
  adminRollWidth: string;
  adminReceiptHeader: string;
  adminReceiptSubheader: string;
  adminReceiptCustom: string;
  adminReceiptFooter: string;
  adminBaseline: string;
  adminPaperSavings: (pct: number) => string;
  adminFaviconFileLabel: string;
  adminNodeForm: {
    category: string;
    action: string;
    title: string;
    subtitle: string;
    confirmation: string;
    service: string;
    icon: string;
    color: string;
    parent: string;
    visible: string;
    activeHint: string;
    hiddenHint: string;
    moveParent: string;
    up: string;
    down: string;
  };
}

const DICTIONARIES: Record<Locale, UiDictionary> = {
  en: {
    appTitle: 'ClinicQueue — Electronic Queue System',
    langLabel: 'Language',
    connected: 'connected',
    offline: 'offline',
    loading: 'Loading…',
    back: '⬅ Back',
    home: '🏠 Home',
    mainMenu: '🏠 Main Menu',
    signIn: 'Sign In',
    signingIn: 'Signing in…',
    signOut: 'Sign Out',
    username: 'Username',
    password: 'Password',
    signInError: 'Sign-in failed',
    changeTempPw: 'Change Temporary Password',
    currentTempPw: 'Current (temporary) password',
    newPwMin8: 'New password (min. 8 characters)',
    confirmNewPw: 'Confirm new password',
    pwMismatch: 'New passwords do not match',
    updatePw: 'Update Password',
    emptyReasons: 'No visit reasons configured yet — configure them in the Admin panel.',
    etaLessThanMin: '< 1 min',
    etaApproxMin: (m) => `~${m} min`,
    ageSec: (s) => `${s}s`,
    ageMinSec: (m, s) => `${m}m ${s}s`,
    ageHrMin: (h, m) => `${h}h ${m}m`,
    hubTitle: 'ClinicQueue — Electronic Queue System',
    hubSub: 'Five real-time browser panels powered by a single Node.js + SQLite WAL + WebSocket process.',
    hubPanels: {
      kiosk: ['🖥 Visitor Kiosk', 'Touchscreen self-service terminal: branching visit-reason tree, ticket issuance & receipt printing.'],
      operator: ['🧑‍💼 Operator Console', 'Window lease, weighted-priority next call, continuous service mode, and live shift metrics.'],
      display: ['📺 Public TV Display', 'Dual-window call display, real-time waiting queue, audio chime & voice announcements.'],
      admin: ['⚙️ Admin & Analytics', 'Reason tree builder, service priority weights, window routing, RBAC, stats & CSV export.'],
      desk: ['🛎 Reception Desk', 'Staff-assisted ticket issuance with optional VIP priority boost and print queue.'],
    },
    kioskOffline: '⚠ Server connection lost. Ticket issuance is paused until reconnected.',
    kioskIssuing: 'Issuing Ticket…',
    kioskGetTicket: '✅ Get Ticket',
    kioskPrintPrinting: 'Printing your ticket…',
    kioskPrintError: 'Unable to reach printer',
    kioskPrintDone: 'Please take your printed ticket',
    kioskPrintErrorSub: 'Tap Reprint Ticket below to try again',
    kioskPrintDoneSub: 'Sent to receipt printer. If paper did not feed, tap Reprint Ticket.',
    kioskYourTicket: 'Your Ticket Number',
    kioskReturnIn: (s) => `Returning to main menu in ${s}s`,
    kioskPosInQueue: 'Position in service queue:',
    kioskEstWait: 'Estimated wait time:',
    kioskNowCalling: 'Now Calling! Please proceed to',
    kioskWindowLabel: 'Window',
    kioskNoShow: 'Missed call. Please contact Reception to rejoin the queue.',
    kioskDone: 'Service completed. Thank you!',
    kioskCancelled: 'Ticket cancelled.',
    kioskReprint: '🖨️ Reprint Ticket',
    kioskFinishBtn: 'Done',
    kioskNetworkErr: 'Unable to reach server. Please retry — your ticket will not be duplicated.',
    displayTitle: 'Queue Display',
    displayNotConfigured: 'Display not configured: select two windows in Admin → Windows',
    displayStale: (time) => `⚠ Server connection lost; showing cached state from ${time}`,
    displayEnableAudioFs: '🔊 Enable Audio & Fullscreen',
    displayFullscreen: '⛶ Fullscreen',
    displayStyleLabel: 'Board Layout:',
    displayStyles: {
      flow: 'Flow (Default)',
      arrow: 'Arrow Classic',
      arrow_refined: 'Arrow Refined',
      shared: 'Shared Queue',
      split: 'Split View',
      columns: 'Dual Columns',
      classic: 'Minimal Dark',
    },
    displayInQueue: 'Waiting',
    displayCalling: 'Now Calling',
    displayServing: 'In Service',
    displayWindowFree: 'Window Open',
    displayWindow: 'Window',
    displayProceedTo: (win) => `Please proceed to Window ${win}`,
    displayServingMin: (m) => `Serving · ${m} min`,
    displayServingNow: 'Now serving',
    displayPleaseWait: 'Please wait for next call',
    displayGetReady: 'Get Ready',
    displayNextUp: 'next to be called',
    displayNextBadge: 'Next',
    displayNthInLine: (n) => `#${n} in line`,
    displayNoQueue: 'No waiting queue.',
    displayApproachFree: 'Please approach an open window',
    displayQueueHeading: 'Waiting Queue',
    displayLegendPos: 'pos',
    displayLegendTicket: 'ticket',
    displayMoreCount: (n) => `+${n} more`,
    displayNoMore: 'No additional tickets waiting',
    displayWaitingHeading: 'Waiting for Call',
    displayWaitingShort: 'Waiting',
    displayNobody: 'Queue is empty',
    displayPrepareForWindow: (win) => `Next for Window ${win}:`,
    displayLaterForWindow: (win) => `UPCOMING FOR WINDOW ${win}`,
    displaySpeech: (ticket, win, repeat) => `Ticket ${ticket}. ${repeat ? 'Repeat call. ' : ''}Please proceed to window ${win}.`,
    opWindowBadge: (num, name) => `Window ${num}${name ? ` · ${name}` : ''}`,
    opSync: 'sync:',
    opNoWindow: 'No service window assigned to this operator. Please contact an administrator.',
    opWsOffline: 'WebSocket offline: calling next ticket is paused. You can still finish the current session.',
    opRefresh: 'Refresh State',
    opContOnTitle: 'Continuous Flow Active (auto-call next)',
    opContOffTitle: 'Manual Dispatch Mode (paused between calls)',
    opContOnSub: 'Completing a ticket atomically calls the next highest-weighted visitor (button or Enter)',
    opContOffSub: 'Completing a ticket frees the window until you manually call the next visitor',
    opPauseAuto: '⏸ Pause Auto-Call',
    opEnableCont: '▶ Enable Continuous Flow',
    opUnclaimed: 'Workstation Unclaimed',
    opClaimWindow: (num) => `Claim Window ${num ?? ''}`,
    opTakenOtherTab: 'Window Active in Another Tab or Session',
    opTakenOtherTabDesc: (name) => `This account (${name}) holds the lease in another browser session. Take over here to send commands.`,
    opTakeOver: 'Take Over Here',
    opOccupiedBy: (name) => `Window Occupied by ${name}`,
    opOccupiedDesc: 'Commands are locked while another operator holds the active lease.',
    opAdminOverride: 'Operating in Administrator override mode (no lease required)',
    opActiveTicket: 'Active Ticket',
    opInSystem: 'in system',
    opNoShowIn: (s) => `no-show timeout in ${s}s`,
    opStartService: '▶ Start Service (Enter)',
    opRecall: '🔁 Recall Visitor',
    opMarkNoShow: '✖ Mark No-Show',
    opCompleteCallNext: '✔ Complete & Call Next (Enter)',
    opCompleteCallNextSecondary: '✔ Complete & Call Next',
    opCompleteBreak: '⏸ Complete & Take Break',
    opCompleteVisit: '✔ Complete Visit (Enter)',
    opReadyNext: 'Ready for Next Visitor',
    opCallNext: '⏭ Call Next Visitor (Enter)',
    opWsUnlockHint: 'WebSocket offline — call controls unlock upon reconnection.',
    opMyQueue: 'My Queue',
    opAllQueue: 'All Active',
    opQueueEmpty: 'Queue is empty',
    opCallBtn: 'Call',
    opVip: '⬆ VIP',
    opBypassPrompt: (num) => `Out-of-order call (${num}). Specify FIFO bypass reason:`,
    opCols: ['Ticket', 'Service', 'Reason', 'Status', 'Pos', 'Waiting', 'Priority', 'Window'],
    opStatsTitle: 'Live Queue & Today\'s Shift',
    opStatsErr: 'Statistics temporarily unavailable; showing cached values.',
    opStatsLoading: 'Loading shift metrics…',
    opWaitingCount: 'Waiting in queue:',
    opLongestWait: 'Longest wait:',
    opServedToday: 'Served today:',
    opAvgService: 'Avg service time:',
    opNoShows: 'No-shows:',
    opServiceBreakdown: 'Service breakdown & recent visits',
    opNoCompletedYet: 'No completed visits yet',
    statuses: { waiting: 'waiting', called: 'called', serving: 'serving', done: 'done', no_show: 'no-show', cancelled: 'cancelled' },
    deskTitle: 'Reception Desk',
    deskNoPermission: 'Your account does not have ticket-issuance permission (desk.issue).',
    deskIssueHeading: 'Issue Ticket',
    deskPriorityBoost: 'Priority Boost (+10)',
    deskAutoPrint: 'Auto-print receipt',
    deskLoadingReasons: 'Loading visit reasons…',
    deskLastTicket: 'Last Issued Ticket',
    deskNoneYet: 'No tickets issued in this session yet.',
    deskPrintStatus: 'Print status:',
    deskMockHint: 'In mock mode jobs are logged without feeding paper.',
    deskPrintBtn: '🖨 Print',
    deskRetryPrint: '⚠ Retry Print (New Job)',
    printStatuses: { queued: 'queued', printing: 'printing', succeeded: 'printed', failed: 'failed — check printer', unknown: 'unknown (possible duplicate)' },
    adminTitle: 'Administration',
    adminOnly: 'Administrators only.',
    adminSections: {
      queue: '📋 Live Queue',
      reasons: '🌳 Reason Tree',
      services: '🧾 Services',
      windows: '🖥️ Windows',
      users: '👥 Users',
      settings: '⚙️ Settings',
      stats: '📈 Analytics',
      audit: '🔍 Audit Log',
    },
    adminLiveQueue: 'Live Queue Monitor',
    adminNoActive: 'No active tickets in queue',
    adminCancelPrompt: 'Cancellation reason?',
    adminCancel: 'Cancel',
    adminRemovePriority: 'Clear Priority',
    adminSetPriority: 'VIP Priority',
    adminRequeue: 'Return to Queue',
    adminTreeHeading: 'Visit Reason Tree Builder',
    adminAddCat: '+ Category',
    adminAddAction: '+ Service Action',
    adminCatTag: 'category',
    adminDisabledTag: 'off',
    adminTreeEmpty: 'Tree is empty — create your first category.',
    adminSelectNodeHint: 'Select a node on the left to edit its title, icon, accent color, and hierarchy.',
    adminSave: '💾 Save Changes',
    adminSaving: 'Saving…',
    adminSaved: 'Saved',
    adminDelete: '🗑 Delete',
    adminPreviewLabel: 'Kiosk touch tile preview:',
    adminServicesHeading: 'Services (Queues, Prefixes & Priority Weights)',
    adminNewService: '+ New Service',
    adminWindowsHeading: 'Service Windows & TV Display',
    adminDisplayStyle: 'TV Display Theme:',
    adminShowStyleSwitcher: 'Show live theme switcher bar on TV display',
    adminStyleSwitcherHint: 'Useful for previewing layouts; disable on dedicated lobby TV screens.',
    adminNewWindow: '+ New Window',
    adminPinnedWindows: (n) => `${n}/2 windows pinned to TV display`,
    adminUsersHeading: 'Users & Role Capabilities',
    adminNewUser: '+ New User',
    adminResetPw: 'Reset Password',
    adminDisable: 'Disable',
    adminEnable: 'Enable',
    adminEdit: 'Edit',
    adminSettingsHeading: 'System Settings',
    adminReceiptTemplate: 'Thermal Receipt Template',
    adminReceiptPreview: 'Receipt Preview',
    adminCalibrationBtn: '🖨 Print Calibration Test',
    adminAdvancedJson: 'Advanced Configuration (JSON)',
    adminSaveSettings: '💾 Save Settings',
    adminStatsHeading: 'Clinic Analytics & Throughput',
    adminFrom: 'From',
    adminTo: 'To',
    adminNoData: 'No data for selected range',
    adminAuditHeading: 'Audit Trail (Last 7 Days)',
    adminRefresh: '↻ Refresh',
    adminFaviconHeading: 'Browser Tab Icon (Favicon)',
    adminUploadApply: 'Upload & Apply',
    adminResetDefault: 'Reset to Default',
    adminActionsCol: 'Actions',
    adminServiceCols: ['Prefix', 'Service Name', 'Avg Duration (s)', 'Base Priority', 'Enabled'],
    adminWindowCols: ['Window', 'Name', 'Routed Services', 'TV Display', 'Enabled'],
    adminUserCols: ['Username', 'Display Name', 'Role', 'Desk Capabilities', 'Assigned Window', 'Enabled'],
    adminStatsCols: ['Date', 'Issued', 'Served', 'No-Show', 'Cancelled', 'No-Show %', 'Avg Wait', 'Avg Service'],
    adminAuditCols: ['Timestamp', 'Actor', 'Action', 'Entity'],
    adminExportCsv: '⬇ Export CSV',
    adminWinEditTitle: 'Edit Service Window',
    adminWinNewTitle: 'New Service Window',
    adminWinNumLabel: 'Window Number',
    adminWinNameLabel: 'Window Name / Role',
    adminClearName: 'Clear Name',
    adminAutoPrintKiosk: 'Auto-print ticket at visitor kiosk',
    adminPrintMethod: 'Print Method',
    adminPrintDriver: 'Server Print Driver',
    adminPrintFlags: {
      showService: 'Show service name',
      showReason: 'Show visit reason',
      showDateTime: 'Show date & timestamp',
      showPosition: 'Show queue position',
      showEta: 'Show estimated wait time (ETA)',
    },
    adminLayoutLegend: 'Layout & Paper Savings',
    adminRollWidth: 'Thermal Roll Width',
    adminReceiptHeader: 'Receipt Header',
    adminReceiptSubheader: 'Subheader / Branch',
    adminReceiptCustom: 'Custom Notice',
    adminReceiptFooter: 'Footer Text',
    adminBaseline: 'Baseline',
    adminPaperSavings: (pct) => `−${pct}% paper`,
    adminFaviconFileLabel: 'Select Icon (up to 256 KB)',
    adminNodeForm: {
      category: 'Category',
      action: 'Service Action',
      title: 'Button Title',
      subtitle: 'Subtitle (optional)',
      confirmation: 'Kiosk Confirmation Prompt',
      service: 'Service (Queue & Prefix)',
      icon: 'Icon',
      color: 'Accent Color (#rrggbb)',
      parent: 'Parent Category',
      visible: 'Visible on Kiosk',
      activeHint: 'active on kiosk',
      hiddenHint: 'subtree hidden',
      moveParent: '📦 Move Under Parent',
      up: '⬆ Up',
      down: '⬇ Down',
    },
  },

  'zh-HK': {
    appTitle: 'ClinicQueue — 醫療電子輪候系統',
    langLabel: '語言選擇',
    connected: '已連線',
    offline: '離線',
    loading: '載入中…',
    back: '⬅ 返回',
    home: '🏠 主頁',
    mainMenu: '🏠 返回主目錄',
    signIn: '登入',
    signingIn: '登入中…',
    signOut: '登出',
    username: '用戶名稱',
    password: '密碼',
    signInError: '登入失敗',
    changeTempPw: '更改臨時密碼',
    currentTempPw: '現有（臨時）密碼',
    newPwMin8: '新密碼（最少 8 個字元）',
    confirmNewPw: '確認新密碼',
    pwMismatch: '兩次輸入的新密碼不一致',
    updatePw: '更新密碼',
    emptyReasons: '尚未設定服務項目，請聯絡系統管理員於後台配置。',
    etaLessThanMin: '少於 1 分鐘',
    etaApproxMin: (m) => `約 ${m} 分鐘`,
    ageSec: (s) => `${s} 秒`,
    ageMinSec: (m, s) => `${m} 分 ${s} 秒`,
    ageHrMin: (h, m) => `${h} 小時 ${m} 分`,
    hubTitle: 'ClinicQueue — 醫療電子輪候系統',
    hubSub: '單一 Node.js + SQLite WAL + WebSocket 進程驅動五大即時瀏覽器介面。',
    hubPanels: {
      kiosk: ['🖥 自助取籌機', '大螢幕觸控自助介面：多層級服務分類樹、即時發籌與熱感紙列印。'],
      operator: ['🧑‍💼 櫃檯職員控制台', '櫃檯租約鎖定、加權優先自動叫號、連續叫號模式及即時當值統計。'],
      display: ['📺 候診室電視大屏', '雙櫃檯特大叫號顯示、即時輪候隊列、提示音效及廣東話／英文語音廣播。'],
      admin: ['⚙️ 系統管理與分析', '服務分類樹編輯器、優先權重設定、櫃檯分流、權限管理與 CSV 報表匯出。'],
      desk: ['🛎 接待處發籌台', '職員協助發籌介面，支援 VIP 優先加權 (+10) 與列印隊列追蹤。'],
    },
    kioskOffline: '⚠ 伺服器連線中斷，系統將於恢復連線後自動繼續發籌。',
    kioskIssuing: '正在發籌…',
    kioskGetTicket: '✅ 領取籌號',
    kioskPrintPrinting: '正在列印您的籌號…',
    kioskPrintError: '無法連接列印機',
    kioskPrintDone: '請取走您的紙本籌號',
    kioskPrintErrorSub: '請點擊下方「重新列印」再試一次',
    kioskPrintDoneSub: '已傳送至列印機。如未出紙，請按「重新列印」。',
    kioskYourTicket: '您的輪候籌號',
    kioskReturnIn: (s) => `${s} 秒後自動返回主目錄`,
    kioskPosInQueue: '此服務輪候次序：',
    kioskEstWait: '預計等候時間：',
    kioskNowCalling: '現正叫號！請前往',
    kioskWindowLabel: '號櫃檯',
    kioskNoShow: '過號未到，請聯絡接待處重新排隊。',
    kioskDone: '服務已完成，多謝惠顧！',
    kioskCancelled: '此籌號已取消。',
    kioskReprint: '🖨️ 重新列印籌號',
    kioskFinishBtn: '完成',
    kioskNetworkErr: '無法連接伺服器，請重試——系統具備冪等保護，不會重複發籌。',
    displayTitle: '電子叫號顯示屏',
    displayNotConfigured: '顯示屏尚未配置：請於管理後台選擇兩個顯示櫃檯',
    displayStale: (time) => `⚠ 伺服器連線中斷；目前顯示 ${time} 的快取狀態`,
    displayEnableAudioFs: '🔊 開啟語音提示及全螢幕',
    displayFullscreen: '⛶ 全螢幕顯示',
    displayStyleLabel: '版面風格：',
    displayStyles: {
      flow: '現代流式 (預設)',
      arrow: '箭頭經典版',
      arrow_refined: '箭頭精緻版',
      shared: '共用輪候版',
      split: '左右分欄版',
      columns: '雙欄網格版',
      classic: '簡約深色版',
    },
    displayInQueue: '輪候人數',
    displayCalling: '現正叫號',
    displayServing: '正在辦理',
    displayWindowFree: '櫃檯空閒',
    displayWindow: '櫃檯',
    displayProceedTo: (win) => `請前往 ${win} 號櫃檯`,
    displayServingMin: (m) => `辦理中 · ${m} 分鐘`,
    displayServingNow: '正在辦理',
    displayPleaseWait: '請耐心等候叫號',
    displayGetReady: '請作準備',
    displayNextUp: '即將叫號籌號',
    displayNextBadge: '下一位',
    displayNthInLine: (n) => `第 ${n} 位輪候`,
    displayNoQueue: '目前無人輪候。',
    displayApproachFree: '請直接前往空閒櫃檯辦理',
    displayQueueHeading: '輪候隊列',
    displayLegendPos: '次序',
    displayLegendTicket: '籌號',
    displayMoreCount: (n) => `另有 ${n} 位`,
    displayNoMore: '其餘隊列為空',
    displayWaitingHeading: '等候叫號',
    displayWaitingShort: '輪候中',
    displayNobody: '目前沒有輪候人士',
    displayPrepareForWindow: (win) => `準備前往 ${win} 號櫃檯：`,
    displayLaterForWindow: (win) => `${win} 號櫃檯後續隊列`,
    displaySpeech: (ticket, win, repeat) => `${repeat ? '再次呼叫，' : ''}請 ${ticket} 號，前往 ${win} 號櫃檯。`,
    opWindowBadge: (num, name) => `${num} 號櫃檯${name ? ` · ${name}` : ''}`,
    opSync: '同步：',
    opNoWindow: '您的帳戶尚未指派服務櫃檯，請聯絡管理員。',
    opWsOffline: 'WebSocket 離線：叫號按鈕已暫停，您仍可完成當前服務。',
    opRefresh: '重新整理狀態',
    opContOnTitle: '連續服務模式已啟用（自動叫下一位）',
    opContOffTitle: '手動叫號模式（每次完成後暫停）',
    opContOnSub: '完成當前籌號時自動以加權演算法呼叫下一位輪候人士（按鈕或按 Enter）',
    opContOffSub: '完成當前籌號後櫃檯保持空閒，待您手動呼叫下一位',
    opPauseAuto: '⏸ 暫停自動叫號',
    opEnableCont: '▶ 啟用連續服務',
    opUnclaimed: '櫃檯尚未登入佔用',
    opClaimWindow: (num) => `佔用 ${num ?? ''} 號櫃檯`,
    opTakenOtherTab: '此帳戶已於另一視窗佔用櫃檯',
    opTakenOtherTabDesc: (name) => `帳戶（${name}）正在另一分頁操作。點擊下方按鈕即可接管此櫃檯控制權。`,
    opTakeOver: '於此視窗接管',
    opOccupiedBy: (name) => `櫃檯正由 ${name} 使用中`,
    opOccupiedDesc: '另一位職員持有此櫃檯的即時租約，目前無法發送指令。',
    opAdminOverride: '系統管理員覆寫模式（無需佔用租約）',
    opActiveTicket: '當前辦理籌號',
    opInSystem: '已輪候',
    opNoShowIn: (s) => `${s} 秒後自動標記過號`,
    opStartService: '▶ 開始辦理 (Enter)',
    opRecall: '🔁 重新叫號',
    opMarkNoShow: '✖ 標記過號',
    opCompleteCallNext: '✔ 完成並叫下一位 (Enter)',
    opCompleteCallNextSecondary: '✔ 完成並叫下一位',
    opCompleteBreak: '⏸ 完成並暫休',
    opCompleteVisit: '✔ 完成服務 (Enter)',
    opReadyNext: '櫃檯就緒，等待叫號',
    opCallNext: '⏭ 呼叫下一位 (Enter)',
    opWsUnlockHint: 'WebSocket 離線——恢復連線後自動解鎖叫號功能。',
    opMyQueue: '本櫃檯隊列',
    opAllQueue: '全院輪候總表',
    opQueueEmpty: '目前隊列為空',
    opCallBtn: '指定叫號',
    opVip: '⬆ 優先',
    opBypassPrompt: (num) => `插隊指定叫號（${num}）。請填寫原因以記入審計日誌：`,
    opCols: ['籌號', '服務類別', '項目', '狀態', '次序', '等候時間', '優先級', '櫃檯'],
    opStatsTitle: '即時隊列及今日當值數據',
    opStatsErr: '統計暫時無法更新，目前顯示快取數據。',
    opStatsLoading: '載入統計中…',
    opWaitingCount: '現正輪候：',
    opLongestWait: '最長等候：',
    opServedToday: '今日已辦理：',
    opAvgService: '平均辦理時間：',
    opNoShows: '過號次數：',
    opServiceBreakdown: '各服務分類統計及近期紀錄',
    opNoCompletedYet: '今日尚未有已完成個案',
    statuses: { waiting: '輪候中', called: '叫號中', serving: '辦理中', done: '已完成', no_show: '過號', cancelled: '已取消' },
    deskTitle: '接待處發籌台',
    deskNoPermission: '您的帳戶沒有發籌權限 (desk.issue)。',
    deskIssueHeading: '協助發籌',
    deskPriorityBoost: 'VIP 優先加權 (+10)',
    deskAutoPrint: '自動列印紙本籌號',
    deskLoadingReasons: '載入服務項目中…',
    deskLastTicket: '最近發出籌號',
    deskNoneYet: '本時段尚未發出任何籌號。',
    deskPrintStatus: '列印狀態：',
    deskMockHint: '模擬列印模式下系統僅記錄任務而不驅動實體紙張。',
    deskPrintBtn: '🖨 列印',
    deskRetryPrint: '⚠ 重新列印（新任務）',
    printStatuses: { queued: '排隊中', printing: '列印中', succeeded: '已完成', failed: '失敗——請檢查列印機', unknown: '狀態不明（請防重複出紙）' },
    adminTitle: '系統管理後台',
    adminOnly: '僅限系統管理員存取。',
    adminSections: {
      queue: '📋 即時隊列',
      reasons: '🌳 服務分類樹',
      services: '🧾 服務與權重',
      windows: '🖥️ 櫃檯與大屏',
      users: '👥 用戶與權限',
      settings: '⚙️ 系統設定',
      stats: '📈 營運分析',
      audit: '🔍 審計日誌',
    },
    adminLiveQueue: '即時隊列監控',
    adminNoActive: '目前沒有活躍籌號',
    adminCancelPrompt: '請輸入取消原因：',
    adminCancel: '取消',
    adminRemovePriority: '取消優先',
    adminSetPriority: '設為優先',
    adminRequeue: '重新入隊',
    adminTreeHeading: '觸控取籌分類樹編輯器',
    adminAddCat: '+ 新增分類',
    adminAddAction: '+ 新增服務按鈕',
    adminCatTag: '分類',
    adminDisabledTag: '停用',
    adminTreeEmpty: '目前未有節點——請建立第一個分類。',
    adminSelectNodeHint: '請點擊左側節點以編輯標題、圖示、配色及層級順序。',
    adminSave: '💾 儲存變更',
    adminSaving: '儲存中…',
    adminSaved: '已儲存',
    adminDelete: '🗑 刪除',
    adminPreviewLabel: '取籌機按鈕即時預覽：',
    adminServicesHeading: '服務隊列、籌號字首與優先權重',
    adminNewService: '+ 新增服務',
    adminWindowsHeading: '服務櫃檯與候診大屏設定',
    adminDisplayStyle: '顯示屏版面風格：',
    adminShowStyleSwitcher: '於電視顯示屏底部顯示風格切換列',
    adminStyleSwitcherHint: '供測試比較版面使用；正式營運建議關閉。',
    adminNewWindow: '+ 新增櫃檯',
    adminPinnedWindows: (n) => `已釘選 ${n}/2 個櫃檯至電視大屏`,
    adminUsersHeading: '職員帳戶與角色權限',
    adminNewUser: '+ 新增用戶',
    adminResetPw: '重設密碼',
    adminDisable: '停用',
    adminEnable: '啟用',
    adminEdit: '編輯',
    adminSettingsHeading: '系統設定',
    adminReceiptTemplate: '熱感紙籌號範本',
    adminReceiptPreview: '列印預覽',
    adminCalibrationBtn: '🖨 列印尺寸校準頁',
    adminAdvancedJson: '進階設定 (JSON)',
    adminSaveSettings: '💾 儲存設定',
    adminStatsHeading: '診所輪候效率與吞吐量統計',
    adminFrom: '開始日期',
    adminTo: '結束日期',
    adminNoData: '所選期間沒有紀錄',
    adminAuditHeading: '系統審計日誌（近 7 天）',
    adminRefresh: '↻ 重新整理',
    adminFaviconHeading: '瀏覽器分頁圖示 (Favicon)',
    adminUploadApply: '上傳並套用',
    adminResetDefault: '重設為預設',
    adminActionsCol: '操作',
    adminServiceCols: ['字首', '服務名稱', '平均時長 (秒)', '基礎優先權', '狀態'],
    adminWindowCols: ['櫃檯', '名稱', '分流服務', '電視大屏', '狀態'],
    adminUserCols: ['用戶名', '顯示名稱', '角色', '接待台權限', '指派櫃檯', '狀態'],
    adminStatsCols: ['日期', '已發籌', '已辦理', '過號', '已取消', '過號率', '平均輪候', '平均辦理'],
    adminAuditCols: ['時間', '操作人', '動作', '項目'],
    adminExportCsv: '⬇ 匯出 CSV',
    adminWinEditTitle: '編輯服務櫃檯',
    adminWinNewTitle: '新增服務櫃檯',
    adminWinNumLabel: '櫃檯編號',
    adminWinNameLabel: '櫃檯名稱／職能',
    adminClearName: '清除名稱',
    adminAutoPrintKiosk: '自助取籌機自動列印紙本籌號',
    adminPrintMethod: '列印方式',
    adminPrintDriver: '伺服器列印驅動',
    adminPrintFlags: {
      showService: '顯示服務名稱',
      showReason: '顯示就診原因',
      showDateTime: '顯示日期及時間',
      showPosition: '顯示輪候次序',
      showEta: '顯示預計等候時間 (ETA)',
    },
    adminLayoutLegend: '版面與省紙模式',
    adminRollWidth: '熱感紙寬度',
    adminReceiptHeader: '籌號頁首標題',
    adminReceiptSubheader: '副標題／分院',
    adminReceiptCustom: '自訂提示文字',
    adminReceiptFooter: '頁尾文字',
    adminBaseline: '標準基準',
    adminPaperSavings: (pct) => `省紙 ${pct}%`,
    adminFaviconFileLabel: '選擇圖示檔案（上限 256 KB）',
    adminNodeForm: {
      category: '分類資料夾',
      action: '服務按鈕',
      title: '按鈕標題',
      subtitle: '副標題（選填）',
      confirmation: '取籌機確認提示文字',
      service: '對應服務隊列',
      icon: '圖示',
      color: '強調色 (#rrggbb)',
      parent: '上層分類',
      visible: '於取籌機顯示',
      activeHint: '取籌機可見',
      hiddenHint: '已隱藏此分支',
      moveParent: '📦 移至上層分類',
      up: '⬆ 上移',
      down: '⬇ 下移',
    },
  },

  ru: {
    appTitle: 'ClinicQueue — Электронная очередь',
    langLabel: 'Язык интерфейса',
    connected: 'связь есть',
    offline: 'нет связи',
    loading: 'Загрузка…',
    back: '⬅ Назад',
    home: '🏠 Главная',
    mainMenu: '🏠 На главную',
    signIn: 'Войти',
    signingIn: 'Входим…',
    signOut: 'Выйти',
    username: 'Логин',
    password: 'Пароль',
    signInError: 'Ошибка входа',
    changeTempPw: 'Смена временного пароля',
    currentTempPw: 'Текущий (временный) пароль',
    newPwMin8: 'Новый пароль (мин. 8 символов)',
    confirmNewPw: 'Повторите новый пароль',
    pwMismatch: 'Новые пароли не совпадают',
    updatePw: 'Сменить пароль',
    emptyReasons: 'Здесь пока пусто — причины обращения настраиваются в админ-панели.',
    etaLessThanMin: '< 1 мин',
    etaApproxMin: (m) => `≈ ${m} мин`,
    ageSec: (s) => `${s} с`,
    ageMinSec: (m, s) => `${m} мин ${s} с`,
    ageHrMin: (h, m) => `${h} ч ${m} мин`,
    hubTitle: 'ClinicQueue — Электронная очередь',
    hubSub: 'Пять браузерных панелей реального времени на одном процессе Node.js + SQLite WAL + WebSocket.',
    hubPanels: {
      kiosk: ['🖥 Киоск посетителя', 'Сенсорный терминал: ветвящееся дерево причин, выдача талона и тихая печать чека.'],
      operator: ['🧑‍💼 Панель оператора', 'Lease окна, взвешенный вызов следующего, непрерывный приём и статистика смены.'],
      display: ['📺 Табло зала ожидания', 'Два окна вызова, очередь ожидания, звуковой сигнал и голосовое объявление.'],
      admin: ['⚙️ Админ и аналитика', 'Конструктор дерева причин, веса приоритетов, маршрутизация окон, права и CSV.'],
      desk: ['🛎 Стойка выдачи', 'Ручная выдача талонов с возможностью приоритета (+10) и очередью печати.'],
    },
    kioskOffline: '⚠ Нет связи с сервером. Выдача талонов приостановлена до восстановления.',
    kioskIssuing: 'Выдаём талон…',
    kioskGetTicket: '✅ Получить талон',
    kioskPrintPrinting: 'Печатаем ваш талон…',
    kioskPrintError: 'Не удалось вызвать печать',
    kioskPrintDone: 'Возьмите напечатанный талон',
    kioskPrintErrorSub: 'Нажмите «Распечатать повторно» ниже',
    kioskPrintDoneSub: 'Задание отправлено на печать. Если чек не вышел, нажмите «Распечатать повторно».',
    kioskYourTicket: 'Ваш талон',
    kioskReturnIn: (s) => `Возврат в меню через ${s} сек.`,
    kioskPosInQueue: 'Позиция в очереди услуги:',
    kioskEstWait: 'Ожидаемое время:',
    kioskNowCalling: 'Ваш вызов! Пройдите к',
    kioskWindowLabel: 'Окно',
    kioskNoShow: 'Вы пропустили вызов. Обратитесь на стойку для возврата в очередь.',
    kioskDone: 'Обслужено. Спасибо!',
    kioskCancelled: 'Талон отменён.',
    kioskReprint: '🖨️ Распечатать повторно',
    kioskFinishBtn: 'Готово',
    kioskNetworkErr: 'Нет связи с сервером. Попробуйте ещё раз — повтор не создаст дубль талона.',
    displayTitle: 'Табло очереди',
    displayNotConfigured: 'Табло не настроено: выберите два окна в разделе Админ → Окна',
    displayStale: (time) => `⚠ Нет связи с сервером; показаны данные от ${time}`,
    displayEnableAudioFs: '🔊 Включить звук и полный экран',
    displayFullscreen: '⛶ Полный экран',
    displayStyleLabel: 'Вид табло:',
    displayStyles: {
      flow: 'Поток (по умолч.)',
      arrow: 'Стрелки (классика)',
      arrow_refined: 'Стрелки (обновл.)',
      shared: 'Общая очередь',
      split: 'Окна / Очередь',
      columns: 'Две колонки',
      classic: 'Тёмное',
    },
    displayInQueue: 'В очереди',
    displayCalling: 'Вызывается',
    displayServing: 'Идёт приём',
    displayWindowFree: 'Окно свободно',
    displayWindow: 'Окно',
    displayProceedTo: (win) => `Пройдите к окну ${win}`,
    displayServingMin: (m) => `Приём идёт ${m} мин`,
    displayServingNow: 'Идёт приём',
    displayPleaseWait: 'Ожидайте вызова',
    displayGetReady: 'Приготовьтесь',
    displayNextUp: 'следующие к окнам',
    displayNextBadge: 'следующий',
    displayNthInLine: (n) => `${n}-й в очереди`,
    displayNoQueue: 'Очереди нет.',
    displayApproachFree: 'Подходите к свободному окну',
    displayQueueHeading: 'Очередь',
    displayLegendPos: 'место',
    displayLegendTicket: 'талон',
    displayMoreCount: (n) => `ещё ${n}`,
    displayNoMore: 'Больше никого нет',
    displayWaitingHeading: 'В ожидании вызова',
    displayWaitingShort: 'Ожидают',
    displayNobody: 'Никого',
    displayPrepareForWindow: (win) => `Готовится к окну № ${win}:`,
    displayLaterForWindow: (win) => `ДАЛЕЕ В ОКНО № ${win}`,
    displaySpeech: (ticket, win, repeat) => `Талон ${ticket}. ${repeat ? 'Повторный вызов. ' : ''}Окно ${win}.`,
    opWindowBadge: (num, name) => `Окно ${num}${name ? ` · ${name}` : ''}`,
    opSync: 'снимок:',
    opNoWindow: 'Оператору не назначено окно. Обратитесь к администратору.',
    opWsOffline: 'Нет связи WebSocket: вызовы заблокированы. Текущий приём можно завершить.',
    opRefresh: 'Обновить состояние',
    opContOnTitle: 'Непрерывный приём активен (автовызов следующего)',
    opContOffTitle: 'Приём на паузе (ручной вызов)',
    opContOnSub: 'При завершении талона сразу вызывается следующий посетитель (кнопка или Enter)',
    opContOffSub: 'После завершения талона окно освобождается до ручного вызова',
    opPauseAuto: '⏸ Остановить приём (Пауза)',
    opEnableCont: '▶ Возобновить приём',
    opUnclaimed: 'Рабочее место свободно',
    opClaimWindow: (num) => `Занять окно ${num ?? ''}`,
    opTakenOtherTab: 'Окно занято в другой вкладке или сессии',
    opTakenOtherTabDesc: (name) => `Учётная запись (${name}) открыта в другом окне. Нажмите ниже, чтобы перехватить управление.`,
    opTakeOver: 'Продолжить здесь',
    opOccupiedBy: (name) => `Окно занято: ${name}`,
    opOccupiedDesc: 'Команды недоступны, пока рабочее место занято другой сессией.',
    opAdminOverride: 'Режим администратора (lease не требуется)',
    opActiveTicket: 'Текущий талон',
    opInSystem: 'ждёт в системе',
    opNoShowIn: (s) => `неявка через ${s} с`,
    opStartService: '▶ Начать обслуживание (Enter)',
    opRecall: '🔁 Повторить вызов',
    opMarkNoShow: '✖ Не пришёл',
    opCompleteCallNext: '✔ Завершить и вызвать следующего (Enter)',
    opCompleteCallNextSecondary: '✔ Завершить и вызвать следующего',
    opCompleteBreak: '⏸ Завершить и перерыв',
    opCompleteVisit: '✔ Завершить приём (Enter)',
    opReadyNext: 'Ожидание вызова',
    opCallNext: '⏭ Вызвать следующего (Enter)',
    opWsUnlockHint: 'Нет WS — кнопки вызова разблокируются после восстановления связи.',
    opMyQueue: 'Моя очередь',
    opAllQueue: 'Общая очередь',
    opQueueEmpty: 'Пусто',
    opCallBtn: 'Вызвать',
    opVip: '⬆ VIP',
    opBypassPrompt: (num) => `Вызов вне очереди (${num}). Укажите причину обхода FIFO:`,
    opCols: ['Талон', 'Услуга', 'Причина', 'Статус', 'Поз.', 'Ожидание', 'Приоритет', 'Окно'],
    opStatsTitle: 'Очередь и моя смена сегодня',
    opStatsErr: 'Статистика временно недоступна; показаны последние данные.',
    opStatsLoading: 'Загрузка статистики…',
    opWaitingCount: 'В очереди:',
    opLongestWait: 'Макс. ожидание:',
    opServedToday: 'Принято сегодня:',
    opAvgService: 'Среднее время:',
    opNoShows: 'Неявок:',
    opServiceBreakdown: 'Услуги и последние приёмы',
    opNoCompletedYet: 'Завершённых приёмов пока нет',
    statuses: { waiting: 'ожидает', called: 'вызван', serving: 'обслуживается', done: 'завершён', no_show: 'не пришёл', cancelled: 'отменён' },
    deskTitle: 'Стойка выдачи',
    deskNoPermission: 'У вашей учётной записи нет права выдачи талонов (desk.issue).',
    deskIssueHeading: 'Выдать талон',
    deskPriorityBoost: 'Повышенный приоритет (+10)',
    deskAutoPrint: 'Печатать автоматически',
    deskLoadingReasons: 'Загрузка дерева причин…',
    deskLastTicket: 'Последний талон',
    deskNoneYet: 'Ещё не выдавали.',
    deskPrintStatus: 'Печать:',
    deskMockHint: 'В mock-режиме задания логируются без печати бумаги.',
    deskPrintBtn: '🖨 Печатать',
    deskRetryPrint: '⚠ Повторить печать (новое задание)',
    printStatuses: { queued: 'в очереди', printing: 'печатаем', succeeded: 'напечатано', failed: 'ошибка — проверьте принтер', unknown: 'статус неизвестен' },
    adminTitle: 'Администрирование',
    adminOnly: 'Только для администраторов.',
    adminSections: {
      queue: '📋 Очередь',
      reasons: '🌳 Дерево причин',
      services: '🧾 Услуги',
      windows: '🖥️ Окна',
      users: '👥 Пользователи',
      settings: '⚙️ Настройки',
      stats: '📈 Статистика',
      audit: '🔍 Аудит',
    },
    adminLiveQueue: 'Текущая очередь',
    adminNoActive: 'Активных талонов нет',
    adminCancelPrompt: 'Причина отмены?',
    adminCancel: 'Отменить',
    adminRemovePriority: 'Снять приоритет',
    adminSetPriority: 'Приоритет',
    adminRequeue: 'Вернуть в очередь',
    adminTreeHeading: 'Дерево причин обращения',
    adminAddCat: '+ Категория',
    adminAddAction: '+ Кнопка-услуга',
    adminCatTag: 'категория',
    adminDisabledTag: 'выкл',
    adminTreeEmpty: 'Дерево пустое — создайте первую категорию.',
    adminSelectNodeHint: 'Выберите узел слева для редактирования текста, иконки, цвета и порядка.',
    adminSave: '💾 Сохранить',
    adminSaving: 'Сохранение…',
    adminSaved: 'Сохранено',
    adminDelete: '🗑 Удалить',
    adminPreviewLabel: 'Предпросмотр кнопки на киоске:',
    adminServicesHeading: 'Услуги (очереди, префиксы и веса приоритетов)',
    adminNewService: '+ Новая услуга',
    adminWindowsHeading: 'Окна приёма и табло',
    adminDisplayStyle: 'Стиль табло:',
    adminShowStyleSwitcher: 'Показывать переключатель стиля на табло',
    adminStyleSwitcherHint: 'Удобно для примерки макета; на боевом табло лучше выключить.',
    adminNewWindow: '+ Новое окно',
    adminPinnedWindows: (n) => `На табло закреплено ${n}/2 окна`,
    adminUsersHeading: 'Пользователи и права доступа',
    adminNewUser: '+ Новый пользователь',
    adminResetPw: 'Сброс пароля',
    adminDisable: 'Отключить',
    adminEnable: 'Включить',
    adminEdit: 'Изменить',
    adminSettingsHeading: 'Настройки системы',
    adminReceiptTemplate: 'Шаблон печати талона',
    adminReceiptPreview: 'Предпросмотр чека',
    adminCalibrationBtn: '🖨 Тест печати (калибровка)',
    adminAdvancedJson: 'Расширенные настройки (JSON)',
    adminSaveSettings: '💾 Сохранить настройки',
    adminStatsHeading: 'Статистика и пропускная способность',
    adminFrom: 'С',
    adminTo: 'По',
    adminNoData: 'Нет данных за период',
    adminAuditHeading: 'Журнал аудита (последние 7 дней)',
    adminRefresh: '↻ Обновить',
    adminFaviconHeading: 'Иконка вкладки (Favicon)',
    adminUploadApply: 'Загрузить и применить',
    adminResetDefault: 'Сбросить по умолчанию',
    adminActionsCol: 'Действия',
    adminServiceCols: ['Префикс', 'Услуга', 'Ср. время (с)', 'Базовый приоритет', 'Активна'],
    adminWindowCols: ['Окно', 'Название', 'Услуги окна', 'На табло', 'Активно'],
    adminUserCols: ['Логин', 'Имя', 'Роль', 'Права стойки', 'Окно', 'Активен'],
    adminStatsCols: ['Дата', 'Выдано', 'Принято', 'Неявка', 'Отменено', 'Неявка %', 'Ср. ожидание', 'Ср. приём'],
    adminAuditCols: ['Время', 'Пользователь', 'Действие', 'Объект'],
    adminExportCsv: '⬇ Экспорт CSV',
    adminWinEditTitle: 'Редактировать окно',
    adminWinNewTitle: 'Новое окно',
    adminWinNumLabel: 'Номер окна',
    adminWinNameLabel: 'Название / профиль окна',
    adminClearName: 'Очистить название',
    adminAutoPrintKiosk: 'Автопечать талона на киоске',
    adminPrintMethod: 'Способ печати',
    adminPrintDriver: 'Серверный драйвер печати',
    adminPrintFlags: {
      showService: 'Показывать название услуги',
      showReason: 'Показывать причину визита',
      showDateTime: 'Показывать дату и время',
      showPosition: 'Показывать позицию в очереди',
      showEta: 'Показывать ожидаемое время (ETA)',
    },
    adminLayoutLegend: 'Макет и экономия ленты',
    adminRollWidth: 'Ширина термоленты',
    adminReceiptHeader: 'Заголовок чека',
    adminReceiptSubheader: 'Подзаголовок / филиал',
    adminReceiptCustom: 'Дополнительный текст',
    adminReceiptFooter: 'Нижний колонтитул',
    adminBaseline: 'Базовый',
    adminPaperSavings: (pct) => `−${pct}% ленты`,
    adminFaviconFileLabel: 'Выберите иконку (до 256 КБ)',
    adminNodeForm: {
      category: 'Категория',
      action: 'Кнопка услуги',
      title: 'Заголовок кнопки',
      subtitle: 'Подзаголовок (необязательно)',
      confirmation: 'Текст подтверждения на киоске',
      service: 'Услуга (очередь и префикс)',
      icon: 'Иконка',
      color: 'Цвет акцента (#rrggbb)',
      parent: 'Родительская категория',
      visible: 'Показывать на киоске',
      activeHint: 'активна на киоске',
      hiddenHint: 'ветка скрыта',
      moveParent: '📦 Переместить в родителя',
      up: '⬆ Выше',
      down: '⬇ Ниже',
    },
  },
};

interface I18nCtx {
  lang: Locale;
  intl: string;
  t: UiDictionary;
  setLang: (next: Locale) => void;
  loc: (text: string | null | undefined) => string;
}

const Context = createContext<I18nCtx>({
  lang: 'en',
  intl: 'en-US',
  t: DICTIONARIES.en,
  setLang: () => undefined,
  loc: (s) => s ?? '',
});

export function I18nProvider({ children }: { children: ReactNode }): JSX.Element {
  const [lang, setLangState] = useState<Locale>(detectInitialLocale);

  const setLang = useCallback((next: Locale) => {
    setLangState(next);
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.set('lang', next);
        window.history.replaceState({}, '', url.toString());
      }
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = DICTIONARIES[lang].appTitle;
  }, [lang]);

  const loc = useCallback((text: string | null | undefined) => localizeText(text, lang), [lang]);

  return (
    <Context.Provider value={{ lang, intl: intlLocale(lang), t: DICTIONARIES[lang], setLang, loc }}>
      {children}
    </Context.Provider>
  );
}

export function useI18n(): I18nCtx {
  return useContext(Context);
}

export function LangSwitcher({ variant = 'light' }: { variant?: 'light' | 'kiosk' | 'compact' }): JSX.Element {
  const { lang, setLang, t } = useI18n();
  return (
    <div className={`lang-switcher lang-${variant}`} role="group" aria-label={t.langLabel}>
      {LOCALES.map((item) => (
        <button
          key={item.code}
          type="button"
          className={lang === item.code ? 'active' : ''}
          aria-pressed={lang === item.code}
          title={item.nativeName}
          onClick={() => setLang(item.code)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
