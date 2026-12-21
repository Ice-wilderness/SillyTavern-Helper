<template>
  <Transition name="tianyi-modal-fade">
    <div
      v-if="store.isModalOpen"
      class="tianyi-overlay"
      @mousedown.self="closeModal"
      @keydown.stop="onOverlayKeydown"
    >
      <div class="tianyi-panel" role="dialog" aria-modal="true" aria-label="天意因果律面板">
        <!-- 四角古典鎏金折角装饰 -->
        <span class="tianyi-corner corner-tl"></span>
        <span class="tianyi-corner corner-tr"></span>
        <span class="tianyi-corner corner-bl"></span>
        <span class="tianyi-corner corner-br"></span>

        <!-- 顶部天枢标题栏 -->
        <header class="tianyi-header">
          <div class="tianyi-brand">
            <div class="tianyi-logo-seal tianyi-serif">天意</div>
            <div class="tianyi-brand-text">
              <div class="tianyi-title-row">
                <h2 class="tianyi-title tianyi-serif">司天监 · 因果敕令</h2>
                <span class="tianyi-version-tag">v{{ TIANYI_VERSION }}</span>
                <button
                  v-if="store.updateBadgeLevel > 0 && store.updateInfo.manifest"
                  type="button"
                  class="tianyi-update-chip"
                  :class="{ 'is-urgent': store.updateBadgeLevel === 2 }"
                  :title="`发现新版本 v${store.updateInfo.manifest.latest}（当前 v${TIANYI_VERSION}），点击查看并更新`"
                  @click="jumpToUpdateSection"
                >
                  <i class="fa-solid fa-arrow-up-from-bracket"></i>
                  <span>{{ store.updateBadgeLevel === 2 ? '需更新' : '新版' }}</span>
                </button>
                <button
                  type="button"
                  class="tianyi-ver-check-btn"
                  :disabled="store.updateChecking || store.updateApplying"
                  title="检查 GitHub / jsDelivr 线上最新版本"
                  @click="handleManualCheckUpdate"
                >
                  {{ store.updateChecking ? '检查中…' : '检查更新' }}
                </button>
                <span class="tianyi-status-pill" :class="statusPillClass">
                  <span class="status-dot"></span>
                  {{ statusPillText }}
                </span>
              </div>
              <p class="tianyi-motto">天意如此，众生自寻其由，大势莫可违也</p>
            </div>
          </div>

          <div class="tianyi-header-actions">
            <label
              v-if="store.hasActiveChat"
              class="tianyi-master-switch"
              :title="store.chatState.enabled ? '本局天意总开关：已开启' : '本局天意总开关：已暂停'"
            >
              <input
                type="checkbox"
                :checked="store.chatState.enabled"
                @change="onMasterSwitchChange"
              />
              <span class="switch-track"></span>
              <span class="switch-label">{{ store.chatState.enabled ? '天道运转' : '天道休眠' }}</span>
            </label>

            <button class="tianyi-icon-btn close-btn" title="关闭面板 (Esc)" @click="closeModal">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        </header>

        <!-- 手动检查更新轻量反馈条 -->
        <div
          v-if="store.manualUpdateBanner && store.manualUpdateBanner.text"
          class="tianyi-update-inline"
          :class="{
            'is-info': store.manualUpdateBanner.kind === 'info',
            'is-ok': store.manualUpdateBanner.kind === 'ok',
            'is-warn': store.manualUpdateBanner.kind === 'warn',
            'is-urgent': store.manualUpdateBanner.kind === 'urgent',
          }"
          role="status"
          aria-live="polite"
        >
          <span class="tianyi-update-inline-text">{{ store.manualUpdateBanner.text }}</span>
          <div class="tianyi-update-inline-actions">
            <button
              v-if="store.manualUpdateBanner.showAction"
              type="button"
              class="mini-btn is-primary"
              @click="jumpToUpdateSection"
            >
              前往更新
            </button>
            <button
              type="button"
              class="inline-close-btn"
              title="关闭提示"
              @click="store.clearManualUpdateBanner()"
            >
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        <!-- 认知模式双态切换区 -->
        <section v-if="store.hasActiveChat" class="tianyi-mode-section">
          <div class="section-caption">
            <i class="fa-solid fa-compass"></i>
            <span>局中认知模式</span>
          </div>
          <div class="mode-cards">
            <button
              v-for="modeKey in AWARENESS_MODE_LIST"
              :key="modeKey"
              type="button"
              class="mode-card"
              :class="{ 'is-selected': store.chatState.awarenessMode === modeKey }"
              @click="store.setAwarenessMode(modeKey)"
            >
              <div class="mode-card-head">
                <i :class="AWARENESS_META_MAP[modeKey].icon" class="mode-icon"></i>
                <span class="mode-name">{{ AWARENESS_META_MAP[modeKey].label }}</span>
                <span v-if="store.chatState.awarenessMode === modeKey" class="mode-active-tag">
                  执掌中
                </span>
              </div>
              <p class="mode-desc">{{ AWARENESS_META_MAP[modeKey].subtitle }}</p>
            </button>
          </div>
        </section>

        <!-- 未打开角色卡聊天时的温和提示横幅 -->
        <div v-else class="tianyi-no-chat-banner">
          <i class="fa-solid fa-circle-info"></i>
          <span>当前尚未进入任何角色卡聊天存档。你仍可在下方「天机阁」管理跨卡全局预设，进入聊天后即可一键降下天意。</span>
        </div>

        <!-- 导航标签页 -->
        <nav class="tianyi-tabs">
          <button
            type="button"
            class="tab-btn"
            :class="{ 'is-active': store.activeTab === 'chat' }"
            @click="store.activeTab = 'chat'"
          >
            <i class="fa-solid fa-scroll"></i>
            <span>本局因果卷</span>
            <span v-if="store.chatState.decrees.length > 0" class="tab-count">
              {{ store.activeDecreeCount }}/{{ store.chatState.decrees.length }}
            </span>
          </button>

          <button
            type="button"
            class="tab-btn"
            :class="{ 'is-active': store.activeTab === 'presets' }"
            @click="store.activeTab = 'presets'"
          >
            <i class="fa-solid fa-bookmark"></i>
            <span>天机阁（全局预设）</span>
            <span class="tab-count">{{ store.globalStore.presets.length }}</span>
          </button>

          <button
            type="button"
            class="tab-btn"
            :class="{ 'is-active': store.activeTab === 'settings' }"
            @click="store.activeTab = 'settings'"
          >
            <i class="fa-solid fa-sliders"></i>
            <span>天枢设置</span>
            <span
              v-if="store.updateBadgeLevel > 0"
              class="tab-update-dot"
              :class="{ 'is-urgent': store.updateBadgeLevel === 2 }"
            ></span>
          </button>
        </nav>

        <!-- 主体内容区 -->
        <main class="tianyi-body tianyi-scroll">
          <!-- ==================== Tab 1: 本局因果卷 ==================== -->
          <div v-if="store.activeTab === 'chat'" class="tab-pane">
            <!-- 极简敕令输入台 -->
            <div class="composer-box" :class="{ 'is-disabled': !store.hasActiveChat }">
              <textarea
                v-model="draftContent"
                class="composer-textarea tianyi-scroll"
                rows="2"
                :disabled="!store.hasActiveChat"
                placeholder="写下本局天意敕令（Ctrl+Enter 快捷落印）&#10;例：<user>与某角色必定因意外独处并发生肉体关系 / 全世界迅速出台新政推行所有人裸体出行"
                @keydown.ctrl.enter.prevent="submitNewDecree"
                @keydown.meta.enter.prevent="submitNewDecree"
              ></textarea>

              <div class="composer-footer">
                <div class="pacing-selector">
                  <span class="pacing-prefix">演化力度：</span>
                  <button
                    v-for="pKey in DECREE_PACING_LIST"
                    :key="pKey"
                    type="button"
                    class="pacing-pill"
                    :class="[PACING_CLASS_MAP[pKey], { 'is-selected': draftPacing === pKey }]"
                    :title="PACING_META_MAP[pKey].shortDesc"
                    @click="draftPacing = pKey"
                  >
                    <i :class="PACING_META_MAP[pKey].icon"></i>
                    <span>{{ PACING_META_MAP[pKey].label }}</span>
                  </button>
                </div>

                <button
                  type="button"
                  class="seal-submit-btn"
                  :disabled="!store.hasActiveChat || !draftContent.trim()"
                  @click="submitNewDecree"
                >
                  <i class="fa-solid fa-stamp"></i>
                  <span>敕令天意</span>
                </button>
              </div>
              <div class="pacing-hint">
                <i class="fa-solid fa-sparkles"></i>
                <span>{{ PACING_META_MAP[draftPacing].shortDesc }}</span>
              </div>
            </div>

            <!-- 批量工具条 -->
            <div v-if="store.chatState.decrees.length > 0" class="list-toolbar">
              <span class="toolbar-summary">
                共 {{ store.chatState.decrees.length }} 道敕令，当前生效 {{ store.activeDecreeCount }} 道
              </span>
              <div class="toolbar-btns">
                <button type="button" class="mini-btn" @click="store.setAllDecreesEnabled(true)">
                  全部启用
                </button>
                <button type="button" class="mini-btn" @click="store.setAllDecreesEnabled(false)">
                  全部暂停
                </button>
                <template v-if="!confirmingClearChat">
                  <button type="button" class="mini-btn is-danger" @click="askClearChat">
                    清空本局
                  </button>
                </template>
                <template v-else>
                  <button type="button" class="mini-btn is-danger-solid" @click="confirmClearChat">
                    确认清空
                  </button>
                  <button type="button" class="mini-btn" @click="confirmingClearChat = false">
                    取消
                  </button>
                </template>
              </div>
            </div>

            <!-- 本局天意条目列表 -->
            <div v-if="store.chatState.decrees.length > 0" class="decree-list">
              <div
                v-for="(item, index) in store.chatState.decrees"
                :key="item.id"
                class="decree-card"
                :class="{
                  'is-inactive': !item.enabled || !store.chatState.enabled,
                  'is-dragging-source': dragScope === 'chat' && dragFromIndex === index,
                  'is-drag-over':
                    dragScope === 'chat' && dragOverIndex === index && dragFromIndex !== index,
                }"
                :draggable="dragArmedId === item.id"
                @dragstart="onDragStart($event, 'chat', index, item.id)"
                @dragover.prevent="onDragOver('chat', index)"
                @drop.prevent="onDrop('chat', index)"
                @dragend="resetDragState"
              >
                <div class="decree-card-top">
                  <div class="decree-left-meta">
                    <span
                      v-if="store.chatState.decrees.length > 1"
                      class="drag-handle"
                      title="按住拖拽调整条目顺序"
                      @pointerdown="dragArmedId = item.id"
                      @pointerup="clearArmedIfIdle"
                    >
                      <i class="fa-solid fa-grip-vertical"></i>
                    </span>
                    <label class="tiny-switch" :title="item.enabled ? '点击暂停此条天意' : '点击启用此条天意'">
                      <input
                        type="checkbox"
                        :checked="item.enabled"
                        @change="store.toggleDecree(item.id)"
                      />
                      <span class="tiny-track"></span>
                    </label>
                    <span class="decree-index tianyi-serif">敕令·{{ index + 1 }}</span>
                    <button
                      type="button"
                      class="pacing-badge"
                      :class="PACING_CLASS_MAP[item.pacing]"
                      :title="`点击切换演化力度（当前：${PACING_META_MAP[item.pacing].shortDesc}）`"
                      @click="store.cycleDecreePacing(item.id)"
                    >
                      <i :class="PACING_META_MAP[item.pacing].icon"></i>
                      <span>{{ PACING_META_MAP[item.pacing].label }}</span>
                      <i class="fa-solid fa-repeat cycle-icon"></i>
                    </button>
                  </div>

                  <div class="decree-actions">
                    <template v-if="store.chatState.decrees.length > 1">
                      <button
                        type="button"
                        class="card-icon-btn"
                        :disabled="index === 0"
                        title="上移此条天意"
                        @click="store.moveDecree(item.id, 'up')"
                      >
                        <i class="fa-solid fa-arrow-up"></i>
                      </button>
                      <button
                        type="button"
                        class="card-icon-btn"
                        :disabled="index === store.chatState.decrees.length - 1"
                        title="下移此条天意"
                        @click="store.moveDecree(item.id, 'down')"
                      >
                        <i class="fa-solid fa-arrow-down"></i>
                      </button>
                    </template>
                    <button
                      type="button"
                      class="card-icon-btn"
                      title="收入「天机阁」全局预设库"
                      @click="store.saveDecreeToPresets(item)"
                    >
                      <i class="fa-regular fa-bookmark"></i>
                    </button>
                    <button
                      type="button"
                      class="card-icon-btn"
                      title="编辑此条天意"
                      @click="startEditDecree(item)"
                    >
                      <i class="fa-solid fa-pen"></i>
                    </button>
                    <button
                      type="button"
                      class="card-icon-btn is-danger"
                      title="删除此条天意"
                      @click="store.removeDecree(item.id)"
                    >
                      <i class="fa-regular fa-trash-can"></i>
                    </button>
                  </div>
                </div>

                <!-- 编辑态 -->
                <div v-if="editingDecreeId === item.id" class="inline-editor">
                  <textarea
                    v-model="editingText"
                    rows="2"
                    class="edit-textarea tianyi-scroll"
                    @keydown.ctrl.enter.prevent="saveEditDecree(item.id)"
                  ></textarea>
                  <div class="edit-actions">
                    <button type="button" class="mini-btn is-primary" @click="saveEditDecree(item.id)">
                      保存修改
                    </button>
                    <button type="button" class="mini-btn" @click="cancelEditDecree">取消</button>
                  </div>
                </div>

                <!-- 展示态 -->
                <div v-else class="decree-content">
                  <div v-if="item.title" class="decree-title">{{ item.title }}</div>
                  <p class="decree-text">{{ item.content }}</p>
                </div>
              </div>
            </div>

            <!-- 空状态 -->
            <div v-else class="empty-state">
              <div class="empty-seal tianyi-serif">空</div>
              <p class="empty-title">本局尚无天意敕令</p>
              <p class="empty-sub">
                此时《天意》世界书处于零占用休眠态，完全不消耗任何额外 Token。<br />
                在上方写下一条敕令，或从「天机阁」一键降下预设，天道因果即刻运转。
              </p>
            </div>
          </div>

          <!-- ==================== Tab 2: 天机阁（全局预设库） ==================== -->
          <div v-else-if="store.activeTab === 'presets'" class="tab-pane">
            <!-- 新增预设与搜索工具栏 -->
            <div class="preset-top-bar">
              <div class="search-input-wrap">
                <i class="fa-solid fa-magnifying-glass"></i>
                <input
                  v-model="presetSearch"
                  type="text"
                  class="search-input"
                  placeholder="搜索天机阁预设名称或内容..."
                />
              </div>

              <div class="preset-top-btns">
                <button type="button" class="mini-btn is-primary" @click="showNewPresetForm = !showNewPresetForm">
                  <i class="fa-solid fa-plus"></i>
                  <span>新建预设</span>
                </button>
                <button type="button" class="mini-btn" title="导出预设库为 JSON" @click="handleExportPresets">
                  <i class="fa-solid fa-download"></i>
                  <span>导出</span>
                </button>
                <button type="button" class="mini-btn" title="从 JSON 文件导入预设" @click="triggerImportFile">
                  <i class="fa-solid fa-upload"></i>
                  <span>导入</span>
                </button>
                <button type="button" class="mini-btn" title="补齐内置的 4 条经典范例" @click="store.restoreDefaultPresets()">
                  恢复范例
                </button>
                <input
                  ref="fileInputRef"
                  type="file"
                  accept=".json,application/json"
                  style="display: none"
                  @change="handleImportFileChange"
                />
              </div>
            </div>

            <!-- 新建全局预设折叠表单 -->
            <div v-if="showNewPresetForm" class="composer-box" style="margin-bottom: 12px">
              <input
                v-model="newPresetTitle"
                type="text"
                class="preset-title-input"
                placeholder="预设简称（选填，如：红鸾天定 / 全民新政）"
              />
              <textarea
                v-model="newPresetContent"
                rows="2"
                class="composer-textarea tianyi-scroll"
                placeholder="输入要永久保存在天机阁的天意内容（可使用 <user> 代表玩家角色）..."
              ></textarea>
              <div class="composer-footer">
                <div class="pacing-selector">
                  <span class="pacing-prefix">默认力度：</span>
                  <button
                    v-for="pKey in DECREE_PACING_LIST"
                    :key="pKey"
                    type="button"
                    class="pacing-pill"
                    :class="[PACING_CLASS_MAP[pKey], { 'is-selected': newPresetPacing === pKey }]"
                    @click="newPresetPacing = pKey"
                  >
                    <i :class="PACING_META_MAP[pKey].icon"></i>
                    <span>{{ PACING_META_MAP[pKey].label }}</span>
                  </button>
                </div>
                <div style="display: flex; gap: 6px">
                  <button
                    type="button"
                    class="mini-btn is-primary"
                    :disabled="!newPresetContent.trim()"
                    @click="submitNewPreset"
                  >
                    存入天机阁
                  </button>
                  <button type="button" class="mini-btn" @click="showNewPresetForm = false">
                    收起
                  </button>
                </div>
              </div>
            </div>

            <!-- 预设列表 -->
            <div v-if="filteredPresets.length > 0" class="decree-list">
              <div
                v-for="(preset, pIndex) in filteredPresets"
                :key="preset.id"
                class="decree-card"
                :class="{
                  'is-dragging-source':
                    canReorderPresets && dragScope === 'presets' && dragFromIndex === pIndex,
                  'is-drag-over':
                    canReorderPresets &&
                    dragScope === 'presets' &&
                    dragOverIndex === pIndex &&
                    dragFromIndex !== pIndex,
                }"
                :draggable="canReorderPresets && dragArmedId === preset.id"
                @dragstart="onDragStart($event, 'presets', pIndex, preset.id)"
                @dragover.prevent="onDragOver('presets', pIndex)"
                @drop.prevent="onDrop('presets', pIndex)"
                @dragend="resetDragState"
              >
                <div class="decree-card-top">
                  <div class="decree-left-meta">
                    <span
                      v-if="canReorderPresets"
                      class="drag-handle"
                      title="按住拖拽调整预设顺序"
                      @pointerdown="dragArmedId = preset.id"
                      @pointerup="clearArmedIfIdle"
                    >
                      <i class="fa-solid fa-grip-vertical"></i>
                    </span>
                    <span class="preset-title-badge">
                      {{ preset.title || '天机藏卷' }}
                    </span>
                    <span class="pacing-badge is-static" :class="PACING_CLASS_MAP[preset.pacing]">
                      <i :class="PACING_META_MAP[preset.pacing].icon"></i>
                      <span>{{ PACING_META_MAP[preset.pacing].label }}</span>
                    </span>
                  </div>

                  <div class="decree-actions">
                    <button
                      type="button"
                      class="apply-preset-btn"
                      :disabled="!store.hasActiveChat"
                      :title="store.hasActiveChat ? '将此条天意加入当前聊天并立即激活' : '请先打开一个角色卡聊天'"
                      @click="store.applyPresetToChat(preset)"
                    >
                      <i class="fa-solid fa-bolt-lightning"></i>
                      <span>降下此天意</span>
                    </button>
                    <template v-if="canReorderPresets">
                      <button
                        type="button"
                        class="card-icon-btn"
                        :disabled="pIndex === 0"
                        title="上移预设"
                        @click="store.movePreset(preset.id, 'up')"
                      >
                        <i class="fa-solid fa-arrow-up"></i>
                      </button>
                      <button
                        type="button"
                        class="card-icon-btn"
                        :disabled="pIndex === filteredPresets.length - 1"
                        title="下移预设"
                        @click="store.movePreset(preset.id, 'down')"
                      >
                        <i class="fa-solid fa-arrow-down"></i>
                      </button>
                    </template>
                    <button
                      type="button"
                      class="card-icon-btn"
                      title="编辑预设"
                      @click="startEditPreset(preset)"
                    >
                      <i class="fa-solid fa-pen"></i>
                    </button>
                    <button
                      type="button"
                      class="card-icon-btn is-danger"
                      title="移除预设"
                      @click="store.removePreset(preset.id)"
                    >
                      <i class="fa-regular fa-trash-can"></i>
                    </button>
                  </div>
                </div>

                <!-- 预设编辑态 -->
                <div v-if="editingPresetId === preset.id" class="inline-editor">
                  <input
                    v-model="editingPresetTitle"
                    type="text"
                    class="preset-title-input"
                    placeholder="预设简称（选填）"
                  />
                  <textarea
                    v-model="editingPresetContent"
                    rows="2"
                    class="edit-textarea tianyi-scroll"
                  ></textarea>
                  <div class="edit-actions" style="justify-content: space-between; flex-wrap: wrap">
                    <div class="pacing-selector">
                      <button
                        v-for="pKey in DECREE_PACING_LIST"
                        :key="pKey"
                        type="button"
                        class="pacing-pill"
                        :class="[PACING_CLASS_MAP[pKey], { 'is-selected': editingPresetPacing === pKey }]"
                        @click="editingPresetPacing = pKey"
                      >
                        <span>{{ PACING_META_MAP[pKey].label }}</span>
                      </button>
                    </div>
                    <div style="display: flex; gap: 6px">
                      <button type="button" class="mini-btn is-primary" @click="saveEditPreset(preset.id)">
                        保存预设
                      </button>
                      <button type="button" class="mini-btn" @click="editingPresetId = null">
                        取消
                      </button>
                    </div>
                  </div>
                </div>

                <div v-else class="decree-content">
                  <p class="decree-text">{{ preset.content }}</p>
                </div>
              </div>
            </div>

            <div v-else class="empty-state">
              <div class="empty-seal tianyi-serif">藏</div>
              <p class="empty-title">没有找到匹配的天机阁预设</p>
              <p class="empty-sub">点击上方「新建预设」或「恢复范例」，即可跨角色卡随时复用常用天意。</p>
            </div>
          </div>

          <!-- ==================== Tab 3: 天枢设置 ==================== -->
          <div v-else class="tab-pane settings-pane">
            <!-- 设置块 1：世界书自动绑定策略 -->
            <div class="setting-group">
              <div class="setting-group-title">
                <i class="fa-solid fa-book-journal-whills"></i>
                <span>世界书自动托管与挂载位置</span>
              </div>
              <p class="setting-group-desc">
                《天意》无需手动导入世界书文件。有启用天意时自动创建并绑定世界书；无启用天意时自动禁用条目并解绑，零 Token 损耗。
              </p>

              <div class="radio-option-list">
                <label
                  class="radio-card"
                  :class="{ 'is-selected': store.globalStore.bindTarget === 'character_additional' }"
                  @click="store.setBindTarget('character_additional')"
                >
                  <div class="radio-head">
                    <span class="radio-dot"></span>
                    <strong>绑定至当前角色的次要（附加）世界书（推荐）</strong>
                  </div>
                  <p class="radio-sub">
                    挂载于角色附加世界书列表（<code>CharWorldbooks.additional</code>），保留原卡主要世界书不变，绝不占用聊天世界书。完美兼容只读取角色世界书的剧情推进、大纲导演与记忆总结类扩展。
                  </p>
                </label>

                <label
                  class="radio-card"
                  :class="{ 'is-selected': store.globalStore.bindTarget === 'global' }"
                  @click="store.setBindTarget('global')"
                >
                  <div class="radio-head">
                    <span class="radio-dot"></span>
                    <strong>绑定至全局世界书（群聊兼容备选）</strong>
                  </div>
                  <p class="radio-sub">
                    挂载于酒馆全局世界书列表。适合酒馆多人卡群聊模式等不存在单一当前角色的场景。
                  </p>
                </label>
              </div>
            </div>

            <!-- 设置块 2：正文前 <confirm> 任务确认块（无思维链） -->
            <div class="setting-group">
              <div class="setting-group-title">
                <i class="fa-solid fa-shield-halved"></i>
                <span>正文前 <code>&lt;confirm&gt;</code> 任务确认与显示（防蒸馏风控）</span>
              </div>
              <p class="setting-group-desc">
                完全不触碰模型思维链（零蒸馏误判风险），采用《平然世界书》同款的正文前 <code>&lt;confirm&gt;</code> 确认机制锚定服从度与白描禁则。
              </p>

              <div class="setting-row">
                <div>
                  <div class="setting-label">启用正文前 <code>&lt;confirm&gt;</code> 任务确认</div>
                  <div class="setting-hint">大幅增强模型对天意合理化推进与反出戏禁则的遵守率</div>
                </div>
                <label class="tiny-switch">
                  <input
                    type="checkbox"
                    :checked="store.globalStore.enableConfirmBlock"
                    @change="onToggleConfirmBlock"
                  />
                  <span class="tiny-track"></span>
                </label>
              </div>

              <div v-if="store.globalStore.enableConfirmBlock" class="setting-row">
                <div>
                  <div class="setting-label">聊天界面中的 <code>&lt;confirm&gt;</code> 块显示方式</div>
                  <div class="setting-hint">纯样式控制，无需酒馆正则，不改动发送给 AI 的上下文原文</div>
                </div>
                <div class="segmented-control">
                  <button
                    type="button"
                    class="seg-btn"
                    :class="{ 'is-active': store.globalStore.confirmDisplayMode === 'fold' }"
                    @click="store.setConfirmDisplayMode('fold')"
                  >
                    折叠微章
                  </button>
                  <button
                    type="button"
                    class="seg-btn"
                    :class="{ 'is-active': store.globalStore.confirmDisplayMode === 'show' }"
                    @click="store.setConfirmDisplayMode('show')"
                  >
                    展开全文
                  </button>
                  <button
                    type="button"
                    class="seg-btn"
                    :class="{ 'is-active': store.globalStore.confirmDisplayMode === 'hide' }"
                    @click="store.setConfirmDisplayMode('hide')"
                  >
                    完全隐藏
                  </button>
                </div>
              </div>
            </div>

            <!-- 设置块 3：界面与世界书维护 -->
            <div class="setting-group">
              <div class="setting-group-title">
                <i class="fa-solid fa-wrench"></i>
                <span>印章浮标与世界书维护</span>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-label">显示屏幕悬浮「天」字印章</div>
                  <div class="setting-hint">关闭后仍可从快捷栏「打开天意面板」脚本按钮打开本面板；若按钮也已隐藏，可在酒馆助手脚本卡片中重新勾选显示，或执行 <code>window.__tianyiPlugin__.openPanel()</code></div>
                </div>
                <label class="tiny-switch">
                  <input
                    type="checkbox"
                    :checked="store.globalStore.showFloatingSeal"
                    @change="onToggleFloatingSeal"
                  />
                  <span class="tiny-track"></span>
                </label>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-label">显示快捷栏「打开天意面板」脚本按钮</div>
                  <div class="setting-hint">与酒馆助手脚本卡片按钮同步，取消后刷新页面不会再自动恢复</div>
                </div>
                <label class="tiny-switch">
                  <input
                    type="checkbox"
                    :checked="store.isScriptButtonVisible"
                    @change="onToggleScriptButton"
                  />
                  <span class="tiny-track"></span>
                </label>
              </div>

              <div class="maintenance-btns">
                <button type="button" class="mini-btn" @click="store.resetSealPosition()">
                  <i class="fa-solid fa-location-crosshairs"></i>
                  <span>重置悬浮印章位置</span>
                </button>
                <button type="button" class="mini-btn is-primary" @click="store.manualForceSync()">
                  <i class="fa-solid fa-arrows-rotate"></i>
                  <span>立即强制同步世界书</span>
                </button>

                <template v-if="!confirmingPurgeWb">
                  <button type="button" class="mini-btn is-danger" @click="askPurgeWb">
                    <i class="fa-regular fa-trash-can"></i>
                    <span>解绑并移除《天意》世界书</span>
                  </button>
                </template>
                <template v-else>
                  <button type="button" class="mini-btn is-danger-solid" @click="confirmPurgeWb">
                    确认移除世界书
                  </button>
                  <button type="button" class="mini-btn" @click="confirmingPurgeWb = false">
                    取消
                  </button>
                </template>
              </div>
            </div>

            <!-- 设置块 4：版本与自动更新（免口令一键原地无损升级） -->
            <div ref="updateSectionRef" class="setting-group">
              <div class="setting-group-title">
                <i class="fa-solid fa-cloud-arrow-down"></i>
                <span>版本与自动更新</span>
              </div>
              <p class="setting-group-desc">
                自动从 GitHub（失败自动切换 jsDelivr 镜像）检查版本号与公告，绝不静默覆写；发现新版本后可免口令一键原地无损更新（保留全部设置与天机阁预设）。
              </p>

              <div class="setting-row">
                <div>
                  <div class="setting-label">开启定时自动检查更新</div>
                  <div class="setting-hint">{{ updateStatusSummary }}</div>
                </div>
                <div class="update-row-controls">
                  <button
                    type="button"
                    class="mini-btn"
                    :disabled="store.updateChecking || store.updateApplying"
                    @click="handleManualCheckUpdate"
                  >
                    <i class="fa-solid fa-rotate"></i>
                    <span>{{ store.updateChecking ? '检查中…' : '立即检查' }}</span>
                  </button>
                  <label class="tiny-switch" title="每小时最多检查一次版本号与公告">
                    <input
                      type="checkbox"
                      :checked="store.globalStore.autoCheckUpdate"
                      @change="onToggleAutoCheckUpdate"
                    />
                    <span class="tiny-track"></span>
                  </label>
                </div>
              </div>

              <!-- 新版本或作者公告卡片 -->
              <div
                v-if="showUpdateCard"
                class="update-card"
                :class="{ 'is-urgent': store.updateInfo.urgent }"
              >
                <div class="update-card-head">
                  <div>
                    <div class="update-card-title">{{ updateCardTitle }}</div>
                    <div class="update-card-sub">{{ updateCardSubtitle }}</div>
                  </div>
                </div>

                <div v-if="store.updateInfo.announcement" class="update-ann-box">
                  <div class="update-box-label">更新公告</div>
                  <div class="update-ann-text">{{ store.updateInfo.announcement }}</div>
                </div>

                <div
                  v-if="store.updateInfo.hasNewer && store.updateInfo.manifest?.notes?.length"
                  class="update-notes-box"
                >
                  <div class="update-box-label">本版更新内容</div>
                  <ul class="update-notes-list">
                    <li v-for="(note, idx) in store.updateInfo.manifest.notes" :key="idx">
                      {{ note }}
                    </li>
                  </ul>
                </div>

                <div v-if="store.updateInfo.hasNewer" class="update-card-actions">
                  <button
                    type="button"
                    class="seal-submit-btn update-apply-btn"
                    :disabled="store.updateApplying"
                    @click="store.applyOneClickUpdate()"
                  >
                    <i class="fa-solid fa-cloud-arrow-down"></i>
                    <span>{{ store.updateApplying ? '正在更新…' : `一键更新至 v${store.updateInfo.manifest?.latest}` }}</span>
                  </button>

                  <a
                    class="mini-btn update-link-btn"
                    :href="store.updateInfo.manifest?.url || TIANYI_UPDATE_CONFIG.releasePageUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <i class="fa-solid fa-arrow-up-right-from-square"></i>
                    <span>前往发布页</span>
                  </a>

                  <button
                    v-if="!store.updateInfo.urgent && !store.updateInfo.ignored"
                    type="button"
                    class="mini-btn"
                    :disabled="store.updateApplying"
                    @click="store.ignoreCurrentUpdate()"
                  >
                    忽略此版本
                  </button>
                </div>
              </div>

              <!-- 一键更新执行进度 / 结果条 -->
              <div
                v-if="store.updateApplyStatus && store.updateApplyStatus.text"
                class="update-apply-status"
                :class="{
                  'is-info': store.updateApplyStatus.kind === 'info',
                  'is-ok': store.updateApplyStatus.kind === 'ok',
                  'is-warn': store.updateApplyStatus.kind === 'warn',
                  'is-err': store.updateApplyStatus.kind === 'err',
                }"
              >
                {{ store.updateApplyStatus.text }}
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import type { DecreePacing, TianyiDecree } from '../schema';
import {
  AWARENESS_META_MAP,
  AWARENESS_MODE_LIST,
  DECREE_PACING_LIST,
  PACING_META_MAP,
} from '../schema';
import { useTianyiStore } from '../store';
import { formatUpdateTime, sanitizeUpdateText } from '../updater';
import { TIANYI_UPDATE_CONFIG, TIANYI_VERSION } from '../version';

