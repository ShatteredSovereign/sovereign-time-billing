import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderStylesheet } from '../src/ui/styles.ts';
import vm from 'node:vm';
import { renderClientScript } from '../src/ui/client-script.ts';


function rule(css: string, selector: string): string {
  const start = css.includes(selector + '{') ? css.indexOf(selector + '{') : css.indexOf(selector.trim() + ' {');
  assert.notEqual(start, -1, 'Missing CSS rule: ' + selector);
  const end = css.indexOf('}', start);
  return css.slice(start + selector.length + 1, end);
}


describe('module header layout', () => {
  it('keeps the module header in normal flow so scrolling cannot put it over content', () => {
    const css = renderStylesheet();
    const top = rule(css, "header.topbar");
    assert.ok(/position:\s*relative/.test(top));
    assert.ok(!top.includes('sticky'));
  });

  it('hides the tutorial checklist when a step has no checklist item', () => {
    assert.equal(rule(renderStylesheet(), '.tour-check[hidden]'), 'display:none;');
  });

  it('serves a syntactically valid client script', () => {
    assert.doesNotThrow(() => new vm.Script(renderClientScript('layout-test')));
  });

});
