import {signal} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {FormArray, FormControl, FormGroup} from '@angular/forms';
import {vi} from 'vitest';
import {isChangedByUiUnset} from '../directives/form-field.directive';
import {FormService} from './form.service';

describe('FormService', () => {
  let service: FormService<any, any, any>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers : [FormService]
    });
    service = TestBed.inject(FormService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('addGroup', () => {
    it('passes the appended group index to getFormGroup', () => {
      const first = new FormGroup({});
      const second = new FormGroup({});
      const added = new FormGroup({});
      const formArray = new FormArray([first, second]);
      const getFormGroup = vi.spyOn(service, 'getFormGroup').mockReturnValue(added);

      const result = service.addGroup(formArray);

      expect(getFormGroup).toHaveBeenCalledWith(undefined, undefined, undefined, 2);
      expect(getFormGroup).toHaveBeenCalledTimes(1);
      expect(result).toBe(added);
      expect(formArray.at(2)).toBe(added);
    });
  });

  describe('merge...With immutability', () => {
    const deepFreeze = <V>(value: V): V => {
      if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        Object.values(value).forEach(deepFreeze);
      }
      return value;
    };

    it('mergeInitialValueWith does not mutate objects held by form control values', () => {
      const voivodeship = deepFreeze({id: 1, value: 'old', extra: {a: 1}});
      const group = new FormGroup({voivodeship: new FormControl(voivodeship)});
      vi.spyOn(service, 'getFormGroup').mockReturnValue(group);
      const newValue = deepFreeze({voivodeship: {value: 'new', extra: {b: 2}}});

      const result = service.mergeInitialValueWith(newValue);

      expect(result).toEqual({voivodeship: {id: 1, value: 'new', extra: {a: 1, b: 2}}});
      expect(voivodeship).toEqual({id: 1, value: 'old', extra: {a: 1}});
      expect(newValue).toEqual({voivodeship: {value: 'new', extra: {b: 2}}});
    });

    it('forwards the same form, defaults, index and context to both nested field callbacks', () => {
      const original = vi.fn(() => ({label: 'default'}));
      const override = vi.fn(() => ({enabled: true}));
      const address = new FormGroup({city: new FormControl('')});
      const parent = TestBed.inject(FormService<{address: typeof address}, object, never>);
      vi.spyOn(parent, 'getFormFieldsConfig').mockReturnValue({address: {city: original}});
      const merged = parent.mergeConfigWith({address: {city: override}});
      const defaults = {city: {label: 'current'}};
      const context = signal({loading: true});

      expect(merged.address?.city?.(address, defaults, 3, context)).toEqual({label: 'default', enabled: true});
      expect(original).toHaveBeenCalledExactlyOnceWith(address, defaults, 3, context);
      expect(override).toHaveBeenCalledExactlyOnceWith(address, defaults, 3, context);
    });

    it('mergeConfigWith does not mutate the default config', () => {
      const defaultField = () => ({a: 1});
      const defaultConfig: any = deepFreeze({name: defaultField, address: {street: defaultField}});
      vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue(defaultConfig);
      const newConfig: any = deepFreeze({name: () => ({b: 2}), address: {city: defaultField}});

      const result: any = service.mergeConfigWith(newConfig);

      expect(result).not.toBe(defaultConfig);
      expect(Object.keys(defaultConfig)).toEqual(['name', 'address']);
      expect(defaultConfig.name).toBe(defaultField);
      expect(Object.keys(defaultConfig.address)).toEqual(['street']);
      expect(result.name(new FormGroup({}), {})).toEqual({a: 1, b: 2});
      expect(Object.keys(result.address)).toEqual(['street', 'city']);
      expect(result.address.city).toBe(defaultField);
    });

    it('mergeConfigWith passes opts down to nested merges', () => {
      const defaultConfig: any = {address: {geo: {lat: () => ({tags: ['a']})}}};
      vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue(defaultConfig);
      const newConfig: any = {address: {geo: {lat: () => ({tags: ['b']})}}};

      const merged: any = service.mergeConfigWith(newConfig, {mergeArrays: true});
      const replaced: any = service.mergeConfigWith(newConfig);

      expect(merged.address.geo.lat(new FormGroup({}), {})).toEqual({tags: ['a', 'b']});
      expect(replaced.address.geo.lat(new FormGroup({}), {})).toEqual({tags: ['b']});
    });

    it('mergeConfigWith does not mutate objects returned by merged field functions', () => {
      const fieldConfig = deepFreeze({a: 1, nested: {x: 1}});
      const defaultConfig = deepFreeze({name: () => fieldConfig});
      vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue(defaultConfig);

      const result: any = service.mergeConfigWith({name: () => ({nested: {y: 2}})});

      expect(result.name(new FormGroup({}), {})).toEqual({a: 1, nested: {x: 1, y: 2}});
      expect(fieldConfig).toEqual({a: 1, nested: {x: 1}});
    });

    it('mergeConfigWith merges nested config deeper than one level with the default at the same path', () => {
      const latDefault = () => ({a: 1});
      const lngDefault = () => ({c: 3});
      const defaultConfig: any = {data: {address: {geo: {lat: latDefault, lng: lngDefault}}}, geo: {lat: () => ({wrong: true})}};
      vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue(defaultConfig);

      const result: any = service.mergeConfigWith({data: {address: {geo: {lat: () => ({b: 2})}}}} as any);

      const geo = result.data.address.geo;
      expect(geo.lat(new FormGroup({}), {})).toEqual({a: 1, b: 2});
      expect(geo.lng).toBe(lngDefault);
      expect(defaultConfig.data.address.geo.lat).toBe(latDefault);
    });

    describe('mergeConfigWith with mixed first-level keys', () => {
      const fn = (value: object) => () => value;
      const call = (field: any) => field(new FormGroup({}), {});
      let defaults: any;

      beforeEach(() => {
        defaults = {
          name: fn({label: 'name', tags: ['a']}),
          address: {street: fn({label: 'street'}), city: fn({label: 'city'})},
          phones: fn({label: 'phones'}),
          children: {firstName: fn({label: 'firstName'}), age: fn({label: 'age'})},
        };
        vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue(defaults);
      });

      it('merges only the touched key of each kind and keeps the rest by reference', () => {
        const result: any = service.mergeConfigWith({
          name: fn({hint: 'n'}),
          address: {city: fn({hint: 'c'})},
          phones: fn({hint: 'p'}),
          children: {age: fn({hint: 'a'})},
        } as any);

        expect(call(result.name)).toEqual({label: 'name', tags: ['a'], hint: 'n'});
        expect(call(result.phones)).toEqual({label: 'phones', hint: 'p'});
        expect(call(result.address.city)).toEqual({label: 'city', hint: 'c'});
        expect(call(result.children.age)).toEqual({label: 'age', hint: 'a'});
        expect(result.address.street).toBe(defaults.address.street);
        expect(result.children.firstName).toBe(defaults.children.firstName);
        expect(Object.keys(result)).toEqual(['name', 'address', 'phones', 'children']);
      });

      it('keeps untouched kinds by reference when only one kind is merged', () => {
        const result: any = service.mergeConfigWith({phones: fn({hint: 'p'})} as any);

        expect(result.name).toBe(defaults.name);
        expect(result.address).toBe(defaults.address);
        expect(result.children).toBe(defaults.children);
        expect(call(result.phones)).toEqual({label: 'phones', hint: 'p'});
      });

      it('adds new keys of each kind that have no default', () => {
        const email = fn({label: 'email'});
        const tags = fn({label: 'tags'});
        const result: any = service.mergeConfigWith({
          email,
          tags,
          contact: {phone: fn({label: 'phone'})},
        } as any);

        expect(result.email).toBe(email);
        expect(result.tags).toBe(tags);
        expect(call(result.contact.phone)).toEqual({label: 'phone'});
        expect(call(result.name)).toEqual({label: 'name', tags: ['a']});
      });

      it('replaces the default when the kind differs (function vs object)', () => {
        const nameAsObject = {first: fn({label: 'first'})};
        const addressAsFn = fn({label: 'address'});
        const result: any = service.mergeConfigWith({name: nameAsObject, address: addressAsFn} as any);

        expect(Object.keys(result.name)).toEqual(['first']);
        expect(typeof result.address).toBe('object');
      });

      it('passes mergeArrays only to field config merging in every kind', () => {
        defaults.phones = fn({tags: ['x']});
        defaults.children.age = fn({tags: ['y']});
        const result: any = service.mergeConfigWith({
          phones: fn({tags: ['p']}),
          children: {age: fn({tags: ['a']})},
        } as any, {mergeArrays: true});

        expect(call(result.phones)).toEqual({tags: ['x', 'p']});
        expect(call(result.children.age)).toEqual({tags: ['y', 'a']});
      });

      it('does not mutate defaults or the new config', () => {
        const newConfig: any = deepFreeze({
          name: fn({hint: 'n'}),
          address: {city: fn({hint: 'c'})},
          children: {age: fn({hint: 'a'})},
        });
        const snapshot = {name: defaults.name, address: {...defaults.address}, phones: defaults.phones, children: {...defaults.children}};
        deepFreeze(defaults);

        service.mergeConfigWith(newConfig);

        expect(defaults.name).toBe(snapshot.name);
        expect(defaults.phones).toBe(snapshot.phones);
        expect({...defaults.address}).toEqual(snapshot.address);
        expect({...defaults.children}).toEqual(snapshot.children);
      });
    });

    it('mergeLogicWith does not mutate the default logic', () => {
      const defaultFn = () => undefined;
      const defaultLogic: any = deepFreeze({name: defaultFn, address: {street: defaultFn}});
      vi.spyOn(service, 'getFormFieldsLogic').mockReturnValue(defaultLogic);
      const newLogic: any = deepFreeze({name: () => undefined, address: {city: defaultFn}});

      const result: any = service.mergeLogicWith(newLogic);

      expect(result).not.toBe(defaultLogic);
      expect(defaultLogic.name).toBe(defaultFn);
      expect(Object.keys(defaultLogic.address)).toEqual(['street']);
      expect(Object.keys(result.address)).toEqual(['street', 'city']);
    });
    it('mergeLogicWith lets the parent override a field hook and keep base logic only when it calls it with the spec', () => {
      const baseHook = vi.fn();
      const parentHook = vi.fn();
      const baseLogic: any = {
        name: ({onFieldValueChange}: any) => onFieldValueChange?.(baseHook),
        city: ({onFieldValueChange}: any) => onFieldValueChange?.(baseHook),
        street: ({onInit, onFieldValueChange}: any) => {
          onInit?.(baseHook);
          onFieldValueChange?.(baseHook);
        }
      };
      vi.spyOn(service, 'getFormFieldsLogic').mockReturnValue(baseLogic);

      const result: any = service.mergeLogicWith({
        name: ({onFieldValueChange}: any) => onFieldValueChange?.(parentHook),
        city: (spec: any) => {
          baseLogic.city(spec);
          spec.onFieldValueChange?.(parentHook);
        },
        street: ({onInit}: any) => baseLogic.street({onInit})
      } as any);

      result.name({onFieldValueChange: (handler: () => void) => handler()});
      expect(parentHook).toHaveBeenCalledTimes(1);
      expect(baseHook).not.toHaveBeenCalled();

      result.city({onFieldValueChange: (handler: () => void) => handler()});
      expect(parentHook).toHaveBeenCalledTimes(2);
      expect(baseHook).toHaveBeenCalledTimes(1);

      result.street({onInit: (handler: () => void) => handler(), onFieldValueChange: (handler: () => void) => handler()});
      expect(baseHook).toHaveBeenCalledTimes(2);
    });
  });

  describe('removeFromArray', () => {
    it('removes a control that belongs to the array', () => {
      const first = new FormControl('first', {nonNullable: true});
      const second = new FormControl('second', {nonNullable: true});
      const formArray = new FormArray([first, second]);

      service.removeFromArray(formArray, first);

      expect(formArray.controls).toEqual([second]);
    });

    it('does nothing when the control does not belong to the array', () => {
      const first = new FormControl('first', {nonNullable: true});
      const second = new FormControl('second', {nonNullable: true});
      const foreign = new FormControl('foreign', {nonNullable: true});
      const formArray = new FormArray([first, second]);
      const removeAt = vi.spyOn(formArray, 'removeAt');

      service.removeFromArray(formArray, foreign);

      expect(removeAt).not.toHaveBeenCalled();
      expect(formArray.controls).toEqual([first, second]);
      expect(isChangedByUiUnset(formArray)).toBe(true);
    });
  });
});
