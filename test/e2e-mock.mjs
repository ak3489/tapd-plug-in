import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { fetchTapdEntity, parseTapdUrl } from '../src/tapd.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const seenAuth = [];
let port = 0;

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  seenAuth.push({ path: url.pathname, auth: req.headers.authorization || '' });

  if (url.pathname.startsWith('/img/')) {
    res.writeHead(200, { 'content-type': 'image/png' });
    res.end(PNG);
    return;
  }

  let body;
  if (url.pathname === '/stories') {
    body = {
      status: 1,
      data: [
        {
          Story: {
            id: '1199999999001000001',
            name: '订单状态不刷新',
            status: 'open',
            v_status: '实现中',
            owner: '张三',
            creator: '李四',
            developer: '王五',
            created: '2026-12-01 10:00:00',
            modified: '2026-12-02 11:00:00',
            parent_id: '0',
            description:
              '<h2>问题</h2><p>订单页<strong>不刷新</strong>，见附图：</p>' +
              '<p><img src="https://www.tapd.cn/tfl/captures/2026-12/a.png"></p>' +
              '<p><img src="/tfl/captures/2026-12/b.png"></p>' +
              '<p><img src="https://www.tapd.cn/tfl/captures/2026-12/a.png"></p>' +
              '<ul><li>刷新后仍为旧数据</li></ul>',
          },
        },
      ],
      info: 'success',
    };
  } else if (url.pathname === '/comments') {
    body = {
      status: 1,
      data: [
        {
          Comment: {
            id: '1',
            author: '测试',
            created: '2026-12-02 09:00:00',
            description: '<p>复现截图：</p><img src="/tfl/captures/2026-12/c.png">',
          },
        },
      ],
      info: 'success',
    };
  } else if (url.pathname === '/attachments') {
    body = {
      status: 1,
      data: [{ Attachment: { filename: '日志.txt', size: '1024', created: '2026-12-02' } }],
      info: 'success',
    };
  } else if (url.pathname === '/files/get_image') {
    const imagePath = url.searchParams.get('image_path');
    const name = imagePath.slice(imagePath.lastIndexOf('/') + 1);
    body = {
      status: 1,
      data: { Attachment: { filename: name, download_url: `http://127.0.0.1:${port}/img/${name}` } },
      info: 'success',
    };
  } else {
    res.writeHead(404);
    res.end();
    return;
  }

  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
port = server.address().port;

const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'tapd-e2e-'));

try {
  const parsed = parseTapdUrl('https://www.tapd.cn/tapd_fe/12345678/story/detail/1199999999001000001');
  assert.deepEqual(parsed, { workspaceId: '12345678', entityId: '1199999999001000001', type: 'story' });
  assert.equal(parseTapdUrl('https://www.tapd.cn/12345678/bugtrace/bugs/view/1199999999001000002').type, 'bug');

  const result = await fetchTapdEntity('https://www.tapd.cn/tapd_fe/12345678/story/detail/1199999999001000001', {
    config: { apiBase: `http://127.0.0.1:${port}`, token: 'test-token' },
    outputDir: tmpRoot,
  });

  assert.equal(result.title, '订单状态不刷新');
  assert.equal(result.imageCount, 3, '三张不同图片应全部下载');
  assert.equal(result.commentCount, 1);
  assert.equal(result.attachmentCount, 1);
  assert.deepEqual(result.warnings, []);

  assert.match(result.markdown, /# 订单状态不刷新/);
  assert.match(result.markdown, /状态：实现中/);
  assert.match(result.markdown, /\*\*不刷新\*\*/);
  assert.match(result.markdown, /!\[图片\]\(images\/01\.png\)/);
  assert.match(result.markdown, /## 评论（1）/);
  assert.match(result.markdown, /日志\.txt/);

  const files = (await readdir(path.join(tmpRoot, '1199999999001000001', 'images'))).sort();
  assert.deepEqual(files, ['01.png', '02.png', '03.png']);
  const png = await readFile(path.join(tmpRoot, '1199999999001000001', 'images', '01.png'));
  assert.ok(png.equals(PNG));

  const saved = await readFile(path.join(tmpRoot, '1199999999001000001', 'story.md'), 'utf8');
  assert.equal(saved, result.markdown);

  const apiCalls = seenAuth.filter((call) => !call.path.startsWith('/img/'));
  assert.ok(apiCalls.length >= 4, '应调用需求、评论、附件、图片接口');
  assert.ok(apiCalls.every((call) => call.auth === 'Bearer test-token'), '所有 TAPD API 调用都应带 Bearer token');

  console.log('E2E mock 测试通过：图片 3 张、评论 1 条、附件 1 个');
} finally {
  server.close();
  await rm(tmpRoot, { recursive: true, force: true });
}