const store = useTianyiStore();
const updateSectionRef = ref<HTMLElement | null>(null);

const PACING_CLASS_MAP: Record<DecreePacing, string> = {
  gradual: 'pacing-gradual',
  rapid: 'pacing-rapid',
  established: 'pacing-established',
};

// 新建本局敕令草稿
const draftContent = ref('');
const draftPacing = ref<DecreePacing>('gradual');

// 本局条目行内编辑状态
const editingDecreeId = ref<string | null>(null);
const editingText = ref('');

// 二次确认防误触状态
const confirmingClearChat = ref(false);
const confirmingPurgeWb = ref(false);

// 天机阁预设搜索与新建/编辑状态
const presetSearch = ref('');
const showNewPresetForm = ref(false);
const newPresetTitle = ref('');
const newPresetContent = ref('');
const newPresetPacing = ref<DecreePacing>('gradual');

const editingPresetId = ref<string | null>(null);
const editingPresetTitle = ref('');
const editingPresetContent = ref('');
const editingPresetPacing = ref<DecreePacing>('gradual');

const fileInputRef = ref<HTMLInputElement | null>(null);

// 拖拽排序状态（仅在按住左侧手柄时激活，不影响卡片正文划选文本）
type DragScope = 'chat' | 'presets';
const dragArmedId = ref<string | null>(null);
const dragScope = ref<DragScope | null>(null);
const dragFromIndex = ref<number | null>(null);
const dragOverIndex = ref<number | null>(null);

