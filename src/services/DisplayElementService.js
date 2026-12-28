import { ParserPredicate } from '@citeck/records-predicates';
import {
  COLUMN_DATA_TYPE_ASSOC,
  COLUMN_DATA_TYPE_AUTHORITY,
  COLUMN_DATA_TYPE_AUTHORITY_GROUP,
  COLUMN_DATA_TYPE_BOOLEAN,
  COLUMN_DATA_TYPE_CONTENT,
  COLUMN_DATA_TYPE_DATE,
  COLUMN_DATA_TYPE_DATETIME,
  COLUMN_DATA_TYPE_DOUBLE,
  COLUMN_DATA_TYPE_MLTEXT,
  COLUMN_DATA_TYPE_OPTIONS,
  COLUMN_DATA_TYPE_PERSON,
  COLUMN_DATA_TYPE_TEXT,
  getPredicates,
  PREDICATE_AND,
  PREDICATE_EQ,
  PREDICATE_LIST_WITH_CLEARED_VALUES,
  PREDICATE_NOT,
  PREDICATE_NOT_EQ,
  PREDICATE_OR
} from '@citeck/records-core/predicates/predicates';
import get from 'lodash/get';
import isArrayLike from 'lodash/isArrayLike';
import isEmpty from 'lodash/isEmpty';
import isPlainObject from 'lodash/isPlainObject';
import isString from 'lodash/isString';

import { getBool, getMLValue, isExistValue } from '../helpers/util';

import { COLUMN_TYPE_NEW_TO_LEGACY_MAPPING } from '@/components/journals/Journals/service/util';

// A condition is checked against the display value of an attribute unless its schema says otherwise,
// and a list of references is compared only with a list.
const REF_SCHEMA = '[]?id';

const ALLOWED_AUTHORITIES = {
  [COLUMN_DATA_TYPE_PERSON]: 'USER',
  [COLUMN_DATA_TYPE_AUTHORITY]: 'USER,GROUP',
  [COLUMN_DATA_TYPE_AUTHORITY_GROUP]: 'GROUP'
};

/**
 * The rules of a stored condition as the editor knows them: conditions stored before the columns got the schema address
 * the attributes by their plain id, and a negated equality would be taken by the parser for a way to join the rules.
 */
const toEditorRules = (predicate, columns) => {
  if (Array.isArray(predicate)) {
    return predicate.map(item => toEditorRules(item, columns));
  }

  if (!isPlainObject(predicate)) {
    return predicate;
  }

  const { t, att, val } = predicate;

  if (t === PREDICATE_NOT && get(val, 't') === PREDICATE_EQ) {
    return toEditorRules({ ...val, t: PREDICATE_NOT_EQ }, columns);
  }

  const column = att && columns.find(({ id }) => id === att);

  return { ...predicate, ...(column && { att: column.attribute }), ...(val && { val: toEditorRules(val, columns) }) };
};

const toPredicate = condition => (Array.isArray(condition) ? { t: PREDICATE_AND, val: condition } : condition);
const isComposed = (predicate, type) => get(predicate, 't') === type && Array.isArray(predicate.val);
const getParts = (predicate, type) => (isComposed(predicate, type) ? predicate.val : [predicate]);

const DATETIME_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T[\d:.]+[+-]\d{2}:?\d{2}$/;

/** The server reads a time only in UTC, and compares a value with any other offset as a string. */
const toServerValue = val => (isString(val) && DATETIME_WITH_OFFSET.test(val) ? new Date(val).toISOString() : val);

const toServerRules = (predicate, columns) => {
  if (Array.isArray(predicate)) {
    return predicate.map(item => toServerRules(item, columns));
  }

  if (!isPlainObject(predicate)) {
    return predicate;
  }

  if (ParserPredicate.isWithoutValue(predicate)) {
    // A value left from another operator, e.g. an empty list, would make the rule look unfilled.
    return { ...predicate, val: '' };
  }

  const { att, val } = predicate;

  if (att) {
    const isDatetime = columns.some(({ attribute, type }) => attribute === att && type === COLUMN_DATA_TYPE_DATETIME);

    return isDatetime ? { ...predicate, val: toServerValue(val) } : predicate;
  }

  return { ...predicate, val: toServerRules(val, columns) };
};

/**
 * Whether the editor shows a rule as it is. A rule for an unknown attribute is not drawn at all, instead of an unknown
 * operator the first one is shown, and a select knows only a single value and only from its options.
 */
const isEditable = (rule, columns) => {
  const column = columns.find(({ attribute }) => attribute === get(rule, 'att'));

  if (!column || !(column.predicates || getPredicates(column)).some(({ value }) => value === rule.t)) {
    return false;
  }

  const options = get(column, 'newEditor.config.options');

  return !options || isEmpty(rule.val) || options.some(({ value }) => value === rule.val);
};

export default class DisplayElementService {
  static placeholderCondition = '[{ "t": "eq", "att": "title", "val": "№333" }, ...]';

  static isValidCondition(condition) {
    try {
      const jsonCondition = !condition || JSON.parse(condition);

      return !condition || Array.isArray(jsonCondition) || typeof jsonCondition === 'object';
    } catch (e) {
      console.log(e);
      return false;
    }
  }

