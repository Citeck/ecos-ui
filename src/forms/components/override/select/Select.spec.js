import Formio from 'formiojs/Formio';
import i18next from 'i18next';
import cloneDeep from 'lodash/cloneDeep';

import Harness from '../../../test/harness';
import SelectComponent from './Select';
import { basicSectionTest } from '../../../test/builder/helpers';

import { comp1, comp2 } from './fixtures';

basicSectionTest(SelectComponent);

describe('Select Component', () => {
  it('Should build a Select component', done => {
    Harness.testCreate(SelectComponent, comp1).then(component => {
      Harness.testElements(component, 'select', 1);
      done();
    });
  });

  it('Should preserve the tabindex', done => {
    Harness.testCreate(SelectComponent, comp2).then(component => {
      const element = component.element.getElementsByClassName('choices__list choices__list--single')[0];
      Harness.testElementAttribute(element, 'tabindex', '10');
      done();
    });
  });

  it('Should default to 0 when tabindex is not specified', done => {
    Harness.testCreate(SelectComponent, comp1).then(component => {
      const element = component.element.getElementsByClassName('choices__list choices__list--single')[0];
      Harness.testElementAttribute(element, 'tabindex', '0');
      done();
    });
  });

  it('Should allow to override threshold option of fuzzy search', () => {
    try {
      const c1 = Object.assign(cloneDeep(comp1), { searchThreshold: 0.2 });
      const c2 = Object.assign(cloneDeep(comp1), { searchThreshold: 0.4 });
      const c3 = Object.assign(cloneDeep(comp1), { searchThreshold: 0.8 });
      const comps = [
        Harness.testCreate(SelectComponent, c1),
        Harness.testCreate(SelectComponent, c2),
        Harness.testCreate(SelectComponent, c3)
      ];

      return Promise.all(comps).then(([a, b, c]) => {
        expect(a.choices.config.fuseOptions.threshold).toBe(0.2);
        expect(b.choices.config.fuseOptions.threshold).toBe(0.4);
        expect(c.choices.config.fuseOptions.threshold).toBe(0.8);
      });
    } catch (error) {
      return Promise.reject(error);
    }
  });

  describe('#setValue', () => {
    it('should set component value', done => {
      Harness.testCreate(SelectComponent, comp1).then(component => {
        expect(component.dataValue).toBe('');
        component.setValue('red');
        expect(component.dataValue).toBe('red');
        done();
      });
    });

    it('should reset input value when called with empty value', done => {
      const comp = Object.assign({}, comp1);
      delete comp.placeholder;

      Harness.testCreate(SelectComponent, comp).then(component => {
        expect(component.dataValue).toBe('');
        expect(component.inputs[0].value).toBe('');
        component.setValue('red');
        expect(component.dataValue).toBe('red');
        // expect(component.inputs[0].value).toBe('red'); // TODO check
        component.setValue('');
        expect(component.dataValue).toBe('');
        expect(component.inputs[0].value).toBe('');
        done();
      });
    });
  });
});

/**
 * The stock `select` renders its option labels through the same choices.js templates (as markup)
 * and its view-mode value with `innerHTML`, so a label is data escaped once in `itemTemplate`, like
 * in EcosSelect. COREDEV-546
 */
describe('Select option labels (COREDEV-546)', () => {
  const PAYLOAD = '<img src=x onerror="window.__coredev546 = 1">Evil';

  const selectComp = extra =>
    Object.assign(cloneDeep(comp1), {
      template: '',
      placeholder: '',
      data: {
        values: [
          { label: PAYLOAD, value: 'evil' },
          { label: 'Alpha', value: 'alpha' }
        ]
      },
      ...extra
    });

  // the list is filled on a debounced update; run it now
  const create = comp =>
    Harness.testCreate(SelectComponent, comp).then(component => {
      component.updateItems();
      return component;
    });

  const expectNoInjectedMarkup = root => {
    expect(root.querySelector('img, script')).toBeNull();
    root.querySelectorAll('*').forEach(element => {
      Array.from(element.attributes).forEach(attribute => expect(attribute.name).not.toMatch(/^on/i));
    });
  };

  it('renders a markup label of a choice and of the selected item as text', async () => {
    const component = await create(selectComp());
    const root = component.choices.containerOuter.element;

    component.setValue('evil');

    const choice = root.querySelector('.choices__list--dropdown [data-choice][data-value="evil"]');
    const item = root.querySelector('.choices__list--single [data-item]');

    expectNoInjectedMarkup(root);
    expect(choice.textContent.trim()).toBe(PAYLOAD);
    expect(item.firstChild.textContent.trim()).toBe(PAYLOAD);
  });

  it('still renders a plain label', async () => {
    const component = await create(selectComp());
    const choice = component.choices.containerOuter.element.querySelector('[data-choice][data-value="alpha"]');

    expect(choice.textContent.trim()).toBe('Alpha');
  });

  it('keeps the markup of the component template, sanitized, with the label as text', async () => {
    const component = await create(selectComp({ template: '<b class="tpl">{{ item.label }}</b>' }));
    const root = component.choices.containerOuter.element;
    const choice = root.querySelector('.choices__list--dropdown [data-choice][data-value="evil"]');

    expectNoInjectedMarkup(root);
    expect(choice.querySelector('b.tpl').textContent).toBe(PAYLOAD);
  });

  it('renders the view-mode value as text', async () => {
    const component = await Harness.testCreate(SelectComponent, selectComp(), { readOnly: true, viewAsHtml: true });
    const element = document.createElement('dd');

    component.dataValue = 'evil';
    component.setupValueElement(element);

    expect(element.querySelector('img')).toBeNull();
    expect(element.textContent).toBe(PAYLOAD);
  });

  it('renders a bare string value in view mode as text', async () => {
    const component = await Harness.testCreate(SelectComponent, selectComp({ dataSrc: 'url', data: { url: '' } }), {
      readOnly: true,
      viewAsHtml: true
    });
    const element = document.createElement('dd');

    component.dataValue = PAYLOAD;
    component.setupValueElement(element);

    expect(element.querySelector('img')).toBeNull();
    expect(element.textContent).toBe(PAYLOAD);
  });
});

