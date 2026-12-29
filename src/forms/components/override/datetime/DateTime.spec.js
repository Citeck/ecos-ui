import moment from 'moment';

import { basicSectionTest } from '../../../test/builder/helpers';
import Harness from '../../../test/harness';

import DateTimeComponent from './DateTime';
import comp1 from './fixtures/comp1';

import EcosFormUtils from '@/components/forms/EcosForm/EcosFormUtils/EcosFormUtils';

basicSectionTest(DateTimeComponent);

describe('DateTime Component', () => {
  it('Should build a date time component', done => {
    Harness.testCreate(DateTimeComponent, comp1).then(() => {
      done();
    });
  });
});

// Run this suite with TZ=Europe/Moscow, UTC and America/New_York.
describe('date fields with enableTime disabled', () => {
  let component;

  afterEach(() => component && component.destroy());

  async function create(overrides = {}) {
    component = await Harness.testCreate(DateTimeComponent, {
      type: 'datetime',
      key: 'date',
      input: true,
      enableTime: false,
      format: 'yyyy-MM-dd',
      ...overrides
    });
    return component;
  }

  it.each(['2026-01-01', '2026-01-08', '2026-02-23', '2026-03-08', '2026-11-01', '2027-01-01'])(
    'preserves %s through loading and a no-op save',
    async value => {
      const field = await create();
      field.setValue(value);
      expect(field.getValue()).toBe(value);
      expect(field.dataValue).toBe(value);
      expect(field.validationValue).toEqual(new Date(...value.split('-').map((part, i) => Number(part) - (i === 1 ? 1 : 0))));
      expect(field.checkValidity(field.data, true)).toBe(true);
      field.setValue(field.getValue());
      expect(field.getValue()).toBe(value);
    }
  );

  it('round-trips a typed DATE midnight-Z through the form loading and submit pipeline', async () => {
    const field = await create();
    const input = { component: field.component };
    const submission = EcosFormUtils.postProcessingAttrsData({
      recordData: { date: '2026-01-01T00:00:00Z' },
      inputByKey: { date: input }
    });
    field.setValue(submission.date);
    expect(field.getValue()).toBe('2026-01-01');
    expect(EcosFormUtils.processValueBeforeSubmit(field.getValue(), input, {})).toBe('2026-01-01');
  });

  it('serializes a newly selected local day and a range end without a timezone', async () => {
    const field = await create();
    field.widget.calendar.setDate(new Date(2027, 0, 1), true);
    expect(field.getValue()).toBe('2027-01-01');
    field.widget.calendar.setDate(new Date(2027, 0, 8), true);
    expect(field.getValue()).toBe('2027-01-08');
  });

  it('preserves null and serializes clearing a date as null', async () => {
    const field = await create();
    field.setValue(null);
    expect(field.getValue()).toBeNull();
    expect(field.dataValue).toBeNull();
    expect(field.validationValue).toBe('');
    expect(field.checkValidity(field.data, true)).toBe(true);
    field.setValue('2027-01-08');
    field.widget.calendar.clear(true);
    expect(field.getValue()).toBeNull();
  });

  // Form scripts calculate dates with moment(), for example value = moment().add(1, 'year').
  it.each([
    ['a local moment', () => moment([2027, 0, 1, 0, 30]), '2027-01-01'],
    ['a late local moment', () => moment([2026, 11, 31, 23, 30]), '2026-12-31'],
    ['a UTC moment', () => moment.utc('2027-01-01T00:00:00Z'), '2027-01-01'],
    ['an invalid moment', () => moment.invalid(), null]
  ])('stores the calendar day of %s', async (_, createValue, expected) => {
    const field = await create();
    field.setValue(createValue());
    expect(field.getValue()).toBe(expected);
    expect(field.dataValue).toBe(expected);
    expect(field.checkValidity(field.data, true)).toBe(true);
  });

  it('converts every moment of an array', async () => {
    const field = await create({ multiple: true });
    expect(field.getDateOnlyValue([moment([2027, 0, 1]), moment([2027, 0, 8])])).toEqual(['2027-01-01', '2027-01-08']);
  });

  describe('calculated with moment and an allowed override', () => {
    const calculated = { calculateValue: "value = moment([2027, 11, 28]).add(1, 'year');", allowCalculateOverride: true };

    it('fills an empty field', async () => {
      const field = await create(calculated);
      field.calculateValue(field.data, {});
      expect(field.getValue()).toBe('2028-12-28');
      field.calculateValue(field.data, {});
      expect(field.getValue()).toBe('2028-12-28');
    });

    it.each([
      ['another date', '2027-05-05'],
      ['an empty date', null]
    ])('keeps %s chosen by the user', async (_, value) => {
      const field = await create(calculated);
      field.calculateValue(field.data, {});
      field.setValue(value);
      field.calculateValue(field.data, {});
      expect(field.getValue()).toBe(value);
    });

    it('keeps a saved date', async () => {
      const field = await create(calculated);
      field.setValue('2026-02-23T00:00:00Z');
      field.calculateValue(field.data, {});
      field.calculateValue(field.data, {});
      expect(field.getValue()).toBe('2026-02-23');
    });
  });

  it('uses a moment from customDefaultValue', async () => {
    const field = await create({ customDefaultValue: 'value = moment([2027, 0, 1]);' });
    expect(field.getValue()).toBe('2027-01-01');
  });

  it('supports a localized display format without changing the stored day', async () => {
    const field = await create({ format: 'dd-MM-yyyy' });
    field.setValue('1990-06-15T00:00:00Z');
    expect(field.getValue()).toBe('1990-06-15');
    expect(field.widget.input.value).toBe('15-06-1990');
  });

  it.each([{}, { enableDate: false }])('retains instant serialization when time is enabled: %p', async overrides => {
    const field = await create({ enableTime: true, format: 'yyyy-MM-dd HH:mm', ...overrides });
    field.setValue('2026-02-23T12:30:00+03:00');
    expect(field.getValue()).toBe('2026-02-23T09:30:00Z');
    expect(EcosFormUtils.processValueBeforeSubmit(field.getValue(), { component: field.component }, {})).toBe('2026-02-23T09:30:00Z');
  });
});
