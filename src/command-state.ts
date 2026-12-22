import type { ShortcutScope } from './shortcuts.js';

export interface Command {
  run: () => void;
  enabled?: () => boolean;
  pressed?: () => boolean;
}

// Re-evaluate on execution. Render-time states must not leak into the next command.
export function commandEnabled(command?: Command) {
  return !!command && (command.enabled?.() ?? true);
}

export function commandReason(entry: Command & {id: string; scopes?: ShortcutScope[]}, scope: ShortcutScope) {
  if (entry.scopes && !entry.scopes.includes(scope) && !(scope === 'beam' && entry.scopes.includes('edit')))
    return '需处于适用的编辑模式';
  if (commandEnabled(entry)) return '';
  if (entry.id === 'paste' || entry.id === 'paste-rhythm') return '先复制内容，再选择粘贴位置';
  if (entry.id === 'copy-rhythm') return '请选择单声部的连续音符或休止';
  if (entry.id === 'paste-special') return '先复制内容，再选定粘贴位置';
  if (entry.id === 'swap-clipboard') return '需要一个已复制的连续音符选段和一个目标选区';
  if (entry.id === 'undo' || entry.id === 'redo') return entry.id === 'undo' ? '没有可撤销的操作' : '没有可重做的操作';
  return '当前选区或状态不适用';
}

// Delete and Backspace have pitch-only handlers. Explicit Alt edits and
// batch selections are routed separately from ordinary duration commands.
export function blockedInPitchEntry(id: string) {
  return /^(?:tuplet[:-]|duration-|dots-)/.test(id) ||
    ['tie-key', 'slur-key', 'line-legato', 'line-bow', 'line-phrase',
      'slur-close', 'chord-mode', 'rhythm-note'].includes(id);
}

// The same action may occur in a menu, a palette and favorites simultaneously.
export function commandStates(commands: Record<string, Command>) {
  const states = new Map<string, { disabled: boolean; pressed?: boolean }>();
  return (name: string) => {
    let state = states.get(name);
    if (!state) {
      const command = commands[name];
      state = { disabled: !commandEnabled(command), pressed: command?.pressed?.() };
      states.set(name, state);
    }
    return state;
  };
}