const canReorderPresets = computed(
  () => !presetSearch.value.trim() && store.globalStore.presets.length > 1,
);

function onDragStart(e: DragEvent, scope: DragScope, index: number, id: string): void {
  if (dragArmedId.value !== id) {
    e.preventDefault();
    return;
  }
  dragScope.value = scope;
  dragFromIndex.value = index;
  dragOverIndex.value = index;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  }
}

function onDragOver(scope: DragScope, index: number): void {
  if (dragScope.value !== scope || dragFromIndex.value === null) return;
  dragOverIndex.value = index;
}

function onDrop(scope: DragScope, targetIndex: number): void {
  if (dragScope.value === scope && dragFromIndex.value !== null && dragFromIndex.value !== targetIndex) {
    if (scope === 'chat') {
      store.reorderDecree(dragFromIndex.value, targetIndex);
    } else {
      store.reorderPreset(dragFromIndex.value, targetIndex);
    }
  }
  resetDragState();
}

function resetDragState(): void {
  dragArmedId.value = null;
  dragScope.value = null;
  dragFromIndex.value = null;
  dragOverIndex.value = null;
}

function clearArmedIfIdle(): void {
  if (dragScope.value === null) {
    dragArmedId.value = null;
  }
}

const statusPillClass = computed(() => {
  if (!store.hasActiveChat) return 'is-idle';
  if (store.activeDecreeCount > 0 && store.chatState.enabled) return 'is-running';
  return 'is-dormant';
});

