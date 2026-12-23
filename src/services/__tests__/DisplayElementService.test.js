import { ParserPredicate } from '@citeck/records-predicates';

import DisplayElementService from '../DisplayElementService';

const ATTRIBUTES = [
  { id: 'summary', name: 'Summary', type: 'TEXT' },
  { id: 'number', name: 'Number', type: 'NUMBER' },
  { id: 'deadline', name: 'Deadline', type: 'DATETIME' },
  { id: 'priority', name: 'Priority', type: 'OPTIONS', options: [{ value: 'high', label: { en: 'High' } }, { value: 'low' }] },
  { id: 'labels', name: 'Labels', type: 'OPTIONS', multiple: true, options: [{ value: 'a', label: { en: 'A' } }] },
  { id: 'external', name: 'External', type: 'OPTIONS', options: [] },
  { id: 'reporter', name: 'Reporter', type: 'PERSON' },
  { id: 'group', name: 'Group', type: 'AUTHORITY_GROUP' },
  { id: 'sprint', name: 'Sprint', type: 'ASSOC', journalId: 'sprints' },
  { id: 'links', name: 'Links', type: 'ASSOC', journalId: null }
];

describe('attributes of a type in the condition editor', () => {
  const columns = DisplayElementService.getModelAttributesLikeColumns(ATTRIBUTES);
  const column = id => columns.find(item => item.id === id);

  it('survives missing attributes', () => {
    expect(DisplayElementService.getModelAttributesLikeColumns(undefined)).toEqual([]);
  });

  it.each([
    ['summary', 'summary', 'text', { type: 'text' }],
    ['number', 'number', 'double', { type: 'number' }],
    ['deadline', 'deadline', 'datetime', { type: 'datetime' }],
    [
      'priority',
      'priority?str',
      'options',
      {
        type: 'select',
        config: {
          options: [
            { value: 'high', label: 'High' },
            { value: 'low', label: 'low' }
          ]
        }
      }
    ],
    ['labels', 'labels[]?str', 'assoc', { type: 'select', config: { options: [{ value: 'a', label: 'A' }] } }],
    ['reporter', 'reporter[]?id', 'person', { type: 'orgstruct', config: { allowedAuthorityTypes: 'USER' } }],
    ['group', 'group[]?id', 'authorityGroup', { type: 'orgstruct', config: { allowedAuthorityTypes: 'GROUP' } }],
    ['sprint', 'sprint[]?id', 'assoc', { type: 'journal', config: { journalId: 'sprints' } }]
  ])('gives %s an editor of its type and the attribute the server compares by value', (id, attribute, type, newEditor) => {
    expect(column(id)).toMatchObject({ attribute, type, newEditor, text: expect.any(String) });
  });

  it.each(['external', 'links'])('leaves %s, whose values cannot be listed, only the checks without a value', id => {
    expect(column(id)).toMatchObject({ type: 'content' });
    expect(column(id).newEditor).toBeUndefined();
  });

  it('has no `options`, or the select of a criterion would take the column for a group', () => {
    columns.forEach(item => expect(item).not.toHaveProperty('options'));
  });

  it('does not offer date ranges, which are never met', () => {
    const operators = column('deadline').predicates.map(({ value }) => value);

    expect(operators).toEqual(expect.arrayContaining(['ge', 'lt', 'empty']));
    expect(operators).not.toContain('today');
    expect(operators).not.toContain('time-interval');
  });
});

