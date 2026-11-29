import { matchRules as defaultMatchRules } from "../core/ruleEngine";
import type { MatchResult, ParsedWork, Rule, Settings } from "../core/types";
import { listRules as defaultListRules } from "../storage/ruleStorage";
import { getSettings as defaultGetSettings } from "../storage/settingsStorage";
import type { HitStats, RuntimeMessage } from "../shared/message";
import { LOG_PREFIX } from "../shared/constants";
import { getExtensionApi } from "../shared/extensionApi";
import { setLanguagePreference } from "../shared/i18n";
import {
  detectInputMode as defaultDetectInputMode,
  watchInputMode as defaultWatchInputMode,
  type QuickAddInputMode,
} from "../shared/inputMode";
import { debounce as defaultDebounce } from "../shared/utils";
import { parseAo3Works as defaultParseAo3Works } from "./ao3Parser";
import { calculateHitStats as defaultCalculateHitStats } from "./hitStats";
import { syncPageSurface, type PageSurface } from "./pageSurface";
import { recordAo3Surface } from "../shared/theme";
import {
  startPageObserver as defaultStartPageObserver,
  stopPageObserver as defaultStopPageObserver,
} from "./pageObserver";
import {
  mountHoverMenu as defaultMountHoverMenu,
  unmountHoverMenu as defaultUnmountHoverMenu,
  type HoverMenuOptions,
} from "./hoverMenu";
import {
  clearRenderedMatches as defaultClearRenderedMatches,
  renderMatches as defaultRenderMatches,
  type RenderOptions,
} from "./renderer";

export interface ContentAppDeps {
  root: ParentNode;
  getSettings(): Promise<Settings>;
  listRules(): Promise<Rule[]>;
  parseAo3Works(root: ParentNode): ParsedWork[];
  matchRules(works: readonly ParsedWork[], rules: readonly Rule[]): MatchResult;
  renderMatches(
    works: readonly ParsedWork[],
    matchResult: MatchResult,
    options: RenderOptions
  ): void;
  clearRenderedMatches(works: readonly ParsedWork[]): void;
  mountHoverMenu(
    works: readonly ParsedWork[],
    settings: Settings,
    options: Pick<HoverMenuOptions, "onRuleCreated" | "inputMode" | "getRules">
  ): void;
  unmountHoverMenu(options?: { resetPickMode?: boolean }): void;
  detectInputMode(): QuickAddInputMode;
  watchInputMode(onChange: (mode: QuickAddInputMode) => void): () => void;
  calculateHitStats(
    matchResult: MatchResult | null,
    totalRules: number,
    works: readonly ParsedWork[]
  ): HitStats;
  startPageObserver(onDomChange: () => void): void;
  stopPageObserver(): void;
  /** Remembers the AO3 skin's surface so extension pages can follow it (D020). */
  recordPageSurface?(surface: PageSurface): Promise<void>;
  debounce<T extends (...args: Parameters<T>) => void>(
    fn: T,
    delayMs: number
  ): (...args: Parameters<T>) => void;
  addMessageListener(callback: (message: unknown, sendResponse?: (response: unknown) => void) => void): void;
  logError(error: unknown): void;
}

interface ChromeLike {
  runtime?: {
    onMessage?: {
      addListener(
        callback: (message: unknown, sender: unknown, sendResponse: (response: unknown) => void) => void
      ): void;
    };
  };
}

