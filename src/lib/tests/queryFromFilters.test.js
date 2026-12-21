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

const owner = { __type: 'Pointer', className: 'Owner', objectId: 'owner1' };

const getWhere = async (conditions, className = 'Item') =>
  (await queryFromFilters(className, toFilters(conditions))).toJSON().where;

describe('queryFromFilters', () => {
  beforeEach(() => {
    jest.spyOn(Parse.Schema, 'all').mockResolvedValue([
      { className: 'Item', fields: { owner: { type: 'Pointer', targetClass: 'Owner' } } },
      { className: 'Owner', fields: { tags: { type: 'Array' } } },
      { className: 'Review', fields: { item: { type: 'Pointer', targetClass: 'Item' } } },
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
      'values that a list contains',
      ['a', 'b', 'c', 'd'].map(value => ['tags', 'containsString', value]),
      { $and: [{ tags: 'a' }, { tags: 'b' }, { tags: 'c' }, { tags: 'd' }] },
    ],
    [
      'a value that a list contains, and values that it does not contain',
      [
        ['tags', 'containsNumber', 5],
        ['tags', 'doesNotContainNumber', 7],
        ['tags', 'doesNotContainString', 'b'],
      ],
      { $and: [{ tags: 5 }, { tags: { $ne: 7 } }], tags: { $ne: 'b' } },
    ],
    [
      'two regular expressions with different options',
      [['name', 'matches', 'a', { modifiers: 'i' }], ['name', 'matches', 'b']],
      { $and: [{ name: { $regex: 'a', $options: 'i' } }, { name: { $regex: 'b' } }] },
    ],
    [
      'the start and the end of a text',
      [['name', 'starts', 'a'], ['name', 'ends', 'b']],
      { $and: [{ name: { $regex: '^\\Qa\\E' } }, { name: { $regex: '\\Qb\\E$' } }] },
    ],
    [
      'a value and a limit',
      [['age', 'gt', 5], ['age', 'eq', 7], ['age', 'lt', 9]],
      { $and: [{ age: { $gt: 5 } }, { age: 7 }], age: { $lt: 9 } },
    ],
    [
      'the start of the ID of a pointer and a list of pointers',
      [['owner', 'starts', owner], ['owner', 'containedIn', [owner]]],
      {
        $and: [
          { owner: { $inQuery: { className: 'Owner', where: { objectId: { $regex: '^\\Qowner1\\E' } } } } },
          { owner: { $in: [owner] } },
        ],
      },
    ],
    [
      'the same key of an object',
      [['settings', 'keyEq', '{"theme":"dark","size":1}'], ['settings', 'keyExists', 'theme']],
      {
        $and: [
          { 'settings.theme': 'dark', 'settings.size': 1 },
          { 'settings.theme': { $exists: true } },
        ],
      },
    ],
  ])('keeps every condition for %s', async (_, conditions, where) => {
    expect(await getWhere(conditions)).toEqual(where);
  });

  it('keeps every condition for one field of a related class', async () => {
    const where = await getWhere([
      ['tags', 'containsString', 'a', { class: 'Owner' }],
      ['tags', 'containsString', 'b', { class: 'Owner' }],
    ]);

    expect(where.$and[0].owner.$inQuery).toEqual({
      className: 'Owner',
      where: { $and: [{ tags: 'a' }, { tags: 'b' }] },
    });
  });

  describe('for a relation', () => {
    const relation = new Parse.Relation(Parse.Object.fromJSON({ className: 'List', objectId: 'list1' }), 'items');
    relation.targetClassName = 'Item';
    const relatedTo = relation.query().toJSON().where;

    it.each([
      ['a condition', [['age', 'gt', 5]], { ...relatedTo, age: { $gt: 5 } }],
      ['a condition without a class', [['age', 'gt', 5, { class: undefined }]], { ...relatedTo, age: { $gt: 5 } }],
      [
        // Parse Server rejects a query with $relatedTo next to $and
        'every condition for one field',
        [['tags', 'containsString', 'a'], ['tags', 'containsString', 'b']],
        { $and: [{ ...relatedTo, tags: 'a' }, { tags: 'b' }] },
      ],
      [
        'a condition for a class that the objects point to',
        [['tags', 'containsString', 'a', { class: 'Owner' }]],
        { $and: [{ owner: { $inQuery: { className: 'Owner', where: { tags: 'a' } } } }, relatedTo] },
      ],
      [
        'a condition for a class that points to the objects',
        [['stars', 'gt', 3, { class: 'Review' }]],
        {
          $and: [
            {
              objectId: {
                $select: { key: 'item.objectId', query: { className: 'Review', where: { stars: { $gt: 3 } } } },
              },
            },
            relatedTo,
          ],
        },
      ],
    ])('applies %s in a subquery', async (_, conditions, where) => {
      // Parse Server may take a page of the relation before it applies conditions that are not in a subquery
      expect(await getWhere(conditions, relation)).toEqual({
        objectId: { $select: { key: 'objectId', query: { className: 'Item', where } } },
      });
    });

    it('needs no subquery without a condition', async () => {
      expect(await getWhere([], relation)).toEqual(relatedTo);
    });
  });
});
