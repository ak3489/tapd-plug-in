#!/usr/bin/env node
import readline from 'node:readline';

import { fetchTapdEntity } from './tapd.js';

const SERVER_INFO = { name: 'tapd-story-mcp', version: '1.0.0' };
const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const MAX_TEXT_CHARS = 60_000;

const TOOLS = [
  {
    name: 'tapd_fetch_story',
    description:
      '抓取 TAPD 需求/缺陷/任务：输入一条 TAPD 链接（如 https://www.tapd.cn/tapd_fe/43741634/story/detail/1143741634001004244），返回标题、字段、描述（Markdown）、评论，并把描述与评论中的所有图片下载到本地。仅拿到链接时应当优先调用本工具，不要猜测需求内容。返回文本末尾会给出本地 Markdown 与图片目录的绝对路径。',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'TAPD 需求/缺陷/任务的完整链接，或仅 19 位工作项 ID（此时需同时传 workspace_id）',
        },
        workspace_id: {
          type: 'string',
          description: 'TAPD 项目 ID，可选；链接里已包含时无需传',
        },
        download_images: {
          type: 'boolean',
          description: '是否下载图片到本地，默认 true',
          default: true,
        },
        include_comments: {
          type: 'boolean',
          description: '是否抓取评论，默认 true',
          default: true,
        },
      },
      required: ['url'],
    },
  },
];

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function truncate(text) {
  if (text.length <= MAX_TEXT_CHARS) return text;
  return `${text.slice(0, MAX_TEXT_CHARS)}\n\n…（内容过长已截断，完整内容请阅读本地 Markdown 文件）`;
}

async function handleToolCall(id, params) {
  const name = params?.name;
  if (name !== 'tapd_fetch_story') {
    replyError(id, -32602, `未知工具：${name}`);
    return;
  }

  const args = params?.arguments || {};
  if (!args.url) {
    reply(id, { content: [{ type: 'text', text: '缺少参数 url：请传入 TAPD 链接。' }], isError: true });
    return;
  }

  try {
    const result = await fetchTapdEntity(String(args.url), {
      workspaceId: args.workspace_id,
      downloadImages: args.download_images !== false,
      includeComments: args.include_comments !== false,
    });

    const header =
      `已抓取《${result.title}》（${result.type} ${result.id}）。\n` +
      `图片：${result.imageCount} 张，已下载到 ${result.imagesDir.replace(/\\/g, '/')}，正文中以 images/ 相对路径引用；需要看图时直接读取该目录下的图片文件。\n\n`;

    reply(id, {
      content: [{ type: 'text', text: header + truncate(result.markdown) }],
      isError: false,
    });
  } catch (error) {
    reply(id, {
      content: [{ type: 'text', text: `抓取 TAPD 失败：${error.message}` }],
      isError: true,
    });
  }
}

async function handleMessage(message) {
  if (!message || typeof message !== 'object') return;
  const { id, method, params } = message;

  if (method === undefined) {
    // 客户端对服务端请求的响应，当前没有出站请求，忽略。
    return;
  }

  if (id === undefined) {
    // 通知类消息，不需要响应。
    return;
  }

  switch (method) {
    case 'initialize': {
      const requested = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : '2024-11-05';
      reply(id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          '当用户提供 TAPD 需求/缺陷/任务链接时，先调用 tapd_fetch_story 获取完整 Markdown 与本地图片，再开始分析或实现。不要凭链接猜测内容。',
      });
      return;
    }
    case 'ping':
      reply(id, {});
      return;
    case 'tools/list':
      reply(id, { tools: TOOLS });
      return;
    case 'tools/call':
      await handleToolCall(id, params);
      return;
    case 'resources/list':
      reply(id, { resources: [] });
      return;
    case 'prompts/list':
      reply(id, { prompts: [] });
      return;
    default:
      replyError(id, -32601, `未实现的方法：${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

let queue = Promise.resolve();
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    process.stderr.write(`[tapd-mcp] 无法解析 JSON-RPC 消息：${trimmed.slice(0, 200)}\n`);
    return;
  }
  queue = queue
    .then(() => handleMessage(message))
    .catch((error) => {
      process.stderr.write(`[tapd-mcp] 处理消息出错：${error?.stack || error}\n`);
      if (message?.id !== undefined) replyError(message.id, -32603, `内部错误：${error?.message || error}`);
    });
});

rl.on('close', () => {
  queue.finally(() => process.exit(0));
});

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