describe('Select option label localization and template rendering', () => {
  const SERVER_OPTIONS = [
    { label: 'Change', value: 'change' },
    { label: 'Add', value: 'add' },
    { label: 'Remove', value: 'remove' }
  ];
  const PAYLOAD = '<img src=x onerror="window.__selectXss = 1">Remove';

  const components = [];
  const spies = [];
  let formI18next;

  const createFormI18next = () =>
    new Promise((resolve, reject) => {
      const instance = i18next.createInstance();

      instance.init(
        {
          lng: 'ru',
          fallbackLng: 'en',
          resources: {
            ru: {
              translation: {
                Remove: 'Удалить',
                span: 'ПРОМЕЖУТОК',
                'custom.option.label': 'Локализованная опция'
              }
            }
          }
        },
        err => {
          if (err) {
            return reject(err);
          }

          return resolve(instance);
        }
      );
    });

  const createComponent = async (overrides = {}, options = {}) => {
    const component = await Harness.testCreate(
      SelectComponent,
      {
        ...cloneDeep(comp1),
        placeholder: '',
        ...overrides
      },
      {
        language: 'ru',
        i18next: formI18next,
        ...options
      }
    );

    components.push(component);
    component.triggerUpdate.cancel();

    return component;
  };

  const expectNoInjectedMarkup = root => {
    expect(root.querySelector('img, script')).toBeNull();
    root.querySelectorAll('*').forEach(element => {
      Array.from(element.attributes).forEach(attribute => expect(attribute.name).not.toMatch(/^on/i));
    });
  };

  beforeEach(async () => {
    document.cookie = 'alf_share_locale=ru';
    formI18next = await createFormI18next();
  });

  afterEach(async () => {
    await Promise.resolve();
    await Promise.resolve();
    components.forEach(component => {
      component.triggerUpdate.cancel();
      component.triggerRedraw.cancel();
      component.destroy(true);
    });
    components.length = 0;
    while (spies.length) {
      spies.pop().mockRestore();
    }
    document.cookie = 'alf_share_locale=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });

  describe.each([
    ['default template', '<span>{{ item.label }}</span>'],
    ['empty template', ''],
    ['custom template', '<b class="custom-opt">{{ item.label }} ({{ item.value }})</b>']
  ])('server-loaded options with %s', (_caseName, template) => {
    const expectedText = (label, value) => (template.includes('({{ item.value }})') ? `${label} (${value})` : label);

    it.each([
      ['url', { url: '/api/select-options' }],
      ['resource', { resource: 'actions-resource' }]
    ])('keeps "Remove" untranslated for dataSrc: %s in edit and view modes', async (dataSrc, data) => {
      spies.push(jest.spyOn(Formio, 'makeRequest').mockResolvedValue(cloneDeep(SERVER_OPTIONS)));

      const component = await createComponent({
        dataSrc,
        valueProperty: 'value',
        template,
        data
      });

      component.updateItems('', true);
      await component.itemsLoaded;

      const root = component.choices.containerOuter.element;
      const choices = Array.from(root.querySelectorAll('.choices__list--dropdown [data-choice]'));

      expect(choices.map(el => el.textContent.trim())).toEqual([
        expectedText('Change', 'change'),
        expectedText('Add', 'add'),
        expectedText('Remove', 'remove')
      ]);

      component.setValue('remove');
      const selectedItem = root.querySelector('.choices__list--single [data-item]');
      expect(selectedItem.firstChild.textContent.trim()).toBe(expectedText('Remove', 'remove'));

      const viewComponent = await createComponent(
        {
          dataSrc,
          valueProperty: 'value',
          template,
          data
        },
        { readOnly: true, viewAsHtml: true }
      );

      const viewEl = document.createElement('dd');
      viewComponent.dataValue = { label: 'Remove', value: 'remove' };
      viewComponent.setupValueElement(viewEl);
      expect(viewEl.textContent.trim()).toBe(expectedText('Remove', 'remove'));
    });
  });

  it('keeps "Remove" untranslated in html5 widget options for server-loaded dataSrc: url', async () => {
    spies.push(jest.spyOn(Formio, 'makeRequest').mockResolvedValue(cloneDeep(SERVER_OPTIONS)));

    const component = await createComponent({
      widget: 'html5',
      dataSrc: 'url',
      valueProperty: 'value',
      data: { url: '/api/select-options' }
    });

    component.updateItems('', true);
    await component.itemsLoaded;

    const optionTexts = Array.from(component.selectInput.querySelectorAll('option'))
      .map(option => option.textContent.trim())
      .filter(Boolean);

    expect(optionTexts).toEqual(['Change', 'Add', 'Remove']);
  });

  it('still translates static dataSrc: values string labels while keeping MLText and tag substrings intact', async () => {
    const component = await createComponent({
      dataSrc: 'values',
      data: {
        values: [
          { label: 'Remove', value: 'i18n-remove' },
          { label: 'custom.option.label', value: 'i18n-custom' },
          { label: { ru: 'Remove', en: 'Remove' }, value: 'ml-remove' },
          { label: { ru: 'span', en: 'span' }, value: 'ml-span' }
        ]
      }
    });
    component.updateItems();

    const root = component.choices.containerOuter.element;
    const choiceText = value => root.querySelector(`.choices__list--dropdown [data-choice][data-value="${value}"]`).textContent.trim();

    expect(choiceText('i18n-remove')).toBe('Удалить');
    expect(choiceText('i18n-custom')).toBe('Локализованная опция');
    expect(choiceText('ml-remove')).toBe('Remove');
    expect(choiceText('ml-span')).toBe('span');
    expect(root.querySelector('.choices__list--dropdown [data-choice][data-value="ml-span"] > span')).not.toBeNull();
  });

  it('handles itemTemplate edge cases and COREDEV-546 escaping cleanly', async () => {
    const urlComp = await createComponent({
      dataSrc: 'url',
      valueProperty: 'value',
      template: '<span>{{ item.title }}</span>',
      data: { url: '/api/edge' }
    });

    expect(urlComp.itemTemplate(null)).toBe('');
    expect(urlComp.itemTemplate('Remove')).toBe('Remove');
    expect(urlComp.itemTemplate({ id: 1, title: 'Remove' })).toBe('<span>Remove</span>');
    expect(urlComp.itemTemplate({ label: { ru: 'Remove', en: 'Remove' }, value: 'remove' })).toBe('<span></span>');

    const defaultTplUrlComp = await createComponent({
      dataSrc: 'url',
      valueProperty: 'value',
      template: '<span>{{ item.label }}</span>',
      data: { url: '/api/edge' }
    });
    expect(defaultTplUrlComp.itemTemplate({ label: { ru: 'Remove', en: 'Remove' }, value: 'remove' })).toBe('<span>Remove</span>');

    const emptyTplComp = await createComponent({
      dataSrc: 'url',
      valueProperty: 'value',
      template: '{{ item.missing }}',
      data: { url: '/api/edge' }
    });
    expect(emptyTplComp.itemTemplate({ id: 1, title: '<img src=x onerror=1>' })).toBe(
      '{&quot;id&quot;:1,&quot;title&quot;:&quot;&lt;img src=x onerror=1&gt;&quot;}'
    );

    const readOnlyValComp = await createComponent(
      {
        dataSrc: 'url',
        valueProperty: 'value',
        readOnlyValue: true,
        data: { url: '/api/edge' }
      },
      { readOnly: true }
    );
    expect(readOnlyValComp.itemTemplate({ value: 'Remove' })).toBe('Remove');

    const valuesComp = await createComponent({ dataSrc: 'values' });
    expect(valuesComp.itemTemplate('Remove')).toBe('Удалить');
  });

  it.each([
    ['with default template', '<span>{{ item.label }}</span>'],
    ['with custom template', '<b class="tpl">{{ item.label }}</b>'],
    ['without template', '']
  ])('preserves COREDEV-546 XSS escaping on server-loaded options %s', async (_caseName, template) => {
    spies.push(jest.spyOn(Formio, 'makeRequest').mockResolvedValue([{ label: PAYLOAD, value: 'evil' }]));

    const component = await createComponent({
      dataSrc: 'url',
      valueProperty: 'value',
      template,
      data: { url: '/api/xss-options' }
    });

    component.updateItems('', true);
    await component.itemsLoaded;

    const root = component.choices.containerOuter.element;
    const choice = root.querySelector('.choices__list--dropdown [data-choice][data-value="evil"]');

    expectNoInjectedMarkup(root);
    expect(choice.textContent.trim()).toBe(PAYLOAD);
  });
});