  static checkResultCondition(result) {
    return isExistValue(result) ? getBool(result) : true;
  }

  /**
   * Attributes of a type as columns of the condition editor. A journal gets the editors of its columns from the server,
   * the attributes of a type have none, so they are chosen here by the same rules.
   */
  static getModelAttributesLikeColumns(source) {
    if (!source || !isArrayLike(source)) {
      return [];
    }

    // `options` must not get into a column: the select of a criterion takes an option with this field for a group.
    return Array.from(source).map(({ options: attOptions, journalId, ...item }) => {
      const type = COLUMN_TYPE_NEW_TO_LEGACY_MAPPING[item.type] || item.type.toLowerCase();
      // `Filter` draws only the rows of searchable columns.
      const column = { ...item, text: item.name, attribute: item.id, type, searchable: true };

      switch (type) {
        case COLUMN_DATA_TYPE_TEXT:
        case COLUMN_DATA_TYPE_MLTEXT:
          return { ...column, newEditor: { type: 'text' } };
        case COLUMN_DATA_TYPE_DOUBLE:
          return { ...column, newEditor: { type: 'number' } };
        case COLUMN_DATA_TYPE_BOOLEAN:
          return { ...column, newEditor: { type: 'boolean' } };
        case COLUMN_DATA_TYPE_DATE:
        case COLUMN_DATA_TYPE_DATETIME:
          return {
            ...column,
            newEditor: { type },
            // The service that checks the conditions does not understand date ranges.
            predicates: getPredicates(column).filter(({ value }) => !PREDICATE_LIST_WITH_CLEARED_VALUES.includes(value))
          };
        case COLUMN_DATA_TYPE_OPTIONS: {
          const options = (attOptions || []).map(({ value, label }) => ({ value, label: getMLValue(label) || value }));

          if (isEmpty(options)) {
            return { ...column, type: COLUMN_DATA_TYPE_CONTENT };
          }

          return {
            ...column,
            attribute: `${item.id}${item.multiple ? '[]' : ''}?str`,
            newEditor: { type: 'select', config: { options } },
            // Several values can only contain the chosen one, not be equal to it.
            ...(item.multiple && { type: COLUMN_DATA_TYPE_ASSOC })
          };
        }
        case COLUMN_DATA_TYPE_PERSON:
        case COLUMN_DATA_TYPE_AUTHORITY:
        case COLUMN_DATA_TYPE_AUTHORITY_GROUP:
          return {
            ...column,
            attribute: `${item.id}${REF_SCHEMA}`,
            newEditor: { type: 'orgstruct', config: { allowedAuthorityTypes: ALLOWED_AUTHORITIES[type] } }
          };
        case COLUMN_DATA_TYPE_ASSOC:
          return {
            ...column,
            attribute: `${item.id}${REF_SCHEMA}`,
            // Without a journal there is nothing to choose a value from: only "empty" and "not empty" are left.
            ...(journalId ? { newEditor: { type: 'journal', config: { journalId } } } : { type: COLUMN_DATA_TYPE_CONTENT })
          };
        default:
          return column;
      }
    });
  }

  /**
   * Filter groups of a display condition: `Filters` is a controlled component and draws only the groups it is given.
   * A condition written by hand may be a string, a list or a predicate without the nested groups the editor creates.
   * Returns `null` for a condition the groups cannot express: edited in part, it would lose the rest.
   */
  static getConditionGroups(condition, columns) {
    let predicate = condition;

    if (isString(condition)) {
      try {
        predicate = JSON.parse(condition);
      } catch (e) {
        console.error(e);
        predicate = null;
      }
    }

    predicate = toPredicate(toEditorRules(predicate, columns));

    const isRule = item => isEditable(item, columns);
    // A group of the editor is alternatives, each of them is one or several rules that must hold together.
    const isGroup = item => getParts(item, PREDICATE_OR).every(option => getParts(option, PREDICATE_AND).every(isRule));
    const createGroup = (group, type) => ParserPredicate.createGroup(type, group, ParserPredicate.getFilters(group, columns));

    if (isEmpty(predicate)) {
      return [createGroup({ t: PREDICATE_OR, val: [] }, PREDICATE_OR)];
    }

    if (isGroup(predicate)) {
      return [createGroup({ t: PREDICATE_OR, val: getParts(predicate, PREDICATE_OR) }, PREDICATE_OR)];
    }

    const alternatives = getParts(predicate, PREDICATE_OR).map(option => getParts(option, PREDICATE_AND));

    if (!alternatives.every(parts => parts.every(isGroup))) {
      return null;
    }

    // The first group of an alternative is joined to the previous one by "or", the others by "and".
    return alternatives.flatMap(parts =>
      parts.map((part, index) => createGroup({ t: PREDICATE_OR, val: getParts(part, PREDICATE_OR) }, index ? PREDICATE_AND : PREDICATE_OR))
    );
  }

  /** Rules without a value are dropped, as in the journals; with no rules left there is no condition. */
  static getCleanCondition(condition, columns) {
    // The editor returns instances of a class: the rules are cleaned as they will be stored.
    const plain = condition && JSON.parse(JSON.stringify(toPredicate(condition)));
    const [clean] = ParserPredicate.removeEmptyPredicates([toServerRules(plain, columns)]);

    return clean;
  }
}
