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
    });

    it('mergeConfigWith does not mutate objects returned by merged field functions', () => {
      const fieldConfig = deepFreeze({a: 1, nested: {x: 1}});
      const defaultConfig = deepFreeze({name: () => fieldConfig});
      vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue(defaultConfig);

      const result: any = service.mergeConfigWith({name: () => ({nested: {y: 2}})});

      expect(result.name(new FormGroup({}), {})).toEqual({a: 1, nested: {x: 1, y: 2}});
      expect(fieldConfig).toEqual({a: 1, nested: {x: 1}});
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
