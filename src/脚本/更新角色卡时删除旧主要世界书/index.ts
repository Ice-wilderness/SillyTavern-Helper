export {};

$(() => {
  errorCatched(() => {
    const host = window.parent as Window &
      typeof globalThis & {
        __thOldPrimaryWorldbookCleanup?: { dispose: () => void };
      };
    const tag = '[更新角色卡时删除旧主要世界书]';
    host.__thOldPrimaryWorldbookCleanup?.dispose();
    const originalFetch = host.fetch;
    let active = true;

    type Replacement = { avatar: string; worldbook: string; snapshot: string };

    function isShared(avatar: string, worldbook: string): boolean {
      if (getGlobalWorldbookNames().includes(worldbook)) return true;
      return SillyTavern.characters.some(character => {
        if (character.avatar === avatar) return false;
        const books = getCharWorldbookNames(character.avatar);
        return books.primary === worldbook || books.additional.includes(worldbook);
      });
    }

    async function capture(input: RequestInfo | URL, init?: RequestInit): Promise<Replacement | null> {
      const request = input instanceof host.Request ? input : null;
      const url = new URL(request ? request.url : String(input), host.location.href);
      if (
        url.origin !== host.location.origin ||
        url.pathname !== '/api/characters/import' ||
        (init?.method ?? request?.method ?? 'GET').toUpperCase() !== 'POST'
      ) {
        return null;
      }

      // FormData 来自主页面，不能使用脚本 iframe 的 instanceof FormData。
      const body =
        init?.body instanceof host.FormData
          ? init.body
          : !init?.body && request
            ? await request.clone().formData()
            : null;
      const preservedName = body?.get('preserved_name');
      if (typeof preservedName !== 'string' || !preservedName) return null;
      const avatar = preservedName.endsWith('.png') ? preservedName : `${preservedName}.png`;
      if (!getCharData(avatar)) return null;
      const worldbook = getCharWorldbookNames(avatar).primary;
      if (!worldbook || !getWorldbookNames().includes(worldbook)) return null;
      if (isShared(avatar, worldbook)) {
        console.warn(tag, '保留共享的主要世界书', worldbook);
        toastr.warning(`主要世界书「${worldbook}」还被其他角色卡或全局使用，已保留。`);
        return null;
      }
      return { avatar, worldbook, snapshot: JSON.stringify(await getWorldbook(worldbook)) };
    }

    async function cleanup(replacement: Replacement, response: Response): Promise<void> {
      if (!active || !response.ok) return;
      const result: unknown = await response.clone().json();
      if (!result || typeof result !== 'object' || ('error' in result && result.error)) return;
      if (!('file_name' in result) || typeof result.file_name !== 'string') return;
      const returnedAvatar = result.file_name.endsWith('.png') ? result.file_name : `${result.file_name}.png`;
      if (returnedAvatar !== replacement.avatar) return;

      const { avatar, worldbook, snapshot } = replacement;
      if (!getWorldbookNames().includes(worldbook) || isShared(avatar, worldbook)) return;
      // 其他扩展可能已自动写入新版世界书，检测到内容改变就保留。
      if (JSON.stringify(await getWorldbook(worldbook)) !== snapshot) {
        console.info(tag, '世界书已被更新，保留当前内容', worldbook);
        return;
      }
      if (!active) return;
      // 酒馆删除世界书时会保存当前角色表单。此时表单仍是旧卡，
      // 先清空下拉框（不触发 change），避免旧表单覆盖服务器刚导入的新卡。
      const selector = $(host.document).find<HTMLSelectElement>('#character_world');
      const cleared = selector.val() === worldbook;
      if (cleared) selector.val('');
      try {
        if (!(await deleteWorldbook(worldbook))) throw new Error(`无法删除旧主要世界书「${worldbook}」`);
      } catch (error) {
        if (cleared && selector.val() === '') selector.val(worldbook);
        throw error;
      }
      console.info(tag, '已删除旧主要世界书', { avatar, worldbook });
      toastr.success(`已删除旧主要世界书「${worldbook}」，可导入新卡内嵌的世界书。`);
    }

    const wrappedFetch: typeof fetch = async function (input, init) {
      if (!active) return originalFetch.call(host, input, init);
      let replacement: Replacement | null = null;
      try {
        replacement = await capture(input, init);
      } catch (error) {
        console.warn(tag, '无法读取旧世界书，本次更新保留世界书', error);
      }
      // 网络错误继续交给酒馆处理；删除只发生在导入成功之后。
      const response = await originalFetch.call(host, input, init);
      if (replacement) {
        try {
          await cleanup(replacement, response);
        } catch (error) {
          console.error(tag, '自动清理失败', error);
          toastr.warning('角色卡更新请求已返回，但旧世界书自动清理失败，请检查世界书。');
        }
      }
      return response;
    };

    const registration = {
      dispose() {
        active = false;
        // 保留其他扩展在本脚本之后安装的 fetch 包装。
        if (host.fetch === wrappedFetch) host.fetch = originalFetch;
        if (host.__thOldPrimaryWorldbookCleanup === registration) delete host.__thOldPrimaryWorldbookCleanup;
      },
    };
    host.fetch = wrappedFetch;
    host.__thOldPrimaryWorldbookCleanup = registration;
    $(window).on('pagehide', registration.dispose);
    console.info(tag, '已启用，监听文件替换和网址更新');
  })();
});
