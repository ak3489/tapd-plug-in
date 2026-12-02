#!/usr/bin/env node
import { fetchTapdEntity } from './tapd.js';

const USAGE = `用法：tapd-fetch <TAPD链接> [选项]

选项：
  --out <目录>        输出根目录，默认 ~/.tapd-fetcher
  --no-images         不下载图片
  --no-comments       不抓取评论
  --json              输出结果元信息 JSON（不打印 Markdown 正文）

环境变量：
  TAPD_ACCESS_TOKEN   TAPD 个人访问令牌（推荐）
  TAPD_API_USER       TAPD API 账号（与 TAPD_API_PASSWORD 搭配）
  TAPD_API_PASSWORD   TAPD API 密钥
  TAPD_OUTPUT_DIR     输出根目录（可被 --out 覆盖）
  TAPD_API_BASE_URL   API 地址，默认 https://api.tapd.cn
`;

function parseArgs(argv) {
  const options = { url: '', outputDir: '', downloadImages: true, includeComments: true, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--out') {
      options.outputDir = argv[++i] || '';
    } else if (arg === '--no-images') {
      options.downloadImages = false;
    } else if (arg === '--no-comments') {
      options.includeComments = false;
    } else if (arg === '--json') {
      options.json = true;
    } else if (!arg.startsWith('-') && !options.url) {
      options.url = arg;
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (options.help || !options.url) {
  process.stdout.write(USAGE);
  process.exit(options.help ? 0 : 2);
}

try {
  const result = await fetchTapdEntity(options.url, {
    outputDir: options.outputDir || undefined,
    downloadImages: options.downloadImages,
    includeComments: options.includeComments,
  });

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          id: result.id,
          workspaceId: result.workspaceId,
          type: result.type,
          title: result.title,
          webUrl: result.webUrl,
          markdownPath: result.markdownPath,
          imagesDir: result.imagesDir,
          imageCount: result.imageCount,
          commentCount: result.commentCount,
          attachmentCount: result.attachmentCount,
          warnings: result.warnings,
        },
        null,
        2
      )}\n`
    );
  } else {
    process.stdout.write(result.markdown);
    process.stderr.write(`\n已保存：${result.markdownPath.replace(/\\/g, '/')}\n`);
    process.stderr.write(`图片目录：${result.imagesDir.replace(/\\/g, '/')}（${result.imageCount} 张）\n`);
  }
} catch (error) {
  process.stderr.write(`抓取失败：${error.message}\n`);
  process.exit(1);
}
