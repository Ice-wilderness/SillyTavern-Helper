import { computed, ref, type ComputedRef, type Ref } from 'vue';
import { createScriptUpdaterController } from './controller';
import type {
  CheckUpdateResult,
  ScriptUpdateConfig,
  ScriptUpdaterController,
  ScriptUpdaterControllerOptions,
  ScriptUpdaterState,
  UpdateApplyStatus,
  UpdateBannerKind,
  UpdateBannerState,
  UpdateInfo,
} from './types';

export interface UseScriptUpdaterReturn {
  controller: ScriptUpdaterController;
  state: Ref<ScriptUpdaterState>;
  updateInfo: ComputedRef<UpdateInfo>;
  updateBadgeLevel: ComputedRef<0 | 1 | 2>;
  updateChecking: ComputedRef<boolean>;
  updateApplying: ComputedRef<boolean>;
  updateApplyStatus: ComputedRef<UpdateApplyStatus | null>;
  manualUpdateBanner: ComputedRef<UpdateBannerState | null>;
  refreshUpdateState: () => ScriptUpdaterState;
  clearManualUpdateBanner: () => void;
  setManualUpdateBanner: (
    kind: UpdateBannerKind,
    text: string,
    options?: { showAction?: boolean; autoHideMs?: number },
  ) => void;
  checkForUpdates: (options?: { manual?: boolean; silent?: boolean }) => Promise<CheckUpdateResult>;
  applyOneClickUpdate: () => Promise<void>;
  ignoreCurrentUpdate: () => boolean;
  onAutoCheckChanged: (enabled: boolean, options?: { silent?: boolean; checkIfEnabled?: boolean }) => void;
  startUpdateSchedule: () => void;
  stopUpdateSchedule: () => void;
  disposeUpdater: () => void;
}

/**
 * Vue / Pinia 轻量响应式适配层：将框架无关的 ScriptUpdaterController 转为响应式 Ref / Computed。
 * 非 Vue 脚本请直接从 '@util/script-updater' 导入，避免引入 Vue 依赖。
 */
export function useScriptUpdater(
  config: ScriptUpdateConfig,
  options: ScriptUpdaterControllerOptions = {},
): UseScriptUpdaterReturn {
  const controller = createScriptUpdaterController(config, options);
  const state = ref<ScriptUpdaterState>(controller.getState());

  controller.subscribe(nextState => {
    state.value = nextState;
  });

  const updateInfo = computed<UpdateInfo>(() => state.value.info);
  const updateBadgeLevel = computed<0 | 1 | 2>(() => state.value.badgeLevel);
  const updateChecking = computed<boolean>(() => state.value.checking);
  const updateApplying = computed<boolean>(() => state.value.applying);
  const updateApplyStatus = computed<UpdateApplyStatus | null>(() => state.value.applyStatus);
  const manualUpdateBanner = computed<UpdateBannerState | null>(() => state.value.manualBanner);

  return {
    controller,
    state,
    updateInfo,
    updateBadgeLevel,
    updateChecking,
    updateApplying,
    updateApplyStatus,
    manualUpdateBanner,
    refreshUpdateState: controller.refresh,
    clearManualUpdateBanner: controller.clearManualBanner,
    setManualUpdateBanner: controller.setManualBanner,
    checkForUpdates: controller.checkForUpdates,
    applyOneClickUpdate: controller.applyOneClickUpdate,
    ignoreCurrentUpdate: controller.ignoreCurrentUpdate,
    onAutoCheckChanged: controller.onAutoCheckChanged,
    startUpdateSchedule: controller.startSchedule,
    stopUpdateSchedule: controller.stopSchedule,
    disposeUpdater: controller.dispose,
  };
}
