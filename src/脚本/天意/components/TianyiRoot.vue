<template>
  <div class="tianyi-root">
    <FloatingSeal />
    <TianyiModal />
  </div>
</template>

<script setup lang="ts">
import { useTianyiStore } from '../store';
import FloatingSeal from './FloatingSeal.vue';
import TianyiModal from './TianyiModal.vue';

const store = useTianyiStore();
const hostDoc = (window.parent?.document || document) as Document;

function syncBodyConfirmClass(): void {
  const body = hostDoc.body;
  if (!body) return;
  body.classList.remove('tianyi-confirm-fold', 'tianyi-confirm-hide');
  if (!store.globalStore.enableConfirmBlock) return;

  if (store.globalStore.confirmDisplayMode === 'fold') {
    body.classList.add('tianyi-confirm-fold');
  } else if (store.globalStore.confirmDisplayMode === 'hide') {
    body.classList.add('tianyi-confirm-hide');
  }
}

watch(
  () => [store.globalStore.enableConfirmBlock, store.globalStore.confirmDisplayMode],
  () => {
    syncBodyConfirmClass();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  hostDoc.body?.classList.remove('tianyi-confirm-fold', 'tianyi-confirm-hide');
});
</script>