const statusPillText = computed(() => {
  if (!store.hasActiveChat) return '未入聊天存档';
  if (!store.chatState.enabled || store.activeDecreeCount === 0) {
    return '天道敛息 · 零 Token 占用';
  }
  if (store.isSyncing) {
    return '正在敕令同步...';
  }
  if (store.wbStatus.effectiveLocation === 'character_additional') {
    return `已挂角色次要世界书 · 生效 ${store.activeDecreeCount} 条`;
  }
  if (store.wbStatus.effectiveLocation === 'global') {
    return `已挂全局世界书 · 生效 ${store.activeDecreeCount} 条`;
  }
  return `天道生效中 · ${store.activeDecreeCount} 条`;
});

const filteredPresets = computed(() => {
  const kw = presetSearch.value.trim().toLowerCase();
  if (!kw) return store.globalStore.presets;
  return store.globalStore.presets.filter(
    p => p.content.toLowerCase().includes(kw) || p.title.toLowerCase().includes(kw),
  );
});

function closeModal(): void {
  store.isModalOpen = false;
  confirmingClearChat.value = false;
  confirmingPurgeWb.value = false;
}

function onOverlayKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    closeModal();
  }
}

function onMasterSwitchChange(e: Event): void {
  store.setChatEnabled((e.target as HTMLInputElement).checked);
}

