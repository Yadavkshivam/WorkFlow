'use client';

import { Fragment, type ReactElement } from 'react';
import Image from 'next/image';

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);

  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={index} className="font-semibold text-zinc-100">
          {part.slice(2, -2)}
        </strong>
      );
    }

    return <Fragment key={index}>{part}</Fragment>;
  });
}

export function FormattedOutput({ value, emptyText = 'Workflow output will appear here...' }: {
  value?: unknown;
  emptyText?: string;
}) {
  if (value === undefined || value === null || value === '') {
    return <p className="text-zinc-500">{emptyText}</p>;
  }

  if (typeof value === 'string' && value.startsWith('data:image/')) {
    return <Image unoptimized src={value} alt="Workflow output" width={640} height={360} className="w-full object-contain rounded" />;
  }

  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const lines = text.split(/\r?\n/);
  const blocks: ReactElement[] = [];
  let listItems: string[] = [];

  const flushList = () => {
    if (listItems.length === 0) return;

    blocks.push(
      <ul key={`list-${blocks.length}`} className="list-disc space-y-1 pl-4">
        {listItems.map((item, index) => (
          <li key={index}>{renderInlineMarkdown(item)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      flushList();
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushList();
      blocks.push(
        <div key={`heading-${blocks.length}`} className="font-semibold text-zinc-100">
          {renderInlineMarkdown(heading[2])}
        </div>
      );
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      listItems.push(bullet[1]);
      continue;
    }

    const numbered = line.match(/^\d+\.\s+(.+)$/);
    if (numbered) {
      listItems.push(numbered[1]);
      continue;
    }

    flushList();
    blocks.push(
      <p key={`paragraph-${blocks.length}`} className="leading-relaxed">
        {renderInlineMarkdown(line)}
      </p>
    );
  }

  flushList();

  return (
    <div className="space-y-2 whitespace-pre-wrap break-words">
      {blocks}
    </div>
  );
}
