/**
 * 公開アドレス（linker-clipper.giga-school.com）の一番上を開いた人を、案内のページへ送ること。
 *
 * index.html は GAS の型紙なので、GitHub Pages からそのまま開くと、白い画面のまま何も出ない。
 * ポータルの「開く」は、その白い画面につながっていた。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const at = (name) => new URL('../' + name, import.meta.url);
const page = readFileSync(at('index.html'), 'utf8');

test('公開アドレスを開いた人は、案内のページへ送られる', () => {
  assert.match(page, /location\.replace\('about\.html'\)/);
  assert.ok(existsSync(at('about.html')), '送り先のページが無い');
});

test('GAS の上では、送る 1 行が出力されない（出ると、だれもリンク集を開けなくなる）', () => {
  const onGas = page.replace(/<\? if \(false\) \{ \?>[\s\S]*?<\? \} \?>/g, '');
  assert.doesNotMatch(onGas, /location\.replace/);
  assert.doesNotMatch(onGas.replace(/<\?!?=[\s\S]*?\?>/g, ''), /<\?|\?>/, '差し込みのほかに、型紙の命令が残っている');
});
