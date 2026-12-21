/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import { List, Map } from 'immutable';
import Parse from 'parse';
import queryFromFilters from '../queryFromFilters';

const toFilters = conditions =>
  new List(
    conditions.map(
      ([field, constraint, compareTo, other]) => new Map({ class: 'Item', field, constraint, compareTo, ...other })
    )
  );

const getWhere = async (conditions, className = 'Item') =>
  (await queryFromFilters(className, toFilters(conditions))).toJSON().where;

describe('queryFromFilters', () => {
  beforeEach(() => {
    jest.spyOn(Parse.Schema, 'all').mockResolvedValue([
      { className: 'Item', fields: { owner: { type: 'Pointer', targetClass: 'Owner' } } },
      { className: 'Owner', fields: { tags: { type: 'Array' } } },
    ]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['fields', [['name', 'eq', 'a'], ['age', 'gt', 5]], { name: 'a', age: { $gt: 5 } }],
    ['operators', [['age', 'gt', 5], ['age', 'lt', 9]], { age: { $gt: 5, $lt: 9 } }],
  ])('writes conditions with different %s as one', async (_, conditions, where) => {
    expect(await getWhere(conditions)).toEqual(where);
  });

  it.each([
    [
      'two values that a list contains',
      [['tags', 'containsString', 'a'], ['tags', 'containsString', 'b']],
      { tags: 'a', $and: [{ tags: 'b' }] },
    ],
    [
      'a value that a list contains, and values that it does not contain',
      [
        ['tags', 'containsNumber', 5],
        ['tags', 'doesNotContainNumber', 7],
        ['tags', 'doesNotContainString', 'b'],
      ],
      { tags: 5, $and: [{ tags: { $ne: 7 } }, { tags: { $ne: 'b' } }] },
    ],
    [
      'two regular expressions with different options',
      [['name', 'matches', 'a', { modifiers: 'i' }], ['name', 'matches', 'b']],
      { name: { $regex: 'a', $options: 'i' }, $and: [{ name: { $regex: 'b' } }] },
    ],
    [
      'the start and the end of a text',
      [['name', 'starts', 'a'], ['name', 'ends', 'b']],
      { name: { $regex: '^\\Qa\\E' }, $and: [{ name: { $regex: '\\Qb\\E$' } }] },
    ],
    [
      'a value and a limit',
      [['age', 'gt', 5], ['age', 'eq', 7], ['age', 'lt', 9]],
      { age: { $gt: 5, $lt: 9 }, $and: [{ age: 7 }] },
    ],
    [
      'the same key of an object',
      [['settings', 'keyEq', '{"theme":"dark","size":1}'], ['settings', 'keyExists', 'theme']],
      {
        'settings.theme': 'dark',
        'settings.size': 1,
        $and: [{ 'settings.theme': { $exists: true } }],
      },
    ],
  ])('keeps every condition for %s', async (_, conditions, where) => {
    expect(await getWhere(conditions)).toEqual(where);
  });

  it('keeps every condition for one field of a related class', async () => {
    const owner = { class: 'Owner' };

    const where = await getWhere([
      ['tags', 'containsString', 'a', owner],
      ['tags', 'containsString', 'b', owner],
    ]);

    expect(where.$and[0].owner.$inQuery).toEqual({
      className: 'Owner',
      where: { tags: 'a', $and: [{ tags: 'b' }] },
    });
  });

  it('keeps every condition for one field of the objects in a relation', async () => {
    const parent = Parse.Object.fromJSON({ className: 'List', objectId: 'list1' });
    const relation = new Parse.Relation(parent, 'items');
    relation.targetClassName = 'Item';

    const query = await queryFromFilters(
      relation,
      toFilters([['tags', 'containsString', 'a'], ['tags', 'containsString', 'b']]).map(filter => filter.delete('class'))
    );

    expect(query.toJSON().where).toEqual({
      ...relation.query().toJSON().where,
      tags: 'a',
      $and: [{ tags: 'b' }],
    });
  });
});