export async function startContentApp(deps: ContentAppDeps = createRealDeps()): Promise<void> {
  let cachedWorks: ParsedWork[] = [];
  let cachedRules: Rule[] = [];
  let cachedSettings: Settings | null = null;
  let latestMatchResult: MatchResult | null = null;
  const debouncedHandleDomChanged = deps.debounce(() => {
    try {
      handleDomChanged();
    } catch (error) {
      deps.logError(error);
    }
  }, 300);

  try {
    deps.addMessageListener((message, sendResponse) => {
      if (!isRuntimeMessage(message)) return;

      try {
        if (message.type === "GET_HIT_STATS") {
          sendResponse?.(getHitStats());
          return;
        }

        if (message.type === "RULES_UPDATED") {
          void handleRulesUpdated().catch(deps.logError);
          return;
        }

        void handleSettingsUpdated().catch(deps.logError);
      } catch (error) {
        deps.logError(error);
        if (message.type === "GET_HIT_STATS") {
          sendResponse?.(createEmptyHitStats(cachedRules.length));
        }
      }
    });

    cachedSettings = await deps.getSettings();
    setLanguagePreference(cachedSettings.languagePreference);
    safeWatchInputMode();
    if (!cachedSettings.extensionEnabled) return;

    cachedRules = await deps.listRules();
    safeSyncPageSurface();
    refreshWorks();
    runMatchAndRender();
    syncHoverMenu();
    startObserver();
  } catch (error) {
    deps.logError(error);
  }

  async function handleRulesUpdated(): Promise<void> {
    cachedRules = await deps.listRules();
    if (!cachedSettings?.extensionEnabled) return;

    refreshWorks();
    runMatchAndRender();
    syncHoverMenu();
  }

  async function handleSettingsUpdated(): Promise<void> {
    cachedSettings = await deps.getSettings();
    setLanguagePreference(cachedSettings.languagePreference);

    if (!cachedSettings.extensionEnabled) {
      safeStopPageObserver();
      safeClearRenderedMatches();
      safeUnmountHoverMenu({ resetPickMode: true });
      return;
    }

    cachedRules = await deps.listRules();
    safeSyncPageSurface();
    refreshWorks();
    runMatchAndRender();
    syncHoverMenu();
    startObserver();
  }

  function refreshWorks(): void {
    const expandedWorkIds = new Set(
      cachedWorks.filter((work) => work.element.dataset.ao3thExpanded === "true").map((work) => work.id)
    );
    if (cachedWorks.length > 0) safeClearRenderedMatches();
    try {
      cachedWorks = deps.parseAo3Works(deps.root);
      for (const work of cachedWorks) {
        if (expandedWorkIds.has(work.id)) work.element.dataset.ao3thExpanded = "true";
      }
    } catch (error) {
      cachedWorks = [];
      latestMatchResult = null;
      deps.logError(error);
    }
  }

  function handleDomChanged(): void {
    if (!cachedSettings?.extensionEnabled) return;
    refreshWorks();
    runMatchAndRender();
    syncHoverMenu();
  }

  function startObserver(): void {
    try {
      deps.startPageObserver(debouncedHandleDomChanged);
    } catch (error) {
      deps.logError(error);
    }
  }

  function runMatchAndRender(): void {
    if (!cachedSettings?.extensionEnabled) {
      safeClearRenderedMatches();
      latestMatchResult = null;
      return;
    }

    if (cachedWorks.length === 0) {
      latestMatchResult = null;
      return;
    }

    if (cachedRules.length === 0) {
      safeClearRenderedMatches();
      latestMatchResult = null;
      return;
    }

    try {
      const result = deps.matchRules(cachedWorks, cachedRules);
      latestMatchResult = result;
      deps.renderMatches(cachedWorks, result, {
        hideWorkMode: cachedSettings.hideWorkMode,
        actionStyles: cachedSettings.actionStyles,
      });
    } catch (error) {
      latestMatchResult = null;
      deps.logError(error);
    }
  }

  function syncHoverMenu(): void {
    try {
      if (!cachedSettings?.extensionEnabled || !cachedSettings.hoverButtonEnabled) {
        safeUnmountHoverMenu({ resetPickMode: true });
        return;
      }
      if (cachedWorks.length === 0) {
        safeUnmountHoverMenu();
        return;
      }

      deps.mountHoverMenu(cachedWorks, cachedSettings, {
        onRuleCreated: handleQuickAddRuleCreated,
        getRules: () => cachedRules,
        inputMode: deps.detectInputMode(),
      });
    } catch (error) {
      deps.logError(error);
    }
  }

  async function handleQuickAddRuleCreated(): Promise<void> {
    try {
      cachedRules = await deps.listRules();
      runMatchAndRender();
    } catch (error) {
      deps.logError(error);
    }
  }

  function getHitStats(): HitStats {
    try {
      return deps.calculateHitStats(latestMatchResult, cachedRules.length, cachedWorks);
    } catch (error) {
      deps.logError(error);
      return createEmptyHitStats(cachedRules.length);
    }
  }

  function safeClearRenderedMatches(): void {
    try {
      deps.clearRenderedMatches(cachedWorks);
    } catch (error) {
      deps.logError(error);
    }
  }

  function safeSyncPageSurface(): void {
    try {
      const surface = syncPageSurface();
      deps.recordPageSurface?.(surface).catch(deps.logError);
    } catch (error) {
      deps.logError(error);
    }
  }

  function safeStopPageObserver(): void {
    try {
      deps.stopPageObserver();
    } catch (error) {
      deps.logError(error);
    }
  }

  function safeWatchInputMode(): void {
    try {
      deps.watchInputMode(() => syncHoverMenu());
    } catch (error) {
      deps.logError(error);
    }
  }

  function safeUnmountHoverMenu(options?: { resetPickMode?: boolean }): void {
    try {
      deps.unmountHoverMenu(options);
    } catch (error) {
      deps.logError(error);
    }
  }
}

function createRealDeps(): ContentAppDeps {
  return {
    root: document,
    getSettings: defaultGetSettings,
    listRules: defaultListRules,
    parseAo3Works: defaultParseAo3Works,
    matchRules: defaultMatchRules,
    renderMatches: defaultRenderMatches,
    clearRenderedMatches: defaultClearRenderedMatches,
    mountHoverMenu: defaultMountHoverMenu,
    unmountHoverMenu: defaultUnmountHoverMenu,
    detectInputMode: () => defaultDetectInputMode(),
    watchInputMode: (onChange) => defaultWatchInputMode(onChange),
    calculateHitStats: defaultCalculateHitStats,
    startPageObserver: defaultStartPageObserver,
    stopPageObserver: defaultStopPageObserver,
    recordPageSurface: recordAo3Surface,
    debounce: defaultDebounce,
    addMessageListener: (callback) => {
      const onMessage = getExtensionApi<ChromeLike>().runtime?.onMessage;
      if (!onMessage) {
        throw new Error("Extension runtime message API is unavailable");
      }
      onMessage.addListener((message, _sender, sendResponse) => {
        callback(message, sendResponse);
      });
    },
    logError: (error) => {
      console.error(`${LOG_PREFIX} Content app error:`, error);
    },
  };
}

function createEmptyHitStats(totalRules: number): HitStats {
  return {
    highlight: 0,
    warn: 0,
    hideWork: 0,
    totalRules,
  };
}

function isRuntimeMessage(message: unknown): message is RuntimeMessage {
  return (
    isObjectRecord(message) &&
    (message.type === "RULES_UPDATED" ||
      message.type === "SETTINGS_UPDATED" ||
      message.type === "GET_HIT_STATS")
  );
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