function submitNewDecree(): void {
  if (store.addDecree(draftContent.value, draftPacing.value)) {
    draftContent.value = '';
  }
}

function startEditDecree(item: TianyiDecree): void {
  editingDecreeId.value = item.id;
  editingText.value = item.content;
}

function saveEditDecree(id: string): void {
  if (store.updateDecreeContent(id, editingText.value)) {
    editingDecreeId.value = null;
    editingText.value = '';
  }
}

function cancelEditDecree(): void {
  editingDecreeId.value = null;
  editingText.value = '';
}

function askClearChat(): void {
  confirmingClearChat.value = true;
  setTimeout(() => {
    confirmingClearChat.value = false;
  }, 4000);
}

function confirmClearChat(): void {
  store.clearChatDecrees();
  confirmingClearChat.value = false;
}

function submitNewPreset(): void {
  if (
    store.saveDecreeToPresets({
      title: newPresetTitle.value,
      content: newPresetContent.value,
      pacing: newPresetPacing.value,
    })
  ) {
    newPresetTitle.value = '';
    newPresetContent.value = '';
    showNewPresetForm.value = false;
  }
}

function startEditPreset(preset: TianyiDecree): void {
  editingPresetId.value = preset.id;
  editingPresetTitle.value = preset.title;
  editingPresetContent.value = preset.content;
  editingPresetPacing.value = preset.pacing;
}

function saveEditPreset(id: string): void {
  if (
    store.updatePreset(
      id,
      editingPresetContent.value,
      editingPresetPacing.value,
      editingPresetTitle.value,
    )
  ) {
    editingPresetId.value = null;
  }
}

function handleExportPresets(): void {
  const jsonStr = store.exportPresetsJson();
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const hostDoc = (window.parent?.document || document) as Document;
  const link = hostDoc.createElement('a');
  link.href = url;
  link.download = `天意-天机阁预设备份-${new Date().toISOString().slice(0, 10)}.json`;
  hostDoc.body.appendChild(link);
  link.click();
  hostDoc.body.removeChild(link);
  URL.revokeObjectURL(url);
  toastr.success('已导出天机阁预设 JSON 文件');
}

function triggerImportFile(): void {
  fileInputRef.value?.click();
}

async function handleImportFileChange(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    store.importPresetsJson(text);
  } finally {
    input.value = '';
  }
}

function onToggleConfirmBlock(e: Event): void {
  store.setEnableConfirmBlock((e.target as HTMLInputElement).checked);
}

function onToggleFloatingSeal(e: Event): void {
  store.setShowFloatingSeal((e.target as HTMLInputElement).checked);
}

function onToggleScriptButton(e: Event): void {
  store.setScriptButtonVisible((e.target as HTMLInputElement).checked);
}

function onToggleAutoCheckUpdate(e: Event): void {
  store.setAutoCheckUpdate((e.target as HTMLInputElement).checked);
}

