import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, 'dist', '骰子系统');
const candidates = ['stable.js', 'index.js']
  .map(name => path.join(outputDir, name))
  .filter(file => fs.existsSync(file))
  .sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs);
if (!candidates.length) throw new Error('未找到骰子系统构建产物，请先构建脚本。');

const source = candidates[0];
const script = {
  type: 'script',
  enabled: false,
  name: '骰子系统·本地修复版',
  id: '8b2f5500-1e58-49b7-a7b0-cbcc1b0c768a',
  content: fs.readFileSync(source, 'utf8'),
  info:
    '完整代码内嵌，无需访问私有 GitHub 仓库。需要启用神·数据库脚本；请先关闭旧骰子脚本，再启用本脚本。\n\n' +
    '来源：https://github.com/jerryzmtz/my-tavern-scripts，含本地修复与自动成长功能。\n\n' +
    fs.readFileSync(path.join(root, 'src', '脚本', '骰子系统', 'LICENSE'), 'utf8'),
  button: { enabled: false, buttons: [] },
  data: {},
  export_with: { data: false, button: false },
};
const output = path.join(outputDir, '骰子系统-本地导入.json');
fs.writeFileSync(output, JSON.stringify(script, null, 2) + '\n', 'utf8');
const exported = JSON.parse(fs.readFileSync(output, 'utf8'));
if (exported.content !== script.content) throw new Error('导入文件中的代码与构建产物不一致');
console.info(`已导出：${output}\n代码来源：${source}\n导入后请手动启用。`);
