/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import * as Filters from 'lib/Filters';
import { List, Map } from 'immutable';
import PropTypes from 'lib/PropTypes';
import React, { useState } from 'react';
import stringCompare from 'lib/stringCompare';
import validateNumeric from 'lib/validateNumeric';
import { CurrentApp } from 'context/currentApp';

function changeClass(schema, filters, index, newClassName) {
  const current = filters.get(index);
  const field = current.get('field');
  const constraint = current.get('constraint');
  const newClassFields = Object.keys(schema[newClassName]);
  const isFieldValid = newClassFields.includes(field);
  const newField = isFieldValid ? field : newClassFields[0];
  const allowedConstraints = Filters.FieldConstraints[schema[newClassName][newField].type];
  const isConstraintValid = allowedConstraints.includes(constraint);
  const newConstraint = isConstraintValid ? constraint : allowedConstraints[0];
  const defaultCompare = Filters.DefaultComparisons[schema[newClassName][newField].type];
  const newFilter = new Map({
    class: newClassName,
    field: newField,
    constraint: newConstraint,
    compareTo: defaultCompare,
  });

  return filters.set(index, newFilter);
}

// Whether a filter for a field of the type can have the value
function canHaveValue(type, targetClass, value) {
  switch (type) {
    case 'Number':
      return typeof value === 'number';
    case 'Boolean':
      return typeof value === 'boolean';
    case 'Date':
      return value instanceof Date || ['Date', 'RelativeDate'].includes(value?.__type);
    case 'Pointer':
      return value?.__type === 'Pointer' && value.className === targetClass;
    default:
      return typeof value === 'string';
  }
}

// The value for a field of the type, with a numeric text as number, or undefined if the field can't have the value
function convertValue(type, targetClass, value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (type === 'Number' && text && validateNumeric(text) && !isNaN(text)) {
    return Number(text);
  }
  return canHaveValue(type, targetClass, value) ? value : undefined;
}

// The value of a filter after its field is changed, which is kept if the new field can have it
function getKeptValue({ type, targetClass }, constraint, value) {
  if (constraint === 'containedIn') {
    // A text is a list that is not complete yet
    if (!Array.isArray(value)) {
      return typeof value === 'string' ? value : [];
    }
    const items = value.map(item => (item === null ? item : convertValue(type, targetClass, item)));
    return items.includes(undefined) ? [] : items;
  }
  const valueType = Filters.Constraints[constraint].field || type;
  return convertValue(valueType, targetClass, value) ?? Filters.DefaultComparisons[valueType];
}

function changeField(schema, currentClassName, filters, index, newField) {
  const newFieldSchema = schema[currentClassName][newField];
  const allowedConstraints = Filters.FieldConstraints[newFieldSchema.type];
  const current = filters.get(index);
  const useExisting = allowedConstraints.includes(current.get('constraint'));
  const constraint = useExisting ? current.get('constraint') : allowedConstraints[0];
  const newFilter = new Map({
    class: currentClassName,
    field: newField,
    constraint,
    compareTo: useExisting
      ? getKeptValue(newFieldSchema, constraint, current.get('compareTo'))
      : Filters.DefaultComparisons[newFieldSchema.type],
    modifiers: useExisting ? current.get('modifiers') : undefined,
  });
  return filters.set(index, newFilter);
}

function changeConstraint(schema, currentClassName, filters, index, newConstraint, prevCompareTo) {
  const field = filters.get(index).get('field');
  let compareType = schema[currentClassName][field].type;
  if (Object.prototype.hasOwnProperty.call(Filters.Constraints[newConstraint], 'field')) {
    compareType = Filters.Constraints[newConstraint].field;
  }

  // Determine compareTo value
  let compareTo;
  if (newConstraint === 'containedIn') {
    compareTo = [];
  } else if (newConstraint === 'matches') {
    // For matches constraint, always use empty string, don't reuse previous value
    compareTo = '';
  } else if (compareType && prevCompareTo && typeof prevCompareTo === typeof Filters.DefaultComparisons[compareType]) {
    // Only reuse prevCompareTo if types match
    compareTo = prevCompareTo;
  } else {
    compareTo = Filters.DefaultComparisons[compareType];
  }

  const newFilter = new Map({
    class: currentClassName,
    field: field,
    constraint: newConstraint,
    compareTo,
    modifiers: newConstraint === 'matches' ? 'i' : undefined,
  });
  return filters.set(index, newFilter);
}

function changeCompareTo(schema, filters, index, type, newCompare) {
  const newValue = newCompare;
  return filters.set(index, filters.get(index).set('compareTo', newValue));
}

function changeModifiers(filters, index, newModifiers) {
  return filters.set(index, filters.get(index).set('modifiers', newModifiers));
}

function deleteRow(filters, index) {
  return filters.delete(index);
}