function handleManualCheckUpdate(): void {
  void store.checkForUpdates({ manual: true });
}

function jumpToUpdateSection(): void {
  store.activeTab = 'settings';
  nextTick(() => {
    try {
      updateSectionRef.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch {
      // 忽略滚动异常
    }
  });
}

const showUpdateCard = computed(() =>
  Boolean(store.updateInfo.manifest && (store.updateInfo.hasNewer || store.updateInfo.announcement)),
);

const updateStatusSummary = computed(() => {
  const info = store.updateInfo;
  const s = info.store;
  const m = info.manifest;
  let txt = `当前 v${TIANYI_VERSION}`;
  if (store.updateChecking) {
    txt += ' · 正在检查…';
  } else if (s.error && Number(s.checkedAt || 0) > Number(s.okAt || 0)) {
    txt += ` · 上次检查失败（${sanitizeUpdateText(s.error, 140)}）`;
  } else if (m && info.hasNewer) {
    txt += ` · 线上最新 v${m.latest}（来源：${s.source || '-'}）`;
  } else if (m && s.okAt) {
    txt += ` · 已是最新（${formatUpdateTime(s.okAt)} 检查 · 来源：${s.source || '-'}）`;
  } else {
    txt += ' · 尚未检查';
  }
  if (!store.globalStore.autoCheckUpdate) {
    txt += ' · 自动检查已关闭';
  }
  return txt;
});

const updateCardTitle = computed(() => {
  const info = store.updateInfo;
  const m = info.manifest;
  if (!m) return '';
  if (!info.hasNewer) return '作者更新公告';
  return info.urgent ? `建议尽快更新至 v${m.latest}` : `发现新版本 v${m.latest}`;
});

const updateCardSubtitle = computed(() => {
  const info = store.updateInfo;
  const m = info.manifest;
  if (!m) return '';
  if (!info.hasNewer) return `当前 v${TIANYI_VERSION} · 已是最新版本`;
  if (info.urgent) return `当前 v${TIANYI_VERSION} 低于安全基线 v${m.minSafe}，建议立即升级`;
  if (info.ignored) return `当前 v${TIANYI_VERSION} · 已忽略此版本，仍可随时点击下方按钮更新`;
  return m.package
    ? `当前 v${TIANYI_VERSION} · 支持免口令一键原地无损更新，或前往发布页手动下载`
    : `当前 v${TIANYI_VERSION} · 请前往发布页下载最新脚本文件`;
});

// 打开面板或切换至设置页时，同步酒馆助手中脚本按钮的实时可见状态
watch(
  () => [store.isModalOpen, store.activeTab] as const,
  ([open, tab]) => {
    if (open && tab === 'settings') {
      store.syncScriptButtonStateFromTavern();
    }
  },
);

function askPurgeWb(): void {
  confirmingPurgeWb.value = true;
  setTimeout(() => {
    confirmingPurgeWb.value = false;
  }, 4500);
}

async function confirmPurgeWb(): Promise<void> {
  confirmingPurgeWb.value = false;
  await store.cleanAndRemoveWorldbook();
}
</script>

<style scoped>
.tianyi-overlay {
  position: fixed;
  inset: 0;
  z-index: 9995;
  background: var(--c-overlay);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
}

.tianyi-panel {
  position: relative;
  width: min(680px, 96vw);
  max-height: min(86vh, 780px);
  display: flex;
  flex-direction: column;
  background: linear-gradient(180deg, #171922 0%, #121319 100%);
  border: 1px solid var(--c-border-strong);
  border-radius: 14px;
  box-shadow:
    0 22px 60px rgba(0, 0, 0, 0.78),
    0 0 0 1px rgba(239, 210, 141, 0.08),
    inset 0 1px 0 rgba(239, 210, 141, 0.22);
  overflow: hidden;
}

/* 四角鎏金回纹折角 */
.tianyi-corner {
  position: absolute;
  width: 12px;
  height: 12px;
  border-color: var(--c-primary);
  border-style: solid;
  opacity: 0.65;
  pointer-events: none;
  z-index: 2;
}
.corner-tl {
  top: 6px;
  left: 6px;
  border-width: 1.5px 0 0 1.5px;
  border-top-left-radius: 4px;
}
.corner-tr {
  top: 6px;
  right: 6px;
  border-width: 1.5px 1.5px 0 0;
  border-top-right-radius: 4px;
}
.corner-bl {
  bottom: 6px;
  left: 6px;
  border-width: 0 0 1.5px 1.5px;
  border-bottom-left-radius: 4px;
}
.corner-br {
  bottom: 6px;
  right: 6px;
  border-width: 0 1.5px 1.5px 0;
  border-bottom-right-radius: 4px;
}

/* 顶栏 */
.tianyi-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 18px 13px;
  background: radial-gradient(ellipse at top left, rgba(216, 179, 101, 0.11), transparent 65%);
  border-bottom: 1px solid var(--c-border);
}

.tianyi-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.tianyi-logo-seal {
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 9px;
  background: linear-gradient(145deg, #ab342e 0%, #741c18 100%);
  border: 1px solid rgba(239, 210, 141, 0.6);
  color: #f8e8c2;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.05em;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.4);
}

.tianyi-brand-text {
  min-width: 0;
}

.tianyi-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.tianyi-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--c-primary-strong);
  letter-spacing: 0.04em;
}

.tianyi-motto {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--c-text-muted);
}

.tianyi-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  border: 1px solid var(--c-border);
  background: rgba(0, 0, 0, 0.25);
  color: var(--c-text-secondary);
}

.tianyi-status-pill .status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--c-text-muted);
}

.tianyi-status-pill.is-running {
  border-color: rgba(69, 178, 141, 0.45);
  background: var(--c-success-muted);
  color: #7ee2be;
}
.tianyi-status-pill.is-running .status-dot {
  background: var(--c-success);
  box-shadow: 0 0 6px var(--c-success);
}

.tianyi-header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.tianyi-master-switch {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  user-select: none;
  padding: 4px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--c-border);
}

.tianyi-master-switch input {
  display: none;
}

.switch-track {
  position: relative;
  width: 30px;
  height: 16px;
  border-radius: 999px;
  background: #333644;
  transition: background 0.2s ease;
}

.switch-track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #cfc9bc;
  transition: transform 0.2s ease, background 0.2s ease;
}

.tianyi-master-switch input:checked + .switch-track {
  background: var(--c-accent-seal);
}

.tianyi-master-switch input:checked + .switch-track::after {
  transform: translateX(14px);
  background: #fff2d6;
}

.switch-label {
  font-size: 12px;
  color: var(--c-text-secondary);
  font-weight: 500;
}

.tianyi-icon-btn {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: rgba(255, 255, 255, 0.04);
  color: var(--c-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.18s ease;
}

.tianyi-icon-btn:hover {
  background: rgba(200, 62, 55, 0.2);
  border-color: rgba(200, 62, 55, 0.5);
  color: #fff;
}

/* 认知模式双卡片 */
.tianyi-mode-section {
  padding: 11px 18px 12px;
  background: rgba(0, 0, 0, 0.16);
  border-bottom: 1px solid var(--c-border);
}

.section-caption {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--c-primary);
  margin-bottom: 8px;
  letter-spacing: 0.03em;
}

.mode-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 540px) {
  .mode-cards {
    grid-template-columns: 1fr;
  }
}

.mode-card {
  text-align: left;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: var(--c-surface-elevated);
  color: var(--c-text);
  cursor: pointer;
  transition: all 0.18s ease;
}

.mode-card:hover {
  background: var(--c-surface-hover);
  border-color: var(--c-border);
}

.mode-card.is-selected {
  border-color: var(--c-primary);
  background: linear-gradient(135deg, rgba(216, 179, 101, 0.14) 0%, rgba(27, 29, 38, 0.95) 100%);
  box-shadow: inset 0 0 14px rgba(216, 179, 101, 0.08);
}

.mode-card-head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 3px;
}

.mode-icon {
  color: var(--c-primary);
  font-size: 13px;
}

.mode-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--c-text);
}