describe('filter groups of a display condition', () => {
  const columns = DisplayElementService.getModelAttributesLikeColumns(ATTRIBUTES);
  const getFilters = condition =>
    DisplayElementService.getConditionGroups(condition, columns).map(group =>
      group.getFilters().map(filter => [filter.getPredicate().att, filter.getPredicate().val])
    );
  const PREDICATE = { t: 'contains', att: 'summary', val: 'a' };

  it.each([
    ['nothing', undefined, [[]]],
    ['a condition of the editor', { t: 'or', val: [{ t: 'or', val: [PREDICATE] }] }, [[['summary', 'a']]]],
    ['a single predicate', PREDICATE, [[['summary', 'a']]]],
    ['a list', [PREDICATE], [[['summary', 'a']]]],
    ['a string', JSON.stringify(PREDICATE), [[['summary', 'a']]]],
    ['an attribute by its plain id', { t: 'contains', att: 'reporter', val: ['person@a'] }, [[['reporter[]?id', ['person@a']]]]]
  ])('reads %s', (_name, condition, expected) => {
    expect(getFilters(condition)).toEqual(expected);
  });

  describe('edits a condition without changing its meaning', () => {
    const rule = val => ({ t: 'contains', att: 'summary', val });
    const and = (...val) => ({ t: 'and', val });
    const or = (...val) => ({ t: 'or', val });
    const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(rule);

    /** Truth of a condition for every set of the rules that hold. */
    const getTruth = condition => {
      const check = (node, held) => {
        if (node.att) {
          return held.includes(node.val) !== (node.t === 'not-eq');
        }

        if (node.t === 'not') {
          return !check(node.val, held);
        }

        return node.t === 'and' ? node.val.every(item => check(item, held)) : node.val.some(item => check(item, held));
      };

      return Array.from({ length: 16 }, (_, mask) =>
        check(
          condition,
          ['a', 'b', 'c', 'd'].filter((_val, bit) => mask & (1 << bit))
        )
      );
    };

    it.each([
      ['A and (B or C)', and(A, or(B, C))],
      ['(B or C) and A', and(or(B, C), A)],
      ['A or (B and C)', or(A, and(B, C))],
      ['A and not B', and(A, { t: 'not', val: { ...B, t: 'eq' } })],
      ['not A and B', and({ t: 'not', val: { ...A, t: 'eq' } }, B)],
      ['A or not B', or(A, { t: 'not', val: { ...B, t: 'eq' } })],
      ['(A and B) or (C and D)', or(and(A, B), and(C, D))],
      ['(A or B) and (C or D)', and(or(A, B), or(C, D))],
      ['(A and (B or C)) or D', or(and(A, or(B, C)), D)],
      ['two groups of the editor joined by "or"', or(or(A, and(B, C)), or(D))],
      ['two groups of the editor joined by "and"', or(and(or(A, B), or(C, D)))],
      ['two pairs of groups', or(and(or(A), or(B)), and(or(C), or(D)))]
    ])('%s', (_name, condition) => {
      const saved = ParserPredicate.reverse(DisplayElementService.getConditionGroups(condition, columns));

      expect(getTruth(JSON.parse(JSON.stringify(saved)))).toEqual(getTruth(condition));
      // what is saved must be read back the same way
      expect(
        getTruth(JSON.parse(JSON.stringify(ParserPredicate.reverse(DisplayElementService.getConditionGroups(saved, columns)))))
      ).toEqual(getTruth(condition));
    });

    it.each([
      ['groups nested too deep', or(A, and(B, or(C, and(D, or(A, B)))))],
      ['a negated group', and(A, { t: 'not', val: or(B, C) })],
      ['a value that is not among the options any more', { t: 'eq', att: 'priority', val: 'removed' }],
      ['several values in a select of one', { t: 'contains', att: 'labels', val: ['a', 'b'] }],
      ['an operator the attribute has no choice of', { t: 'not', val: { t: 'eq', att: 'deadline', val: '2026-03-14T00:00:00Z' } }],
      ['a rule for an attribute the type does not have', and(A, { t: 'eq', att: 'linked.code', val: 'x' })]
    ])('refuses to edit %s', (_name, condition) => {
      expect(DisplayElementService.getConditionGroups(condition, columns)).toBeNull();
    });
  });

  describe('cleans a condition before it is saved', () => {
    const getCleanCondition = condition => DisplayElementService.getCleanCondition(condition, columns);

    it('keeps every rule of a list', () => {
      const list = [PREDICATE, { ...PREDICATE, val: 'b' }];

      expect(getCleanCondition(list)).toEqual({ t: 'and', val: list });
    });

    it.each(['empty', 'not-empty'])('keeps the check "%s" that has an empty list left from another operator', t => {
      expect(getCleanCondition({ t: 'or', val: [{ t, att: 'reporter[]?id', val: [] }] })).toEqual({
        t: 'or',
        val: [{ t, att: 'reporter[]?id', val: '' }]
      });
    });

    it('cleans what the editor returns, not only plain objects', () => {
      const save = rule => getCleanCondition(ParserPredicate.reverse(DisplayElementService.getConditionGroups(rule, columns))).val[0].val;

      expect(save({ t: 'empty', att: 'reporter[]?id', val: [] })).toEqual([{ t: 'empty', att: 'reporter[]?id', val: '' }]);
      expect(save({ t: 'ge', att: 'deadline', val: '2026-03-14T17:19:43.000+05:00' })).toEqual([
        { t: 'ge', att: 'deadline', val: '2026-03-14T12:19:43.000Z' }
      ]);
    });

    it('drops the rules without a value and the empty groups', () => {
      const group = { t: 'or', val: [PREDICATE] };

      expect(getCleanCondition({ t: 'or', val: [group, { t: 'or', val: [{ ...PREDICATE, val: '' }] }] })).toEqual({
        t: 'or',
        val: [group]
      });
      expect(getCleanCondition({ t: 'or', val: [{ t: 'or', val: [] }] })).toBeUndefined();
      expect(getCleanCondition(undefined)).toBeUndefined();
    });

    it('writes a time in UTC and leaves the other values alone', () => {
      const getVal = (val, att = 'deadline') => getCleanCondition({ t: 'ge', att, val }).val;

      expect(getVal('2026-03-14T17:19:43.000+05:00')).toBe('2026-03-14T12:19:43.000Z');
      expect(getVal('2026-03-14')).toBe('2026-03-14');
      expect(getVal('2026-03-14T17:19:43.000+05:00', 'summary')).toBe('2026-03-14T17:19:43.000+05:00');
      expect(getVal('-P3Y')).toBe('-P3Y');
    });
  });

  it('can edit a rule that has just been added, whatever its attribute is', () => {
    columns.forEach(item => {
      const { t, att, val } = ParserPredicate.createFilter({ att: item.attribute, columns, column: item }).getPredicate();

      expect(DisplayElementService.getConditionGroups({ t: 'or', val: [{ t, att, val }] }, columns)).not.toBeNull();
    });
  });

  it('starts anew from a string that is not a condition', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(getFilters('{')).toEqual([[]]);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
