import { KeyboardEvent, RefObject, useState } from 'react';

interface Props {
  initialText?: string;
  textareaRef: RefObject<HTMLTextAreaElement>;
  onSubmit: (text: string) => void;
  disabled?: boolean;
}

export function Composer({ initialText, textareaRef, onSubmit, disabled }: Props) {
  const [text, setText] = useState(initialText ?? '');

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSubmit(trimmed);
    setText('');
    textareaRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-gh-border-muted dark:bg-gh-surface">
      <textarea
        ref={textareaRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Paste or type text to correct…"
        rows={4}
        className="w-full resize-y bg-transparent px-4 py-3 text-sm focus:outline-none"
      />
      <div className="flex items-center justify-between border-t border-neutral-200 px-3 py-2 dark:border-gh-border-muted">
        <span className="text-[11px] text-neutral-400">⌘/Ctrl + Enter to submit</span>
        <button
          onClick={submit}
          disabled={disabled || !text.trim()}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
        >
          Correct
        </button>
      </div>
    </div>
  );
}
