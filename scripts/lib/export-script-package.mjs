import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 通用酒馆脚本发包工具：
 * 1. 生成本地开发实时监听版 JSON
 * 2. 读取 webpack 打包产物，校验版本标记并注入 @<versionTag> 版本头，生成单文件一键导入版 JSON
 * 3. 计算包体字节数与 SHA-256，增量更新 update.json（自动保留手动维护的 minSafe / notice / announcementPath）
 */
export function exportScriptPackage(options) {
  const {
    logPrefix = '[脚本打包]',
    distJsPath,
    outputDir,
    version,
    versionTag = 'script-version',
    versionMarker = '',
    scriptId,
    devScriptId,
    scriptName,
    devScriptName,
    devImportUrl,
    infoText,
    button = { enabled: false, buttons: [] },
    exportWith = { data: false, button: true },
    devFileName,
    packageFileName,
    packageRepoPath,
    releasePageUrl,
    releaseNotes = [],
    manifestFileName = 'update.json',
  } = options;

  fs.mkdirSync(outputDir, { recursive: true });

  // 1. 生成本地开发实时监听版酒馆脚本 JSON
  let devScriptPath = null;
  if (devFileName && devScriptId && devImportUrl) {
    const devScriptJson = {
      type: 'script',
      enabled: true,
      name: devScriptName,
      id: devScriptId,
      content: `import '${devImportUrl}';`,
      info: infoText,
      button,
      data: {},
      export_with: exportWith,
    };
    devScriptPath = path.join(outputDir, devFileName);
    fs.writeFileSync(devScriptPath, JSON.stringify(devScriptJson, null, 2) + '\n', 'utf8');
    console.info(`${logPrefix} 已生成开发监听脚本: ${devScriptPath}`);
  }

  // 2. 读取 webpack 打包后的产物生成单文件一键导入版酒馆脚本 JSON
  if (!fs.existsSync(distJsPath)) {
    throw new Error(`${logPrefix} 未找到编译产物 ${distJsPath}，请先执行 pnpm build`);
  }

  const bundledJs = fs.readFileSync(distJsPath, 'utf8');
  if (versionMarker && !bundledJs.includes(versionMarker)) {
    throw new Error(`${logPrefix} 编译产物中未找到版本标记 ${versionMarker}，已中止导出`);
  }

  const versionedContent = `// @${versionTag} ${version}\n${bundledJs}`;
  const standaloneScriptJson = {
    type: 'script',
    enabled: true,
    name: scriptName,
    id: scriptId,
    content: versionedContent,
    info: infoText,
    button,
    data: {},
    export_with: exportWith,
  };
  const standaloneScriptPath = path.join(outputDir, packageFileName);
  const standaloneSerialized = JSON.stringify(standaloneScriptJson, null, 2) + '\n';
  fs.writeFileSync(standaloneScriptPath, standaloneSerialized, 'utf8');

  const packageBytes = Buffer.from(standaloneSerialized, 'utf8');
  const packageSha256 = crypto.createHash('sha256').update(packageBytes).digest('hex');
  console.info(
    `${logPrefix} 已生成单文件一键导入脚本: ${standaloneScriptPath} (${packageBytes.length} 字节, sha256=${packageSha256.slice(0, 12)}...)`,
  );

  // 3. 生成/增量更新自动更新清单 update.json
  const updateManifestPath = path.join(outputDir, manifestFileName);
  let existingManifest = {};
  if (fs.existsSync(updateManifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(updateManifestPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        existingManifest = parsed;
      }
    } catch {
      existingManifest = {};
    }
  }

  const updateManifest = {
    latest: version,
    minSafe: typeof existingManifest.minSafe === 'string' ? existingManifest.minSafe : '',
    url: releasePageUrl,
    notes: [...releaseNotes],
    notice: typeof existingManifest.notice === 'string' ? existingManifest.notice : '',
    announcementPath: typeof existingManifest.announcementPath === 'string' ? existingManifest.announcementPath : '',
    package: {
      path: packageRepoPath,
      size: packageBytes.length,
      sha256: packageSha256,
    },
  };

  fs.writeFileSync(updateManifestPath, JSON.stringify(updateManifest, null, 2) + '\n', 'utf8');
  console.info(`${logPrefix} 已生成自动更新清单: ${updateManifestPath} (latest=v${updateManifest.latest})`);

  return {
    devScriptPath,
    standaloneScriptPath,
    updateManifestPath,
    packageBytesLength: packageBytes.length,
    packageSha256,
    updateManifest,
  };
}