const Filter = ({
  schema,
  filters,
  allClasses,
  renderRow,
  onChange,
  onSearch,
  blacklist,
  className,
  hideHeader = false,
}) => {
  const [compare, setCompare] = useState(false);
  const hasCompareTo = filters.some(filter => filter.get('compareTo') !== undefined);

  if (compare !== hasCompareTo) {
    setCompare(hasCompareTo);
  }

  const currentApp = React.useContext(CurrentApp);
  blacklist = blacklist || [];
  const available = Filters.findRelatedClasses(className, allClasses, blacklist, filters);
  const classes = Object.keys(available).concat([]);
  return (
    <div
      style={{
        flex: 1,
        overflowY: 'auto',
      }}
    >
      {!hideHeader && (
        <div
          style={{
            display: 'flex',
            gap: '10px',
            padding: '12px 15px 0px 15px',
            color: '#343445',
            fontWeight: '600',
          }}
        >
          <div style={{ width: '140px' }}>Class</div>
          <div style={{ width: '140px' }}>Field</div>
          <div style={compare ? { width: '175px' } : { flex: 1 }}>Condition</div>
          {compare && <div>Value</div>}
          <div></div>
        </div>
      )}

      {filters.toArray().map((filter, i) => {
        const currentClassName = filter.get('class');
        const field = filter.get('field');
        const constraint = filter.get('constraint');
        const compareTo = filter.get('compareTo');
        const modifiers = filter.get('modifiers');
        let fields = [];
        if (available[currentClassName]) {
          fields = Object.keys(available[currentClassName]).concat([]);
        }
        if (fields.indexOf(field) < 0) {
          fields.push(field);
        }

        // Get the column preference of the current class.
        const currentColumnPreference = currentApp.columnPreference
          ? currentApp.columnPreference[className]
          : null;

        // Check if the preference exists.
        if (currentColumnPreference) {
          const fieldsToSortToTop = currentColumnPreference
            .filter(item => item.filterSortToTop)
            .map(item => item.name);
          // Sort the fields.
          fields.sort((a, b) => {
            // Only "a" should sorted to the top.
            if (fieldsToSortToTop.includes(a) && !fieldsToSortToTop.includes(b)) {
              return -1;
            }
            // Only "b" should sorted to the top.
            if (!fieldsToSortToTop.includes(a) && fieldsToSortToTop.includes(b)) {
              return 1;
            }
            // Both should sorted to the top -> they should be sorted to the same order as in the "fieldsToSortToTop" array.
            if (fieldsToSortToTop.includes(a) && fieldsToSortToTop.includes(b)) {
              return fieldsToSortToTop.indexOf(a) - fieldsToSortToTop.indexOf(b);
            }
            return stringCompare(a, b);
          });
        }
        // If there's no preference: Use the default sort function.
        else {
          fields.sort();
        }
        const constraints = Filters.FieldConstraints[schema[currentClassName][field].type].filter(
          c => blacklist.indexOf(c) < 0
        );
        let compareType = schema[currentClassName][field].type;
        if (Object.prototype.hasOwnProperty.call(Filters.Constraints[constraint], 'field')) {
          compareType = Filters.Constraints[constraint].field;
        }
        return renderRow({
          classes,
          fields,
          constraints,
          compareInfo: {
            type: compareType,
            targetClass: schema[currentClassName][field].targetClass,
          },
          currentClass: currentClassName,
          currentField: field,
          currentConstraint: constraint,
          compareTo,
          modifiers,
          key: field + '-' + constraint + '-' + i,
          onChangeClass: newClassName => {
            onChange(changeClass(schema, filters, i, newClassName));
          },
          onChangeField: newField => {
            onChange(changeField(schema, currentClassName, filters, i, newField));
          },
          onChangeConstraint: (newConstraint, prevCompareTo) => {
            onChange(
              changeConstraint(schema, currentClassName, filters, i, newConstraint, prevCompareTo)
            );
          },
          onChangeCompareTo: newCompare => {
            onChange(changeCompareTo(schema, filters, i, compareType, newCompare));
          },
          onChangeModifiers: newModifiers => {
            onChange(changeModifiers(filters, i, newModifiers));
          },
          onKeyDown: ({ key }) => {
            if (key === 'Enter') {
              onSearch();
            }
          },
          onDeleteRow: () => {
            onChange(deleteRow(filters, i));
          },
        });
      })}
    </div>
  );
};

export default Filter;

Filter.propTypes = {
  schema: PropTypes.object.isRequired.describe(
    'A class schema, mapping field names to their Type strings'
  ),
  filters: PropTypes.instanceOf(List).isRequired.describe(
    'An array of filter objects. Each filter contains "field", "comparator", and "compareTo" fields.'
  ),
  renderRow: PropTypes.func.isRequired.describe('A function for rendering a row of a filter.'),
  hideHeader: PropTypes.bool.describe('Hides the header with the labels of the columns.'),
};
