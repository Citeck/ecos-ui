import cloneDeep from 'lodash/cloneDeep';

import Harness from '../../../test/harness';

import TextAreaComponent from './TextArea';
import comp1 from './fixtures/comp1';

/** A field that stores Markdown, the summary of a call for one, shows it formatted in view mode. Cause: COREDEV-897 */
describe('TextArea Markdown in view mode (COREDEV-897)', () => {
  const render = (value, extra = { viewAsMarkdown: true }) =>
    Harness.testCreate(TextAreaComponent, Object.assign(cloneDeep(comp1), extra), { readOnly: true, viewAsHtml: true }).then(component => {
      component.dataValue = value;

      const element = document.createElement('dd');
      component.setupValueElement(element);

      return element;
    });

  it('shows headings, lists and emphasis without their marks', async () => {
    const element = await render('## Темы\n1. План\n2. Сроки\n\n## Задачи\n- **Проверить** запись\n- Назначить дату');

    expect(Array.from(element.querySelectorAll('h2')).map(el => el.textContent)).toEqual(['Темы', 'Задачи']);
    expect(element.querySelectorAll('ol > li')).toHaveLength(2);
    expect(element.querySelectorAll('ul > li')).toHaveLength(2);
    expect(element.querySelector('strong').textContent).toBe('Проверить');
    expect(element.textContent).not.toMatch(/[#*]/);
  });

  it('keeps plain text and its line breaks', async () => {
    const element = await render('Обсудили план.\nСроки не названы.');

    expect(element.querySelectorAll('p')).toHaveLength(1);
    expect(element.querySelectorAll('br')).toHaveLength(1);
    expect(element.textContent).toContain('Обсудили план.');
  });

  it('shows tags of the text as they are written and does not run them', async () => {
    const text = 'The <name> field\n\n<img src=x onerror="alert(1)">\n\n<script>alert(2)</script>\n\nThe end';
    const element = await render(`${text}\n\n[link](javascript:alert(3))`);

    expect(element.querySelectorAll('img, script, name')).toHaveLength(0);
    expect(element.innerHTML).not.toContain('javascript:');
    text.split('\n\n').forEach(part => expect(element.textContent).toContain(part));
  });

  it('formats the text after a tag that is not closed', async () => {
    const element = await render('<script>\n## Решения\n- Срок перенесён\n\n<div>\n- Второй');

    expect(element.querySelector('h2').textContent).toBe('Решения');
    expect(element.querySelectorAll('ul > li')).toHaveLength(2);
    expect(element.querySelector('script, div')).toBeNull();
    expect(element.textContent).toContain('<script>');
  });

  it('shows the source of a text the parser fails on', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const text = `${'>'.repeat(20000)}x`;
    const element = await render(text);

    expect(element.textContent).toBe(text);
    expect(element.children).toHaveLength(0);
    warn.mockRestore();
  });

  it('shows the description of a picture and does not request it', async () => {
    const element = await render('Итог ![схема <b>](https://example.org/image.png) и [ссылка](https://example.org)');

    expect(element.querySelector('img, b')).toBeNull();
    expect(element.textContent.trim()).toBe('Итог схема <b> и ссылка');
    expect(element.querySelector('a').getAttribute('href')).toBe('https://example.org');
  });

  it.each([[''], [null], [undefined]])('shows an empty value (%p) like a field without the setting', async value => {
    const element = await render(value);
    const plain = await render(value, {});

    expect(element.textContent.trim()).toBe(plain.textContent.trim());
    expect(element.querySelector('ul, ol, h1, h2')).toBeNull();
  });

  it('leaves a field without the setting as it is', async () => {
    const element = await render('## Темы\n- План', {});

    expect(element.children).toHaveLength(0);
    expect(element.textContent).toBe('## Темы\n- План');
    expect(element.classList.contains('textarea-markdown-view')).toBe(false);
  });

  it('leaves the source of a code editor as it is', async () => {
    const element = await render('# a comment', { viewAsMarkdown: true, editor: 'monaco' });

    expect(element.children).toHaveLength(0);
    expect(element.textContent).toBe('# a comment');
  });

  it('leaves the markup of a field with the legacy editor as it is', async () => {
    const element = await render('<p># not a heading</p>', { viewAsMarkdown: true, wysiwyg: true });

    expect(element.querySelector('h1')).toBeNull();
    expect(element.querySelector('p').textContent).toBe('# not a heading');
  });
});
