/**
 * AI が教科と学年を選べなかったとき、だまって「その他・全学年」にしないことのテスト。
 *
 * 2026-06-01 に、使っていたモデル（gemini-2.0-flash）の提供が終わった。失敗は
 * console.log に書かれるだけで、画面には「取得完了！」と出ていたので、分類が
 * 半年ずっと止まっていたことに、だれも気づけなかった。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

const PAGE = '<title>わり算の ひっ算</title><meta name="description" content="わり算を れんしゅうする サイト">';
const answerOf = (text) => ({ code: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }) });
const BAD_KEY = { code: 400, body: JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }) };

/** Code.gs と Gemini.gs を、Google の代役といっしょに動かす。gemini(何回目) が AI の返事を決める。 */
function startServer({ gemini, key = 'dummy' }) {
  const props = { GEMINI_API_KEY: key, CLIPPER_SHARED_SECRET: 'aikotoba' };
  const asked = [];
  const rows = [['id', 'title', 'url', 'imageUrl', 'subject', 'grade', 'cbStudent', 'cbTeacher', 'pcStaff', 'memo', 'isDuplicate', 'author', 'updatedAt']];
  const sheet = {
    getDataRange: () => ({ getValues: () => rows.map((r) => [...r]), getDisplayValues: () => rows.map((r) => r.map(String)) }),
    appendRow: (row) => { rows.push([...row]); },
  };
  const response = ({ code, body }) => ({ getResponseCode: () => code, getContentText: () => body, getHeaders: () => ({}), getAllHeaders: () => ({}) });
  const server = vm.createContext({
    console: { log() {}, error() {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => sheet }), flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
    UrlFetchApp: {
      fetch(url, options) {
        if (!url.startsWith('https://generativelanguage.googleapis.com/')) return response({ code: 200, body: PAGE });
        asked.push(JSON.parse(options.payload));
        return response(gemini(asked.length));
      },
    },
    Utilities: { getUuid: () => `id-${rows.length}`, sleep() {} },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
  });
  vm.runInContext(read('Gemini.gs'), server, { filename: 'Gemini.gs' });
  vm.runInContext(read('Code.gs'), server, { filename: 'Code.gs' });
  const send = (urls) => JSON.parse(server.doPost({ postData: { contents: JSON.stringify({ secret: 'aikotoba', urls }) } }).text);
  return { server, asked, rows, send };
}

test('AI が分類できたときは、そのまま入り、知らせは出ない', () => {
  const { server, asked, rows, send } = startServer({ gemini: () => answerOf('{"subject":"算数","grade":"中学年","memo":"わり算の れんしゅう"}') });
  const [site] = server.fetchUrlInfo(['https://example.com/a']);
  assert.deepEqual([site.subject, site.grade, site.memo, site.aiNote], ['算数', '中学年', 'わり算の れんしゅう', '']);
  assert.equal(send(['https://example.com/b']).message, '1件のサイトを登録しました！');
  assert.deepEqual(rows[1].slice(1, 6), ['わり算の ひっ算', 'https://example.com/b', 'https://www.google.com/s2/favicons?domain=https://example.com&sz=256', '算数', '中学年']);
  assert.ok(!('temperature' in asked[0].generationConfig), 'これから出る版でエラーになる項目を、渡していない');
});

test('AI が分類できなかったときは、わけを添えて返す（印の AI_ERROR: は見せない）', () => {
  for (const gemini of [() => BAD_KEY, () => answerOf('{"subject":"算'), () => answerOf('')]) {
    const { server } = startServer({ gemini });
    const [site] = server.fetchUrlInfo(['https://example.com/a']);
    assert.deepEqual([site.subject, site.grade, site.memo], ['その他', '全学年', 'わり算を れんしゅうする サイト'], '登録そのものは、これまでどおりできる');
    assert.ok(site.aiNote.length > 5, 'わけが入っている');
    assert.ok(!/^[A-Z_]+:/.test(site.aiNote), site.aiNote);
  }
});

test('拡張から送ったときは、できなかった件数と、直す場所を返す', () => {
  const { rows, send } = startServer({ gemini: (n) => (n === 1 ? answerOf('{"subject":"国語","grade":"低学年","memo":"ひらがな"}') : BAD_KEY) });
  const result = send(['https://example.com/a', 'https://example.com/b', 'https://example.com/c']);
  assert.equal(result.status, 'success');
  assert.match(result.message, /^3件のサイトを登録しました！ただし2件は、AIが教科と学年を選べず「その他・全学年」です。リンク集の画面で直してください。（.+）$/);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.length === 13), '知らせは、シートには書かない');
});

test('AI を使わない設定（キーなし）では、聞きに行かず、知らせも出さない', () => {
  const { server, asked } = startServer({ gemini: () => BAD_KEY, key: null });
  const [site] = server.fetchUrlInfo(['https://example.com/a']);
  assert.deepEqual([site.subject, site.grade, site.aiNote, asked.length], ['その他', '全学年', '', 0]);
});

test('README の手順に、画面が読みこむ HTML が全部のっている', () => {
  // index だけを貼る手順のまま画面を 6 つのファイルに分けたことがあり、
  // そのあいだ、手順どおりに入れると画面が開かなかった
  const needed = ['index', ...[...read('index.html').matchAll(/include_\('(\w+)'\)/g)].map((m) => m[1])];
  const listed = [...read('README.md').matchAll(/^ *\| `(\w+)` \|/gm)].map((m) => m[1]);
  assert.deepEqual(listed.sort(), [...new Set(needed)].sort());
});
