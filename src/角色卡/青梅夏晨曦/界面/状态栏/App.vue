<template>
  <div class="bar">
    <header class="row world">
      <span><i class="fa-solid fa-clock" /> {{ store.data.世界.当前时间 }}</span>
      <span><i class="fa-solid fa-location-dot" /> {{ store.data.世界.当前地点 }}</span>
      <span><i class="fa-solid fa-calendar-day" /> 剩余 {{ store.data.世界.剩余停留天数 }} 天</span>
      <button
        type="button"
        class="toggle-btn"
        :class="store.data.世界.南向北视角开关 ? 'is-on' : 'is-off'"
        :title="store.data.世界.南向北视角开关 ? '点击关闭南向北视角' : '点击开启南向北视角'"
        @click="togglePerspective"
      >
        <i class="fa-solid fa-eye" />
        南向北视角 {{ store.data.世界.南向北视角开关 ? '开' : '关' }}
      </button>
    </header>

    <section class="panel">
      <div class="title">
        <i class="fa-solid fa-venus" /> 夏晨曦
        <span class="tag">{{ stageLabel }}</span>
      </div>
      <div class="meter">
        <div class="meter-label">
          催眠 {{ store.data.夏晨曦.催眠程度 }}/100 · 峰值 {{ store.data.夏晨曦.历史最高催眠程度 }}
        </div>
        <div class="track">
          <div class="fill" :style="{ width: `${store.data.夏晨曦.催眠程度}%` }" />
        </div>
      </div>
      <div class="grid">
        <div>
          面罩
          <b :class="store.data.夏晨曦.佩戴氧气面罩 ? 'on' : ''">
            {{ store.data.夏晨曦.佩戴氧气面罩 ? '佩戴中' : '未戴' }}
          </b>
        </div>
        <div>
          维持贴
          <b :class="store.data.夏晨曦.贴有维持贴 ? 'on' : ''">
            {{ store.data.夏晨曦.贴有维持贴 ? '已贴' : '无' }}
          </b>
        </div>
        <div>会话起 {{ store.data.夏晨曦.本会话起始程度 }}</div>
        <div>按摩 {{ store.data.夏晨曦.累计按摩次数 }} 次</div>
      </div>
      <div class="block">
        <div class="sub">服装</div>
        <div>上：{{ store.data.夏晨曦.当前服装.上身 }}</div>
        <div>下：{{ store.data.夏晨曦.当前服装.下身 }}</div>
      </div>
      <div class="block">
        <div class="sub">身体</div>
        <div>嘴：{{ store.data.夏晨曦.身体状态.嘴巴 }}</div>
        <div>胸：{{ store.data.夏晨曦.身体状态.胸部 }}</div>
        <div>穴：{{ store.data.夏晨曦.身体状态.小穴 }}</div>
      </div>
      <div class="block">
        <div class="sub">催眠暗示</div>
        <ul v-if="xiaHints.length">
          <li v-for="[k, v] in xiaHints" :key="k">
            <b>{{ k }}</b>：{{ v.内容 }}
            <span class="muted">@{{ v.写入程度 }}</span>
          </li>
        </ul>
        <div v-else class="muted">无</div>
      </div>
    </section>

    <section class="panel">
      <div class="title"><i class="fa-solid fa-mars" /> 南向北</div>
      <div class="grid">
        <div>
          在场
          <b :class="store.data.南向北.在场 ? 'on' : 'off'">{{ store.data.南向北.在场 ? '是' : '否' }}</b>
        </div>
        <div>位置 {{ store.data.南向北.当前位置 }}</div>
      </div>
      <div class="block">
        <div class="sub">催眠暗示</div>
        <ul v-if="nanHints.length">
          <li v-for="[k, v] in nanHints" :key="k">
            <b>{{ k }}</b>：{{ v.内容 }}
          </li>
        </ul>
        <div v-else class="muted">无</div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useDataStore } from './store';

const store = useDataStore();

const stageLabel = computed(() => {
  const h = Number(store.data.夏晨曦.催眠程度) || 0;
  if (h <= 9) return '浅层 0-9';
  if (h <= 50) return '中度 10-50';
  if (h <= 80) return '深度 51-80';
  return '完全 81-100';
});

const xiaHints = computed(() => Object.entries(store.data.夏晨曦.催眠暗示 || {}));
const nanHints = computed(() => Object.entries(store.data.南向北.催眠暗示 || {}));

function togglePerspective() {
  store.data.世界.南向北视角开关 = !store.data.世界.南向北视角开关;
}
</script>

<style lang="scss" scoped>
.bar {
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 10px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: 10px;
  color: var(--c-text);
  font-family: var(--font-ui);
  font-size: 13px;
  line-height: 1.4;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.row.world {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 8px 10px;
  background: var(--c-surface-2);
  border-radius: 8px;
  color: var(--c-text-muted);
}

.toggle-btn {
  margin-left: auto;
  border: 1px solid var(--c-border);
  border-radius: 999px;
  padding: 4px 12px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition:
    background 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease;
}

.toggle-btn.is-off {
  background: #fff;
  color: var(--c-text-muted);
}

.toggle-btn.is-on {
  background: var(--c-primary);
  border-color: var(--c-primary);
  color: #fff;
}

.toggle-btn:hover {
  filter: brightness(0.97);
}

.toggle-btn:active {
  transform: scale(0.98);
}

.panel {
  padding: 10px;
  border: 1px solid var(--c-border);
  border-radius: 8px;
  background: #fffdfb;
}

.title {
  font-weight: 700;
  color: var(--c-primary);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.tag {
  margin-left: auto;
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  background: var(--c-primary);
  border-radius: 999px;
  padding: 2px 8px;
}

.meter {
  margin-bottom: 8px;
}

.meter-label {
  font-size: 12px;
  color: var(--c-text-muted);
  margin-bottom: 4px;
}

.track {
  height: 8px;
  background: var(--c-surface-2);
  border-radius: 999px;
  overflow: hidden;
}

.fill {
  height: 100%;
  background: linear-gradient(90deg, var(--c-accent), var(--c-danger));
}

.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 10px;
  margin-bottom: 8px;
}

.block {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--c-border);
}

.sub {
  font-size: 12px;
  color: var(--c-text-muted);
  margin-bottom: 2px;
}

ul {
  padding-left: 1.1em;
}

.muted {
  color: var(--c-text-muted);
}

.on {
  color: var(--c-ok);
}

.off {
  color: var(--c-text-muted);
}

b {
  font-weight: 600;
}
</style>
