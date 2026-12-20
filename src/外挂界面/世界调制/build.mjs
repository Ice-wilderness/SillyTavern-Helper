import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import webpack from 'webpack';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import HtmlInlineScriptWebpackPlugin from 'html-inline-script-webpack-plugin';
import { RULE_PATTERN, RECEIPT_PATTERN } from './parse.ts';

const source = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(source, '../../..');
const project = path.resolve(root, 'releases/世界调制');
const output = path.join(project, '正则');
const previewOutput = path.join(project, '预览');
await fs.mkdir(output, { recursive: true });
await fs.mkdir(previewOutput, { recursive: true });
const targets = [
  { dir: '状态栏', name: '世界法则状态栏美化', id: 'fc37b33c-2de1-4e6e-a709-bda2a60c4628', pattern: RULE_PATTERN },
  { dir: '播报', name: '世界调制操作美化', id: '218c223c-bb55-464f-ae3c-d2a7ad4820cb', pattern: RECEIPT_PATTERN },
];

for (const target of targets) {
  const dist = path.resolve(root, 'dist/世界调制', target.dir);
  const compiler = webpack({
    mode: 'production',
    context: root,
    entry: path.join(source, target.dir, 'index.ts'),
    output: { path: dist, filename: 'index.js' },
    resolve: { extensions: ['.ts', '.js'] },
    module: { rules: [{ test: /\.ts$/, loader: 'ts-loader', options: { transpileOnly: true } }] },
    plugins: [
      new HtmlWebpackPlugin({ template: path.join(source, target.dir, 'index.html'), scriptLoading: 'blocking' }),
      new HtmlInlineScriptWebpackPlugin(),
    ],
    performance: { hints: false },
  });
  await new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      compiler.close(closeError => {
        if (error || closeError) reject(error || closeError);
        else if (stats.hasErrors()) reject(Error(stats.toString({ all: false, errors: true })));
        else resolve();
      });
    });
  });
  const html = await fs.readFile(path.join(dist, 'index.html'), 'utf8');
  const regex = {
    id: target.id, scriptName: target.name, findRegex: target.pattern.toString(),
    replaceString: '\n```html\n' + html + '\n```\n', trimStrings: [], placement: [2],
    disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: true,
    substituteRegex: 0, minDepth: null, maxDepth: null,
  };
  await fs.writeFile(path.join(output, `regex-${target.name}.json`), JSON.stringify(regex, null, 2) + '\n');
  console.info(`已生成 ${target.name}（${Buffer.byteLength(html)} 字节）`);
}

// 预览使用产物原样运行；测试适配器只在预览里提供所属楼层API与jQuery。
const templates = await Promise.all(targets.map(target => fs.readFile(path.resolve(root, 'dist/世界调制', target.dir, 'index.html'), 'utf8')));
const jquery = await fs.readFile(path.resolve(root, 'node_modules/jquery/dist/jquery.min.js'), 'utf8');
const shell = await fs.readFile(path.join(source, 'preview.html'), 'utf8');
const safeJson = value => JSON.stringify(value).replace(/</g, '\\u003c');
const preview = shell.replace('/* PREVIEW_ASSETS */', () => `const templates=${safeJson(templates)}; const jquery=${safeJson(jquery)};`);
await fs.writeFile(path.join(previewOutput, '世界调制-交互预览.html'), preview);
