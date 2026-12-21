import { createScriptIdDiv, teleportStyle } from '@util/script';
import ExtensionDrawer from './components/ExtensionDrawer.vue';
import TianyiRoot from './components/TianyiRoot.vue';
import { SCRIPT_BUTTON_OPEN } from './script-button';
import { useTianyiStore } from './store';
import './theme.css';
import { TIANYI_VERSION, TIANYI_VERSION_MARKER } from './version';

const ROOT_MOUNT_ATTR = 'data-tianyi-mount';
const GLOBAL_API_KEY = '__tianyiPlugin__';

function init(): void {
  // 幂等清理前次可能残留的同源挂载节点
  $(`[${ROOT_MOUNT_ATTR}]`).remove();

  const pinia = createPinia();

  // 1. 挂载顶层悬浮印章与天意主面板至 body（完全独立于任何消息楼层与状态栏）
  const rootApp = createApp(TianyiRoot).use(pinia);
  const $rootMount = createScriptIdDiv().attr(ROOT_MOUNT_ATTR, 'overlay').appendTo('body');
  rootApp.mount($rootMount[0]);

  // 2. 挂载酒馆顶部扩展设置栏折叠入口（#extensions_settings2 存在时）
  const drawerApp = createApp(ExtensionDrawer).use(pinia);
  let $drawerMount: JQuery<HTMLDivElement> | null = null;
  if ($('#extensions_settings2').length > 0) {
    $drawerMount = createScriptIdDiv()
      .attr(ROOT_MOUNT_ATTR, 'drawer')
      .appendTo('#extensions_settings2');
    drawerApp.mount($drawerMount[0]);
  }

  // 3. 将脚本 iframe 内生成的组件样式同步投射到主界面 head
  const { destroy: destroyTeleportedStyles } = teleportStyle();

  const store = useTianyiStore(pinia);

  // 启动时执行一次与当前聊天的状态对齐
  store.reloadForChatChange();

  // 4. 安全初始化酒馆助手快捷栏按钮（不覆盖用户取消显示/删除的按钮状态）
  store.initScriptButtonOnStartup();
  eventOn(getButtonEvent(SCRIPT_BUTTON_OPEN), () => {
    store.isModalOpen = true;
  });

  // 5. 监听切换角色卡或切换聊天存档，自动加载对应聊天的天意并同步/解绑角色次要世界书
  eventOn(tavern_events.CHAT_CHANGED, () => {
    store.reloadForChatChange();
  });

  // 6. 在请求生成前确保排队的防抖世界书同步已完成落盘
  eventOn(tavern_events.GENERATION_AFTER_COMMANDS, async () => {
    await store.flushWorldbookSync();
  });

  // 7. 启动定时自动检查更新（首次延迟 6 秒，之后每小时最多检查一次，绝不静默覆盖）
  store.startUpdateSchedule();

  // 8. 暴露只读与快捷控制台接口，同时保留编译后不可被压缩消除的版本标记
  const hostWin = (window.parent || window) as Window & Record<string, unknown>;
  const publicApi = {
    version: TIANYI_VERSION,
    marker: TIANYI_VERSION_MARKER,
    openPanel: () => {
      store.isModalOpen = true;
    },
    openUpdatePanel: () => {
      store.openUpdateSection();
    },
    checkUpdate: () => store.checkForUpdates({ manual: true }),
    applyUpdate: () => store.applyOneClickUpdate(),
    getUpdateInfo: () => ({
      current: TIANYI_VERSION,
      latest: store.updateInfo.manifest?.latest || '',
      hasNewer: store.updateInfo.hasNewer,
      urgent: store.updateInfo.urgent,
      ignored: store.updateInfo.ignored,
      checkedAt: store.updateInfo.store.checkedAt || 0,
    }),
  };
  hostWin[GLOBAL_API_KEY] = publicApi;

  console.info(`[天意 v${TIANYI_VERSION}] 司天监因果律外挂已就绪 (${TIANYI_VERSION_MARKER})`);

  // 9. 卸载时完整清理所有实例、DOM、类名与定时器
  $(window).on('pagehide', () => {
    store.disposeStore();
    rootApp.unmount();
    $rootMount.remove();
    if ($drawerMount) {
      drawerApp.unmount();
      $drawerMount.remove();
    }
    if (hostWin[GLOBAL_API_KEY] === publicApi) {
      delete hostWin[GLOBAL_API_KEY];
    }
    $('body').removeClass('tianyi-confirm-fold tianyi-confirm-hide');
    destroyTeleportedStyles();
    console.info(`[天意 v${TIANYI_VERSION}] 已安全卸载并清理界面`);
  });
}

$(() => {
  errorCatched(init)();
});
