import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const directory = path.dirname(fileURLToPath(import.meta.url));
const name = path.basename(directory);
const output = path.resolve(directory, '../../../dist', name);
const result = ts.transpileModule(fs.readFileSync(path.join(directory, 'index.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  reportDiagnostics: true,
});
if (result.diagnostics?.length)
  throw new Error(
    ts.formatDiagnosticsWithColorAndContext(result.diagnostics, {
      getCanonicalFileName: file => file,
      getCurrentDirectory: () => directory,
      getNewLine: () => '\n',
    }),
  );
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'index.js'), result.outputText);
const script = {
  type: 'script',
  enabled: false,
  name,
  id: 'a8c264fd-42c1-4f63-970e-abdaabf08bd4',
  content: result.outputText,
  info: '请导入酒馆助手的全局脚本并启用。文件替换和网址更新成功后，自动删除更新前绑定的主要世界书。共享世界书和已被其他扩展更新的世界书会保留。新卡世界书仍按酒馆正常流程导入。',
  button: { enabled: false, buttons: [] },
  data: {},
  export_with: { data: false, button: false },
};
fs.writeFileSync(path.join(output, `${name}.json`), JSON.stringify(script, null, 2) + '\n');
console.info(`已生成：${path.join(output, `${name}.json`)}`);
