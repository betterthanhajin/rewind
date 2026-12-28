import { localDay } from './download.ts';
import { conversationPath, conversationUrl } from './conversations.ts';
import type { Pin } from './pins.ts';

export type MarkdownOptions = { notes: boolean; links: boolean };

// Treat questions and notes as plain text, even if they contain Markdown or HTML.
function literal(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\\x60*_[\]~|]/g, '\\$&')
    .replace(/^(\s*)([#=+-])/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])/, '$1\\$2');
}

function inline(text: string) {
  return literal(text.replace(/\s+/g, ' ').trim());
}

function quote(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines.map((line, i) => {
    if (!line.trim()) return '>';
    const breakLine = lines[i + 1]?.trim() ? '  ' : '';
    return '> ' + literal(line) + breakLine;
  }).join('\n');
}

export function exportMarkdown(pins: readonly Pin[], options: MarkdownOptions, now = new Date()) {
  const day = localDay(now);
  const blocks = ['# Rewind', day + ' · 고정한 질문 ' + pins.length + '개'];
  for (const [index, pin] of pins.entries()) {
    blocks.push('## ' + (pin.alias ? inline(pin.alias) : '질문 ' + (index + 1)));
    const labels: string[] = [];
    if (pin.folder) labels.push('- **폴더** ' + inline(pin.folder));
    if (pin.tags.length) labels.push('- **태그** ' + pin.tags.map(tag => '#' + inline(tag)).join(' · '));
    if (options.links && conversationPath(pin.url) === pin.id) {
      const url = conversationUrl(pin.url, pin.id);
      labels.push('- **대화** [' + inline(pin.title || '원래 대화 열기') + '](<' + url + '>)');
    }
    if (labels.length) blocks.push(labels.join('\n'));
    blocks.push('**질문**', quote(pin.item.text));
    if (options.notes && pin.note) blocks.push('**메모**', quote(pin.note));
  }
  return { filename: 'Rewind-' + day + '.md', content: blocks.join('\n\n') + '\n' };
}
