<template>
  <div class="tianyi-extension-settings">
    <div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>
          <i class="fa-solid fa-scroll" style="margin-right: 6px; color: #d8b365"></i>
          天意 · 因果律外挂
          <span v-if="store.activeDecreeCount > 0" style="margin-left: 6px; font-size: 0.85em; color: #45b28d">
            (生效 {{ store.activeDecreeCount }} 条)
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

        <hr class="sysHR" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useTianyiStore } from '../store';

const store = useTianyiStore();

function onToggleSeal(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked;
  store.setShowFloatingSeal(checked);
}
</script>
