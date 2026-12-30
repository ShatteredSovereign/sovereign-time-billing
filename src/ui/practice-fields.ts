/**
 * Shared HTML field helpers for the practice setup forms.
 */
import { escapeHtml } from './brand.ts';

/** Optional HTML attributes for a practice input. */
export interface PracticeInputAttrs {
  readonly value?: string;
  readonly extra?: string;
}

/** Render a labeled text, date, or dollar input. */
export function practiceInput(id: string, name: string, label: string, attrs: PracticeInputAttrs = {}): string {
  const value = attrs.value ?? '';
  const extra = attrs.extra ?? '';
  return `<label for="${escapeHtml(id)}">${escapeHtml(label)}<br><input id="${escapeHtml(id)}" name="${escapeHtml(name)}" value="${escapeHtml(value)}" ${extra}></label>`;
}

/** Render a labeled select from option HTML. */
export function practiceSelect(id: string, name: string, label: string, options: string): string {
  return `<label for="${escapeHtml(id)}">${escapeHtml(label)}<br><select id="${escapeHtml(id)}" name="${escapeHtml(name)}">${options}</select></label>`;
}

/** Render a submit button for one practice form. */
export function practiceSubmit(label: string): string {
  return `<div class="actions"><button type="submit" class="btn-accent">${escapeHtml(label)}</button></div>`;
}

/** Build `<option>` tags from id/label pairs, with an optional empty prompt. */
export function practiceOptions(rows: readonly { readonly id: string; readonly label: string }[], emptyLabel: string): string {
  const empty = `<option value="">${escapeHtml(emptyLabel)}</option>`;
  return empty + rows.map((row) => `<option value="${escapeHtml(row.id)}">${escapeHtml(row.label)}</option>`).join('');
}

/** Open a CSRF-protected practice form. */
export function practiceFormOpen(id: string, action: string): string {
  return `<form class="practice-form" id="${escapeHtml(id)}" data-practice-action="${escapeHtml(action)}">`;
}