.mode-active-tag {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--c-accent-seal);
  color: #fff5e1;
  font-size: 10.5px;
  font-weight: 600;
}

.mode-desc {
  margin: 0;
  font-size: 11.5px;
  color: var(--c-text-muted);
  line-height: 1.4;
}

.mode-card.is-selected .mode-desc {
  color: var(--c-text-secondary);
}

.tianyi-no-chat-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 18px;
  background: rgba(224, 159, 62, 0.12);
  border-bottom: 1px solid rgba(224, 159, 62, 0.3);
  color: #f0c987;
  font-size: 12px;
}

/* 标签栏 */
.tianyi-tabs {
  display: flex;
  gap: 4px;
  padding: 8px 18px 0;
  border-bottom: 1px solid var(--c-border);
  background: rgba(0, 0, 0, 0.1);
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 13px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--c-text-muted);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.18s ease;
}

.tab-btn:hover {
  color: var(--c-text);
}

.tab-btn.is-active {
  color: var(--c-primary-strong);
  border-bottom-color: var(--c-primary);
  font-weight: 600;
}

.tab-count {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(216, 179, 101, 0.15);
  color: var(--c-primary);
  font-size: 11px;
}

/* 主体滚动区 */
.tianyi-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 18px 18px;
}

/* 敕令输入台 */
.composer-box {
  padding: 11px 12px;
  border-radius: 11px;
  background: var(--c-surface-sunken);
  border: 1px solid var(--c-border);
  margin-bottom: 12px;
  transition: border-color 0.2s ease;
}

.composer-box:focus-within {
  border-color: var(--c-primary);
}

.composer-box.is-disabled {
  opacity: 0.55;
}

.composer-textarea,
.edit-textarea {
  width: 100%;
  resize: vertical;
  min-height: 52px;
  max-height: 150px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--c-text);
  font-size: 13.5px;
  line-height: 1.55;
  font-family: inherit;
}

.composer-textarea::placeholder {
  color: var(--c-text-muted);
}

.composer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 8px;
  margin-top: 6px;
  border-top: 1px dashed rgba(216, 179, 101, 0.16);
}

.pacing-selector {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.pacing-prefix {
  font-size: 11.5px;
  color: var(--c-text-muted);
}

.pacing-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.03);
  color: var(--c-text-secondary);
  font-size: 11.5px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pacing-pill:hover {
  border-color: var(--c-border-strong);
  color: var(--c-text);
}

.pacing-pill.is-selected.pacing-gradual {
  border-color: #5ca4d6;
  background: rgba(92, 164, 214, 0.18);
  color: #a9d9fa;
}

.pacing-pill.is-selected.pacing-rapid {
  border-color: #df6955;
  background: rgba(223, 105, 85, 0.2);
  color: #ffb4a6;
}

.pacing-pill.is-selected.pacing-established {
  border-color: var(--c-primary);
  background: rgba(216, 179, 101, 0.2);
  color: var(--c-primary-strong);
}

.pacing-hint {
  margin-top: 6px;
  font-size: 11px;
  color: var(--c-text-muted);
  display: flex;
  align-items: center;
  gap: 5px;
}

.seal-submit-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 15px;
  border-radius: 8px;
  border: 1px solid rgba(239, 210, 141, 0.45);
  background: linear-gradient(135deg, var(--c-accent-seal) 0%, #992722 100%);
  color: #fff6e4;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(200, 62, 55, 0.32);
  transition: all 0.18s ease;
}

.seal-submit-btn:hover:not(:disabled) {
  background: linear-gradient(135deg, var(--c-accent-seal-hover) 0%, #b12f29 100%);
  transform: translateY(-1px);
}

.seal-submit-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  box-shadow: none;
}

/* 列表与卡片 */
.list-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 9px;
}

.toolbar-summary {
  font-size: 12px;
  color: var(--c-text-muted);
}

.toolbar-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: var(--c-surface-elevated);
  color: var(--c-text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.mini-btn:hover:not(:disabled) {
  background: var(--c-surface-hover);
  border-color: var(--c-border-strong);
  color: var(--c-text);
}

.mini-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.mini-btn.is-primary {
  border-color: var(--c-border-strong);
  background: var(--c-primary-muted);
  color: var(--c-primary-strong);
}

.mini-btn.is-danger {
  color: #e98a85;
  border-color: rgba(222, 91, 84, 0.3);
}

.mini-btn.is-danger:hover {
  background: rgba(222, 91, 84, 0.16);
  border-color: var(--c-danger);
}

.mini-btn.is-danger-solid {
  background: var(--c-accent-seal);
  border-color: #f3938d;
  color: #fff;
  font-weight: 600;
}

.decree-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.decree-card {
  padding: 10px 13px;
  border-radius: 10px;
  background: var(--c-surface-elevated);
  border: 1px solid var(--c-border);
  transition:
    border-color 0.18s ease,
    opacity 0.18s ease,
    background 0.18s ease;
}

.decree-card:hover {
  border-color: var(--c-border-strong);
}

.decree-card.is-inactive {
  opacity: 0.52;
  border-color: rgba(255, 255, 255, 0.08);
}

.decree-card.is-dragging-source {
  opacity: 0.38;
  border-style: dashed;
}

.decree-card.is-drag-over {
  border-color: var(--c-primary-strong);
  box-shadow:
    0 0 0 1px var(--c-primary),
    inset 0 0 12px rgba(216, 179, 101, 0.14);
}

.drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 22px;
  margin-right: -2px;
  color: var(--c-text-muted);
  cursor: grab;
  user-select: none;
  touch-action: none;
  opacity: 0.65;
  transition: color 0.15s ease, opacity 0.15s ease;
}

.drag-handle:hover {
  color: var(--c-primary-strong);
  opacity: 1;
}

.drag-handle:active {
  cursor: grabbing;
}

.decree-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.decree-left-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.decree-index {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--c-primary);
}

.pacing-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  border: 1px solid transparent;
  cursor: pointer;
  transition: transform 0.15s ease;
}

.pacing-badge:not(.is-static):hover {
  transform: scale(1.03);
}

.pacing-badge.is-static {
  cursor: default;
}

.cycle-icon {
  font-size: 9.5px;
  opacity: 0.7;
}

.pacing-badge.pacing-gradual {
  background: rgba(92, 164, 214, 0.16);
  border-color: rgba(92, 164, 214, 0.4);
  color: #9ed2f7;
}

.pacing-badge.pacing-rapid {
  background: rgba(223, 105, 85, 0.18);
  border-color: rgba(223, 105, 85, 0.45);
  color: #ffb1a3;
}

.pacing-badge.pacing-established {
  background: rgba(216, 179, 101, 0.18);
  border-color: rgba(216, 179, 101, 0.45);
  color: var(--c-primary-strong);
}

.decree-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.card-icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--c-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.card-icon-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.06);
  color: var(--c-primary-strong);
}

.card-icon-btn:disabled {
  opacity: 0.26;
  cursor: not-allowed;
}

.card-icon-btn.is-danger:hover {
  background: rgba(222, 91, 84, 0.16);
  color: #ff8e88;
}

.decree-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--c-primary);
  margin-bottom: 2px;
}

.decree-text {
  margin: 0;
  font-size: 13.5px;
  color: var(--c-text);
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.inline-editor {
  margin-top: 6px;
  padding: 8px;
  border-radius: 8px;
  background: var(--c-surface-sunken);
  border: 1px solid var(--c-border-strong);
}

.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 6px;
}

/* 迷你开关 */
.tiny-switch {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}

.tiny-switch input {
  display: none;
}

.tiny-track {
  position: relative;
  width: 28px;
  height: 15px;
  border-radius: 999px;
  background: #353847;
  transition: background 0.18s ease;
}

.tiny-track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #c8c2b4;
  transition: transform 0.18s ease, background 0.18s ease;
}

.tiny-switch input:checked + .tiny-track {
  background: var(--c-primary);
}

.tiny-switch input:checked + .tiny-track::after {
  transform: translateX(13px);
  background: #17140d;
}

