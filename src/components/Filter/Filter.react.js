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
  // The data browser also calls this if its class input is left without a change
  if (newClassName === current.get('class')) {
    return filters;
  }
  const field = current.get('field');
  const constraint = current.get('constraint');
  const newClassFields = Object.keys(schema[newClassName]);
  const isFieldValid = newClassFields.includes(field);
  const newField = isFieldValid ? field : newClassFields[0];
  const newFieldSchema = schema[newClassName][newField];
  const allowedConstraints = Filters.FieldConstraints[newFieldSchema.type];
  const isConstraintValid = allowedConstraints.includes(constraint);
  const newConstraint = isConstraintValid ? constraint : allowedConstraints[0];
  // The value and the options of a regular expression are kept for a field with the same name
  const keepsValue = isFieldValid && isConstraintValid;
  const newFilter = new Map({
    class: newClassName,
    field: newField,
    constraint: newConstraint,
    compareTo: keepsValue
      ? getKeptValue(
        schema[current.get('class')]?.[field],
        newFieldSchema,
        newConstraint,
        current.get('compareTo')
      )
      : Filters.DefaultComparisons[newFieldSchema.type],
    modifiers: keepsValue ? current.get('modifiers') : undefined,
  });

  return filters.set(index, newFilter);
}

// The value for a field of the type, which is a number for a numeric text of a number field
function convertValue(type, value) {
  const text = type === 'Number' && typeof value === 'string' ? value.trim() : '';
  return text && validateNumeric(text) && !isNaN(text) ? Number(text) : value;
}

// The value of a filter after its field is changed, which is kept if the new field can have it
function getKeptValue(oldField, field, constraint, value) {
  if (constraint === 'containedIn') {
    // A text is a list that is not complete yet, which can't be applied to a date field
    if (!Array.isArray(value)) {
      return typeof value === 'string' && field.type !== 'Date' ? value : [];
    }
    if (oldField?.type === field.type && oldField.targetClass === field.targetClass) {
      return value;
    }
    const items = value.map(item => convertValue(field.type, item));
    return items.every(item => Filters.canListHaveItem(field, item)) ? items : [];
  }
  const type = Filters.Constraints[constraint].field || field.type;
  const converted = convertValue(type, value);
  return Filters.canHaveValue({ ...field, type }, converted)
    ? converted
    : Filters.DefaultComparisons[type];
}

function changeField(schema, currentClassName, filters, index, newField) {
  const current = filters.get(index);
  // The data browser also calls this if its field input is left without a change
  if (newField === current.get('field')) {
    return filters;
  }
  const newFieldSchema = schema[currentClassName][newField];
  const allowedConstraints = Filters.FieldConstraints[newFieldSchema.type];
  const useExisting = allowedConstraints.includes(current.get('constraint'));
  const constraint = useExisting ? current.get('constraint') : allowedConstraints[0];
  const newFilter = new Map({
    class: currentClassName,
    field: newField,
    constraint,
    compareTo: useExisting
      ? getKeptValue(
        schema[currentClassName][current.get('field')],
        newFieldSchema,
        constraint,
        current.get('compareTo')
      )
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
