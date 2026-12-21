<template>
  <div class="tianyi-extension-settings">
    <div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>
          <i class="fa-solid fa-scroll" style="margin-right: 6px; color: #d8b365"></i>
          天意 · 因果律外挂
          <span style="margin-left: 4px; font-size: 0.82em; opacity: 0.7">v{{ TIANYI_VERSION }}</span>
          <span v-if="store.activeDecreeCount > 0" style="margin-left: 6px; font-size: 0.85em; color: #45b28d">
            (生效 {{ store.activeDecreeCount }} 条)
          </span>
          <span
            v-if="store.updateBadgeLevel > 0 && store.updateInfo.manifest"
            style="margin-left: 6px; font-size: 0.82em"
            :style="{ color: store.updateBadgeLevel === 2 ? '#e2514a' : '#d8b365' }"
          >
            ({{ store.updateBadgeLevel === 2 ? '需更新' : '新版' }} v{{ store.updateInfo.manifest.latest }})
          </span>
        </b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <div class="flex-container" style="gap: 8px; margin-top: 6px; flex-wrap: wrap">
          <input
            class="menu_button"
            type="button"
            value="打开【天意】敕令面板"
            @click="store.isModalOpen = true"
          />
          <input
            class="menu_button"
            type="button"
            value="重置悬浮印章位置"
            @click="store.resetSealPosition()"
          />
          <input
            class="menu_button"
            type="button"
            value="立即同步世界书"
            @click="store.manualForceSync()"
          />
          <input
            class="menu_button"
            type="button"
            :value="store.updateChecking ? '检查更新中…' : '检查更新'"
            :disabled="store.updateChecking || store.updateApplying"
            @click="handleCheckUpdate"
          />
        </div>

        <div class="flex-container" style="margin-top: 8px; align-items: center; gap: 8px">
          <input
            id="tianyi_show_seal_toggle"
            type="checkbox"
            :checked="store.globalStore.showFloatingSeal"
            @change="onToggleSeal"
          />
          <label for="tianyi_show_seal_toggle">显示屏幕悬浮「天」字印章</label>
        </div>

        <div class="flex-container" style="margin-top: 6px; align-items: center; gap: 8px">
          <input
            id="tianyi_show_script_btn_toggle"
            type="checkbox"
            :checked="store.isScriptButtonVisible"
            @change="onToggleScriptButton"
          />
          <label for="tianyi_show_script_btn_toggle">显示快捷栏「打开天意面板」脚本按钮</label>
        </div>

        <hr class="sysHR" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useTianyiStore } from '../store';
import { TIANYI_VERSION } from '../version';

const store = useTianyiStore();

function onToggleSeal(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked;
  store.setShowFloatingSeal(checked);
}

function onToggleScriptButton(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked;
  store.setScriptButtonVisible(checked);
}

function handleCheckUpdate(): void {
  store.openUpdateSection();
  void store.checkForUpdates({ manual: true });
}
</script>
