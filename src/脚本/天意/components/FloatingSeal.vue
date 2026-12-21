<template>
  <div
    v-if="store.globalStore.showFloatingSeal"
    ref="sealRef"
    class="tianyi-seal"
    :class="{
      'is-active': store.activeDecreeCount > 0,
      'is-dragging': isDragging,
      'is-open': store.isModalOpen,
    }"
    :style="sealStyle"
    :title="sealTitle"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <div class="tianyi-seal-inner">
      <span class="tianyi-seal-char tianyi-serif">天</span>
    </div>
    <span
      v-if="store.updateBadgeLevel > 0"
      class="tianyi-seal-update-dot"
      :class="{ 'is-urgent': store.updateBadgeLevel === 2 }"
    ></span>
    <span v-if="store.activeDecreeCount > 0" class="tianyi-seal-badge">
      {{ store.activeDecreeCount }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { useTianyiStore } from '../store';

const store = useTianyiStore();
const sealRef = ref<HTMLElement | null>(null);

const SEAL_SIZE = 46;
const EDGE_MARGIN = 10;

const hostWin = (window.parent || window) as Window;

function getViewportSize(): { width: number; height: number } {
  return {
    width: Math.max(hostWin.innerWidth || 800, 320),
    height: Math.max(hostWin.innerHeight || 600, 320),
  };
}

function clampPosition(rawX: number, rawY: number): { x: number; y: number } {
  const { width, height } = getViewportSize();
  const resolvedX = rawX < 0 ? width - SEAL_SIZE - 18 : rawX;
  return {
    x: Math.min(Math.max(EDGE_MARGIN, resolvedX), width - SEAL_SIZE - EDGE_MARGIN),
    y: Math.min(Math.max(EDGE_MARGIN, rawY), height - SEAL_SIZE - EDGE_MARGIN),
  };
}

const pos = ref<{ x: number; y: number }>(
  clampPosition(store.globalStore.sealPosition.x, store.globalStore.sealPosition.y),
);

watch(
  () => [store.globalStore.sealPosition.x, store.globalStore.sealPosition.y],
  ([nx, ny]) => {
    if (!isDragging.value) {
      pos.value = clampPosition(nx, ny);
    }
  },
);

const isDragging = ref(false);
let pointerDown = false;
let movedBeyondThreshold = false;
let startClientX = 0;
let startClientY = 0;
let startPosX = 0;
let startPosY = 0;

const sealStyle = computed(() => ({
  left: `${pos.value.x}px`,
  top: `${pos.value.y}px`,
}));

const sealTitle = computed(() => {
  const base = '点击打开【天意】因果律面板（可按住拖拽位置）';
  if (store.updateBadgeLevel > 0 && store.updateInfo.manifest) {
    const ver = store.updateInfo.manifest.latest;
    return `${base} · 发现新版本 v${ver}`;
  }
  return base;
});

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  pointerDown = true;
  movedBeyondThreshold = false;
  startClientX = e.clientX;
  startClientY = e.clientY;
  startPosX = pos.value.x;
  startPosY = pos.value.y;
  (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
}

function onPointerMove(e: PointerEvent): void {
  if (!pointerDown) return;
  const dx = e.clientX - startClientX;
  const dy = e.clientY - startClientY;
  if (!movedBeyondThreshold && Math.hypot(dx, dy) >= 5) {
    movedBeyondThreshold = true;
    isDragging.value = true;
  }
  if (movedBeyondThreshold) {
    pos.value = clampPosition(startPosX + dx, startPosY + dy);
  }
}

function onPointerUp(e: PointerEvent): void {
  if (!pointerDown) return;
  pointerDown = false;
  try {
    (e.currentTarget as HTMLElement)?.releasePointerCapture?.(e.pointerId);
  } catch {
    // 忽略指针释放异常
  }

  if (movedBeyondThreshold) {
    isDragging.value = false;
    store.updateSealPosition(pos.value.x, pos.value.y);
  } else {
    store.isModalOpen = !store.isModalOpen;
  }
}

function handleHostResize(): void {
  pos.value = clampPosition(pos.value.x, pos.value.y);
}

onMounted(() => {
  hostWin.addEventListener('resize', handleHostResize);
});

onBeforeUnmount(() => {
  hostWin.removeEventListener('resize', handleHostResize);
});
</script>

<style scoped>
.tianyi-seal {
  position: fixed;
  z-index: 9990;
  width: 46px;
  height: 46px;
  padding: 3px;
  border-radius: 11px;
  background: linear-gradient(145deg, #25221e 0%, #14151b 100%);
  border: 1px solid var(--c-border-strong);
  box-shadow:
    0 6px 20px rgba(0, 0, 0, 0.55),
    inset 0 1px 0 rgba(239, 210, 141, 0.25);
  cursor: pointer;
  user-select: none;
  touch-action: none;
  opacity: 0.84;
  transition:
    transform 0.18s ease,
    opacity 0.2s ease,
    box-shadow 0.25s ease,
    border-color 0.25s ease;
}

.tianyi-seal:hover,
.tianyi-seal.is-open {
  opacity: 1;
  transform: translateY(-1px) scale(1.04);
  border-color: var(--c-primary-strong);
  box-shadow:
    0 8px 24px rgba(0, 0, 0, 0.65),
    0 0 14px rgba(216, 179, 101, 0.28);
}

.tianyi-seal.is-dragging {
  opacity: 1;
  transform: scale(1.06);
  transition: none;
  cursor: grabbing;
}

.tianyi-seal-inner {
  width: 100%;
  height: 100%;
  border-radius: 8px;
  border: 1px solid rgba(216, 179, 101, 0.3);
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at 30% 25%, #26252b 0%, #14151a 100%);
  transition: background 0.25s ease, border-color 0.25s ease;
}

.tianyi-seal.is-active {
  opacity: 0.96;
  border-color: var(--c-primary);
  animation: tianyi-pulse 3.4s ease-in-out infinite;
}

.tianyi-seal.is-active .tianyi-seal-inner {
  background: linear-gradient(145deg, #a7322c 0%, #731d19 100%);
  border-color: rgba(239, 210, 141, 0.55);
}

.tianyi-seal-char {
  font-size: 21px;
  font-weight: 700;
  color: var(--c-primary);
  letter-spacing: 0;
  line-height: 1;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
}

.tianyi-seal.is-active .tianyi-seal-char {
  color: #f7e6bd;
}

.tianyi-seal-badge {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 19px;
  height: 19px;
  padding: 0 5px;
  border-radius: 999px;
  background: linear-gradient(135deg, #efd28d 0%, #c99d45 100%);
  color: #18140d;
  font-size: 11px;
  font-weight: 800;
  line-height: 19px;
  text-align: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5);
  pointer-events: none;
}

.tianyi-seal-update-dot {
  position: absolute;
  top: -4px;
  left: -4px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #45b28d;
  border: 1.5px solid #14151b;
  box-shadow: 0 0 8px rgba(69, 178, 141, 0.85);
  pointer-events: none;
}

.tianyi-seal-update-dot.is-urgent {
  background: #e2514a;
  box-shadow: 0 0 9px rgba(226, 81, 74, 0.95);
}

@keyframes tianyi-pulse {
  0%,
  100% {
    box-shadow:
      0 6px 20px rgba(0, 0, 0, 0.55),
      0 0 10px rgba(200, 62, 55, 0.28);
  }
  50% {
    box-shadow:
      0 6px 22px rgba(0, 0, 0, 0.6),
      0 0 18px rgba(216, 179, 101, 0.44);
  }
}
</style>
