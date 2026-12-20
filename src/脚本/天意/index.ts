import { createScriptIdDiv, teleportStyle } from '@util/script';
import ExtensionDrawer from './components/ExtensionDrawer.vue';
import TianyiRoot from './components/TianyiRoot.vue';
import { useTianyiStore } from './store';
import './theme.css';

const ROOT_MOUNT_ATTR = 'data-tianyi-mount';
const SCRIPT_BUTTON_OPEN = '打开天意面板';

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

  // 4. 在酒馆助手脚本卡片上注册快捷打开按钮
  replaceScriptButtons([{ name: SCRIPT_BUTTON_OPEN, visible: true }]);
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

  console.info('[天意] 司天监因果律外挂已就绪');

  // 7. 卸载时完整清理所有实例、DOM、类名与定时器
  $(window).on('pagehide', () => {
    store.disposeStore();
    rootApp.unmount();
    $rootMount.remove();
    if ($drawerMount) {
      drawerApp.unmount();
      $drawerMount.remove();
    }
    $('body').removeClass('tianyi-confirm-fold tianyi-confirm-hide');
    destroyTeleportedStyles();
    console.info('[天意] 已安全卸载并清理界面');
  });
}

$(() => {
  errorCatched(init)();
});