/* 天机阁预设专属样式 */
.preset-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.search-input-wrap {
  flex: 1;
  min-width: 180px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--c-surface-sunken);
  border: 1px solid var(--c-border);
  color: var(--c-text-muted);
  font-size: 12.5px;
}

.search-input {
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--c-text);
  font-size: 12.5px;
}

.preset-top-btns {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.preset-title-input {
  width: 100%;
  padding: 4px 0 6px;
  margin-bottom: 6px;
  border: none;
  border-bottom: 1px solid rgba(216, 179, 101, 0.18);
  outline: none;
  background: transparent;
  color: var(--c-primary-strong);
  font-size: 13px;
  font-weight: 600;
}

.preset-title-badge {
  font-size: 13px;
  font-weight: 600;
  color: var(--c-primary-strong);
}

.apply-preset-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(239, 210, 141, 0.45);
  background: linear-gradient(135deg, rgba(200, 62, 55, 0.88) 0%, rgba(145, 34, 29, 0.92) 100%);
  color: #fff5e2;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.apply-preset-btn:hover:not(:disabled) {
  background: var(--c-accent-seal-hover);
}

.apply-preset-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* 空状态 */
.empty-state {
  text-align: center;
  padding: 28px 16px;
  border-radius: 11px;
  border: 1px dashed rgba(216, 179, 101, 0.22);
  background: rgba(0, 0, 0, 0.14);
}

.empty-seal {
  width: 44px;
  height: 44px;
  margin: 0 auto 10px;
  border-radius: 10px;
  border: 1px solid var(--c-border);
  background: rgba(216, 179, 101, 0.07);
  color: var(--c-primary);
  font-size: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-title {
  margin: 0 0 5px;
  font-size: 14px;
  font-weight: 600;
  color: var(--c-text-secondary);
}

.empty-sub {
  margin: 0;
  font-size: 12px;
  color: var(--c-text-muted);
  line-height: 1.6;
}

/* 设置面板 */
.settings-pane {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.setting-group {
  padding: 13px 14px;
  border-radius: 11px;
  background: var(--c-surface-elevated);
  border: 1px solid var(--c-border);
}

.setting-group-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--c-primary-strong);
  margin-bottom: 4px;
}

.setting-group-desc {
  margin: 0 0 11px;
  font-size: 12px;
  color: var(--c-text-muted);
  line-height: 1.5;
}

.radio-option-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.radio-card {
  padding: 9px 12px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: var(--c-surface-sunken);
  cursor: pointer;
  transition: all 0.16s ease;
}

.radio-card.is-selected {
  border-color: var(--c-primary);
  background: rgba(216, 179, 101, 0.09);
}

.radio-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--c-text);
  margin-bottom: 3px;
}

.radio-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--c-text-muted);
  position: relative;
}

.radio-card.is-selected .radio-dot {
  border-color: var(--c-primary);
  background: var(--c-primary);
}

.radio-sub {
  margin: 0;
  padding-left: 20px;
  font-size: 11.5px;
  color: var(--c-text-muted);
  line-height: 1.45;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.setting-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--c-text);
}

.setting-hint {
  font-size: 11px;
  color: var(--c-text-muted);
  margin-top: 2px;
}

.segmented-control {
  display: inline-flex;
  border-radius: 7px;
  padding: 2px;
  background: var(--c-surface-sunken);
  border: 1px solid var(--c-border);
  flex-shrink: 0;
}

.seg-btn {
  padding: 3px 9px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--c-text-muted);
  font-size: 11.5px;
  cursor: pointer;
}

.seg-btn.is-active {
  background: var(--c-primary-muted);
  color: var(--c-primary-strong);
  font-weight: 600;
}

.maintenance-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

/* 版本与自动更新样式 */
.tianyi-version-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--c-primary);
  background: rgba(216, 179, 101, 0.12);
  border: 1px solid rgba(216, 179, 101, 0.28);
}

.tianyi-update-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(69, 178, 141, 0.55);
  background: rgba(69, 178, 141, 0.18);
  color: #82e8c5;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.tianyi-update-chip:hover {
  background: rgba(69, 178, 141, 0.28);
}

.tianyi-update-chip.is-urgent {
  border-color: rgba(222, 91, 84, 0.7);
  background: rgba(222, 91, 84, 0.22);
  color: #ffaaa5;
}

.tianyi-ver-check-btn {
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--c-border);
  background: rgba(255, 255, 255, 0.04);
  color: var(--c-text-secondary);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.tianyi-ver-check-btn:hover:not(:disabled) {
  border-color: var(--c-primary);
  color: var(--c-primary-strong);
}

.tianyi-ver-check-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.tianyi-update-inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 16px;
  font-size: 12px;
  border-bottom: 1px solid var(--c-border);
  background: rgba(216, 179, 101, 0.09);
  color: var(--c-text);
}

.tianyi-update-inline.is-ok {
  background: rgba(69, 178, 141, 0.14);
  color: #9bf0d1;
}

.tianyi-update-inline.is-warn {
  background: rgba(224, 159, 62, 0.14);
  color: #f3c87b;
}

.tianyi-update-inline.is-urgent {
  background: rgba(222, 91, 84, 0.18);
  color: #ffb1ac;
}

.tianyi-update-inline-text {
  min-width: 0;
  word-break: break-word;
}

.tianyi-update-inline-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.inline-close-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  opacity: 0.75;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.inline-close-btn:hover {
  opacity: 1;
  background: rgba(255, 255, 255, 0.08);
}

.tab-update-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #45b28d;
  box-shadow: 0 0 6px rgba(69, 178, 141, 0.8);
}

.tab-update-dot.is-urgent {
  background: #e2514a;
  box-shadow: 0 0 7px rgba(226, 81, 74, 0.9);
}

.update-row-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.update-card {
  margin-top: 10px;
  padding: 12px 13px;
  border-radius: 10px;
  border: 1px solid rgba(216, 179, 101, 0.35);
  background: rgba(13, 14, 19, 0.72);
}

.update-card.is-urgent {
  border-color: rgba(222, 91, 84, 0.65);
  background: rgba(45, 16, 16, 0.45);
}

.update-card-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--c-primary-strong);
}

.update-card.is-urgent .update-card-title {
  color: #ffb1ac;
}

.update-card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--c-text-muted);
}

.update-ann-box,
.update-notes-box {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}

.update-box-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--c-text-secondary);
  margin-bottom: 4px;
}

.update-ann-text {
  font-size: 12px;
  color: var(--c-text);
  white-space: pre-wrap;
  line-height: 1.55;
}

.update-notes-list {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  color: var(--c-text);
  line-height: 1.6;
}

.update-card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.update-apply-btn {
  padding: 6px 13px;
  font-size: 12px;
}

.update-link-btn {
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.update-apply-status {
  margin-top: 10px;
  padding: 8px 11px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
  border: 1px solid var(--c-border);
  background: rgba(255, 255, 255, 0.04);
  color: var(--c-text-secondary);
}

.update-apply-status.is-ok {
  border-color: rgba(69, 178, 141, 0.5);
  background: rgba(69, 178, 141, 0.13);
  color: #8ee8c8;
}

.update-apply-status.is-warn {
  border-color: rgba(224, 159, 62, 0.5);
  background: rgba(224, 159, 62, 0.13);
  color: #f3c87b;
}

.update-apply-status.is-err {
  border-color: rgba(222, 91, 84, 0.55);
  background: rgba(222, 91, 84, 0.15);
  color: #ffb1ac;
}

/* 弹窗进出场动效 */
.tianyi-modal-fade-enter-active,
.tianyi-modal-fade-leave-active {
  transition: opacity 0.2s ease;
}

.tianyi-modal-fade-enter-active .tianyi-panel,
.tianyi-modal-fade-leave-active .tianyi-panel {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}

.tianyi-modal-fade-enter-from,
.tianyi-modal-fade-leave-to {
  opacity: 0;
}

.tianyi-modal-fade-enter-from .tianyi-panel,
.tianyi-modal-fade-leave-to .tianyi-panel {
  transform: scale(0.96) translateY(6px);
}
</style>
